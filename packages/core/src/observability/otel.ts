import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { LoadedAideProject } from "../types.js";
import type { GraphRunResult } from "../harness/run-graph.js";
import { assertEndpointAllowed } from "../models/network.js";

export interface OtlpAttribute {
  key: string;
  value: { stringValue?: string; intValue?: string; doubleValue?: number; boolValue?: boolean };
}

export interface OtlpSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number; // 1=INTERNAL, 2=SERVER, 3=CLIENT
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: OtlpAttribute[];
  status: { code: 1 | 2; message?: string }; // 1=OK, 2=ERROR
}

export interface OtlpTracePayload {
  resourceSpans: Array<{
    resource: { attributes: OtlpAttribute[] };
    scopeSpans: Array<{
      scope: { name: string; version: string };
      spans: OtlpSpan[];
    }>;
  }>;
}

function strAttr(key: string, val: string): OtlpAttribute {
  return { key, value: { stringValue: val } };
}
function intAttr(key: string, val: number): OtlpAttribute {
  return { key, value: { intValue: String(Math.round(val)) } };
}
function boolAttr(key: string, val: boolean): OtlpAttribute {
  return { key, value: { boolValue: val } };
}

function randomHex(bytes: number): string {
  return crypto.randomBytes(bytes).toString("hex");
}

function msToUnixNano(ms: number): string {
  return `${BigInt(Math.round(ms)) * 1_000_000n}`;
}

/**
 * Converts a real AIDE agent execution (`GraphRunResult`) into an OpenTelemetry
 * OTLP/JSON payload following the OpenTelemetry GenAI Semantic Conventions (`gen_ai.*`).
 */
export function buildOtlpTraceFromGraphRun(
  project: LoadedAideProject,
  run: GraphRunResult,
  opts: { modelName?: string; provider?: string; inputTokens?: number; outputTokens?: number } = {}
): { traceId: string; payload: OtlpTracePayload } {
  const traceId = randomHex(16);
  const rootSpanId = randomHex(8);
  const totalMs = run.steps.reduce((acc, s) => acc + (s.durationMs || 1), 0);
  const endMs = Date.now();
  const startMs = endMs - totalMs;

  const model = opts.modelName ?? project.manifest.models?.[0]?.model ?? "local";
  const system = opts.provider ?? project.manifest.models?.[0]?.provider ?? "local";

  const spans: OtlpSpan[] = [
    {
      traceId,
      spanId: rootSpanId,
      name: `invoke_agent ${run.agentId}`,
      kind: 1,
      startTimeUnixNano: msToUnixNano(startMs),
      endTimeUnixNano: msToUnixNano(endMs),
      attributes: [
        strAttr("gen_ai.operation.name", "invoke_agent"),
        strAttr("gen_ai.system", system),
        strAttr("gen_ai.request.model", model),
        strAttr("gen_ai.agent.name", run.agentId),
        strAttr("aide.project.name", project.manifest.name),
        intAttr("aide.agent.steps", run.steps.length),
        ...(opts.inputTokens !== undefined ? [intAttr("gen_ai.usage.input_tokens", opts.inputTokens)] : []),
        ...(opts.outputTokens !== undefined ? [intAttr("gen_ai.usage.output_tokens", opts.outputTokens)] : []),
      ],
      status: run.status === "completed" ? { code: 1 } : { code: 2, message: run.error ?? "failed" },
    },
  ];

  let cursorMs = startMs;
  for (const step of run.steps) {
    const dur = Math.max(1, step.durationMs || 1);
    const stepEnd = cursorMs + dur;
    spans.push({
      traceId,
      spanId: randomHex(8),
      parentSpanId: rootSpanId,
      name: `execute_node ${step.nodeId}`,
      kind: 1,
      startTimeUnixNano: msToUnixNano(cursorMs),
      endTimeUnixNano: msToUnixNano(stepEnd),
      attributes: [
        strAttr("gen_ai.operation.name", "execute_tool"),
        strAttr("aide.node.id", step.nodeId),
        boolAttr("aide.node.ok", step.status === "ok"),
      ],
      status: step.status === "ok" ? { code: 1 } : { code: 2, message: step.error ?? "node error" },
    });
    cursorMs = stepEnd;
  }

  const payload: OtlpTracePayload = {
    resourceSpans: [
      {
        resource: {
          attributes: [
            strAttr("service.name", project.manifest.name),
            strAttr("service.version", project.manifest.version ?? "0.1.0"),
            strAttr("telemetry.sdk.name", "aide-otel-genai"),
          ],
        },
        scopeSpans: [
          {
            scope: { name: "@aide-ide/core", version: "0.8.0" },
            spans,
          },
        ],
      },
    ],
  };

  return { traceId, payload };
}

function getTracesDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "runs", "traces");
}

export function saveOtlpTrace(rootDir: string, traceId: string, payload: OtlpTracePayload): string {
  const dir = getTracesDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${traceId}.otlp.json`);
  fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf8");
  return filePath;
}

export function listOtlpTraces(rootDir: string): Array<{ traceId: string; filePath: string; spanCount: number }> {
  const dir = getTracesDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".otlp.json"))
    .sort()
    .reverse()
    .map((f) => {
      const filePath = path.join(dir, f);
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as OtlpTracePayload;
        const spanCount = parsed.resourceSpans?.[0]?.scopeSpans?.[0]?.spans?.length ?? 0;
        return { traceId: f.replace(/\.otlp\.json$/, ""), filePath, spanCount };
      } catch {
        return { traceId: f.replace(/\.otlp\.json$/, ""), filePath, spanCount: 0 };
      }
    });
}

/**
 * Exports an OTLP/JSON GenAI trace to any OTLP-compatible collector (Grafana Tempo,
 * Datadog, Honeycomb, Langfuse, Arize Phoenix, Jaeger) while enforcing `network.mode`.
 */
export async function exportOtlpTrace(
  project: LoadedAideProject,
  payload: OtlpTracePayload,
  opts: { endpoint?: string; headers?: Record<string, string> } = {}
): Promise<{ exported: boolean; endpoint: string; status: number }> {
  const otelConnector = (project.manifest.connectors ?? []).find((c) => c.type === "otel");
  const base = opts.endpoint ?? otelConnector?.endpoint;
  if (!base) {
    throw new Error("No OTLP endpoint provided and no `type: otel` connector configured in aide.yaml.");
  }
  const url = base.endsWith("/v1/traces") ? base : `${base.replace(/\/+$/, "")}/v1/traces`;
  assertEndpointAllowed(project, url);

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(opts.headers ?? {}) },
    body: JSON.stringify(payload),
    redirect: "error",
  });
  return { exported: res.ok, endpoint: url, status: res.status };
}
