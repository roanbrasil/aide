import { constants } from "node:fs";
import { open } from "node:fs/promises";
import type { AssistantToolAdapter } from "../types.js";

type Row = Record<string, unknown>;
function rows(value: unknown): Row[] {
  if (!Array.isArray(value) || !value.every(v => v && typeof v === "object" && !Array.isArray(v)))
    throw new Error("Invalid artifact records");
  return value;
}
function searchable(value: unknown): string {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function field(value: unknown): string { return searchable(value).slice(0, 160); }

async function load(path: string): Promise<Row> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > 16 * 1024 * 1024) throw new Error("Expected a regular JSON file up to 16 MiB");
    const data = Buffer.alloc(info.size);
    for (let pos = 0; pos < data.length;) {
      const { bytesRead } = await file.read(data, pos, data.length - pos, pos);
      if (!bytesRead) throw new Error("Artifact changed during read");
      pos += bytesRead;
    }
    return JSON.parse(data.toString("utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error("Invalid JSON artifact");
    throw error;
  } finally { await file.close(); }
}

function graph(data: Row, query: string) {
  const nodes = rows(data.nodes);
  const links = rows(data.links ?? data.edges);
  const hits = nodes.filter(n => [n.id,n.label,n.source_file].some(x => searchable(x).toLowerCase().includes(query)));
  const selected = hits.slice(0, 5);
  const ids = new Set(selected.map(n => n.id).filter(id => searchable(id)));
  const related = links.filter(e => ids.has(e.source) || ids.has(e.target));
  return {
    matches: hits.length,
    nodes: selected.map(n => ({ id: field(n.id), label: field(n.label), file: field(n.source_file), location: field(n.source_location) })),
    relationships: related.length,
    links: related.slice(0, 10).map(e => ({ source: field(e.source), target: field(e.target), relation: field(e.relation), confidence: field(e.confidence) })),
  };
}

function findings(data: Row, query: string) {
  const results = rows(data.runs).flatMap(run => rows(run.results ?? []))
    .filter(r => [r.ruleId, r.level, (r.message as Row)?.text].some(v => searchable(v).toLowerCase().includes(query)))
    .map(r => ({ rule: field(r.ruleId), level: field(r.level), message: field((r.message as Row)?.text) }));
  return { matches: results.length, results: results.slice(0, 10) };
}

function dependencies(data: Row, query: string) {
  if (data.bomFormat !== "CycloneDX") throw new Error("Expected CycloneDX");
  const components = rows(data.components)
    .filter(c => [c.name, c.group, c.version, c.purl].some(v => searchable(v).toLowerCase().includes(query)))
    .map(c => ({ name: field(c.name), group: field(c.group), version: field(c.version), purl: field(c.purl) }));
  return { matches: components.length, components: components.slice(0, 10) };
}

function sonarIssues(data: Row, query: string) {
  const issues = rows(data.issues);
  const results = issues.filter(i => [i.rule, i.severity, i.component, i.status, i.type]
    .some(v => searchable(v).toLowerCase().includes(query)));
  return { loaded: issues.length, matches: results.length, issues: results.slice(0, 10).map(i => ({
    rule: field(i.rule), severity: field(i.severity), component: field(i.component),
    line: field(i.line), status: field(i.status), type: field(i.type),
  })) };
}

function spanDuration(start: unknown, end: unknown) {
  if (typeof start !== "string" || typeof end !== "string" ||
      !/^\d{1,20}$/.test(start) || !/^\d{1,20}$/.test(end)) return null;
  const nanos = BigInt(end) - BigInt(start);
  return nanos < 0n ? null : Number(nanos) / 1e6;
}

function traceSpans(data: Row, query: string) {
  const results: Row[] = [];
  let matches = 0;
  for (const resource of rows(data.resourceSpans)) {
    for (const scope of rows(resource.scopeSpans ?? [])) {
      for (const span of rows(scope.spans ?? [])) {
        const code = (span.status as Row)?.code;
        const status = code === 2 ? "error" : code === 1 ? "ok" : "unset";
        if (![span.name, span.traceId, span.spanId, status].some(v => searchable(v).toLowerCase().includes(query))) continue;
        matches++;
        if (results.length < 10) results.push({
          traceId: field(span.traceId), spanId: field(span.spanId), name: field(span.name),
          status, durationMs: spanDuration(span.startTimeUnixNano, span.endTimeUnixNano),
        });
      }
    }
  }
  return { matches, spans: results };
}

export const artifacts = [
  ["sonarqube", "SonarQube", "sonarqube_issues", "Search a local SonarQube issue page by rule, severity, component, type or status", sonarIssues],
  ["otel", "OpenTelemetry", "otel_spans", "Search saved OTLP JSON by span name, trace ID, span ID or status", traceSpans],
  ["graphify", "Graphify", "graphify_search", "Search graph symbols, paths and adjacent relationships", graph],
  ["sarif", "SARIF", "sarif_findings", "Find static analysis results by rule, severity or message", findings],
  ["cyclonedx", "CycloneDX", "cyclonedx_components", "Find top-level SBOM components by package, version or group", dependencies],
] as const;

export function artifactTool(path: string, name: string, description: string,
  search: (data: Row, query: string) => unknown): AssistantToolAdapter {
  return { name, description, category: "read",
    parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
    async execute(_, { query }) {
      if (typeof query !== "string" || !query.trim() || query.length > 160) throw new Error("Expected a query of 1–160 characters");
      const result = JSON.stringify(search(await load(path), query.trim().toLowerCase()));
      if (Buffer.byteLength(result) > 16384) throw new Error("Narrow the artifact query");
      return result;
    },
  };
}
