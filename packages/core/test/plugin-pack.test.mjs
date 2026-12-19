import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  pluginPackPlugins,
  pluginPackStatus,
  graphifyPlugin,
  parseGraphifyGraph,
  shortestPath,
  impactOf,
  scannerPlugin,
  parseTrivy,
  qdrantPlugin,
  chromaPlugin,
  createDefaultPluginRegistry,
} from "../dist/index.js";

const GRAPH = {
  directed: false,
  multigraph: false,
  graph: {},
  nodes: [
    { id: "auth_login", label: "login()", file_type: "code", source_file: "src/auth.py", source_location: "L10", community: 0 },
    { id: "auth_token", label: "issue_token()", file_type: "code", source_file: "src/auth.py", source_location: "L40", community: 0 },
    { id: "db_users", label: "UsersRepo", file_type: "code", source_file: "src/db.py", community: 1 },
    { id: "api_routes", label: "routes", file_type: "code", source_file: "src/api.py", community: 1 },
    { id: "doc_design", label: "Auth design note", file_type: "document", source_file: "docs/auth.md", community: 2 },
    { id: "island", label: "unused_helper()", file_type: "code", source_file: "src/misc.py", community: 3 },
  ],
  links: [
    { source: "api_routes", target: "auth_login", relation: "calls", confidence: "EXTRACTED" },
    { source: "auth_login", target: "auth_token", relation: "calls", confidence: "EXTRACTED" },
    { source: "auth_login", target: "db_users", relation: "uses", confidence: "EXTRACTED" },
    { source: "doc_design", target: "auth_token", relation: "describes", confidence: "INFERRED" },
    { source: "ghost", target: "auth_login", relation: "calls" },
  ],
  hyperedges: [],
};

function graphProject(t) {
  const root = mkdtempSync(join(tmpdir(), "aide-graphify-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "graphify-out"));
  writeFileSync(join(root, "graphify-out", "graph.json"), JSON.stringify(GRAPH));
  writeFileSync(join(root, "graphify-out", "GRAPH_REPORT.md"), "# Graph Report\nGod nodes: login()");
  return root;
}

const unwrap = (text) => {
  assert.match(text, /^<untrusted_plugin_output plugin="[a-z]+" tool="[a-z_]+">\n/);
  const body = text.replace(/^<untrusted_plugin_output[^>]*>\n/, "").replace(/\n<\/untrusted_plugin_output>$/, "");
  try { return JSON.parse(body); } catch { return body; }
};

test("pack is off by default and each plugin is enabled independently", () => {
  assert.deepEqual(pluginPackPlugins({}), []);
  const ids = (env) => pluginPackPlugins(env).map((p) => p.id);
  assert.deepEqual(ids({ AIDE_GRAPHIFY: "1" }), ["@aide-ide/plugin-graphify-explorer"]);
  assert.deepEqual(ids({ AIDE_GRAPHIFY: "0" }), []);
  assert.deepEqual(ids({ AIDE_SEMGREP: "true", AIDE_TRIVY: "yes" }), ["@aide-ide/plugin-semgrep", "@aide-ide/plugin-trivy"]);
  assert.deepEqual(ids({ AIDE_QDRANT_URL: "http://127.0.0.1:6333", AIDE_CHROMA_URL: "http://127.0.0.1:8000" }),
    ["@aide-ide/plugin-qdrant", "@aide-ide/plugin-chroma"]);
  for (const p of pluginPackPlugins({ AIDE_GRAPHIFY: "1", AIDE_GITLEAKS: "1", AIDE_QDRANT_URL: "http://127.0.0.1:1" })) {
    for (const tool of Object.values(p.assistantTools)) {
      assert.ok(["read", "exec"].includes(tool.category), tool.name);
      assert.equal(tool.parameters.additionalProperties, false, tool.name);
    }
  }
});

test("default registry exposes pack tools only when enabled", () => {
  const saved = process.env.AIDE_GRAPHIFY;
  try {
    delete process.env.AIDE_GRAPHIFY;
    assert.equal(createDefaultPluginRegistry().getAssistantTool("graphify_query"), undefined);
    process.env.AIDE_GRAPHIFY = "1";
    assert.equal(createDefaultPluginRegistry().getAssistantTool("graphify_query").category, "read");
  } finally {
    if (saved === undefined) delete process.env.AIDE_GRAPHIFY;
    else process.env.AIDE_GRAPHIFY = saved;
  }
});

test("graphify parser drops dangling edges and graph algorithms work", () => {
  const g = parseGraphifyGraph(JSON.stringify(GRAPH));
  assert.equal(g.nodes.size, 6);
  assert.equal(g.links.length, 4);
  assert.deepEqual(shortestPath(g, "api_routes", "doc_design", 6), ["api_routes", "auth_login", "auth_token", "doc_design"]);
  assert.equal(shortestPath(g, "api_routes", "island", 6), undefined);
  assert.equal(shortestPath(g, "api_routes", "doc_design", 2), undefined);
  const { seen, files } = impactOf(g, "auth_token", 1);
  assert.deepEqual([...seen.keys()].sort(), ["auth_login", "doc_design"]);
  assert.equal(files.get("src/auth.py"), 1);
  const directed = parseGraphifyGraph(JSON.stringify({ ...GRAPH, directed: true }));
  assert.deepEqual([...impactOf(directed, "auth_login", 3).seen.keys()], ["api_routes"]);
});

test("graphify tools read the project graph", async (t) => {
  const root = graphProject(t);
  const project = { rootDir: root };
  const tools = graphifyPlugin({ AIDE_GRAPHIFY: "1" }).assistantTools;

  const status = unwrap(await tools.graphify_status.execute(project, {}));
  assert.equal(status.ready, true);
  assert.equal(status.nodes, 6);
  assert.equal(status.edges, 4);
  assert.equal(status.communities, 4);
  assert.equal(status.report, join("graphify-out", "GRAPH_REPORT.md"));

  const q = unwrap(await tools.graphify_query.execute(project, { query: "auth", limit: 3 }));
  assert.equal(q.results.length, 3);
  assert.ok(q.results.every((r) => r.score > 0));

  const n = unwrap(await tools.graphify_neighbors.execute(project, { node: "login()" }));
  assert.equal(n.node.id, "auth_login");
  assert.equal(n.total, 3);
  const callsOut = unwrap(await tools.graphify_neighbors.execute(project, { node: "auth_login", direction: "out", relation: "calls" }));
  assert.deepEqual(callsOut.edges.map((e) => e.id), ["auth_token"]);

  const amb = unwrap(await tools.graphify_neighbors.execute(project, { node: "()" }));
  assert.equal(amb.found, false);
  assert.ok(amb.candidates.length >= 2);

  const p = unwrap(await tools.graphify_path.execute(project, { source: "routes", target: "Auth design note" }));
  assert.equal(p.found, true);
  assert.deepEqual(p.hops.map((h) => h.relation), ["calls", "calls", "describes"]);

  const impact = unwrap(await tools.graphify_impact.execute(project, { node: "UsersRepo", depth: 2 }));
  assert.equal(impact.affectedNodes, 3);
  assert.match(impact.mode, /undirected/);

  assert.match(unwrap(await tools.graphify_report.execute(project, {})), /God nodes/);
  await assert.rejects(async () => tools.graphify_query.execute(project, { query: "" }), /query must be/);
});

test("graphify explains how to build a missing graph and refuses escaping paths", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "aide-graphify-empty-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tools = graphifyPlugin({ AIDE_GRAPHIFY: "1" }).assistantTools;
  const status = unwrap(await tools.graphify_status.execute({ rootDir: root }, {}));
  assert.equal(status.ready, false);
  assert.ok(status.howToBuild.some((s) => s.includes("/graphify")));
  await assert.rejects(async () => tools.graphify_query.execute({ rootDir: root }, { query: "x" }), /No Graphify graph found/);
  const escaping = graphifyPlugin({ AIDE_GRAPHIFY_GRAPH: "../outside/graph.json" }).assistantTools;
  await assert.rejects(async () => escaping.graphify_status.execute({ rootDir: root }, {}), /escapes the project root/);
});

function fakeScanner(dir, name, script) {
  const file = join(dir, name);
  writeFileSync(file, `#!/usr/bin/env node\n${script}\n`);
  chmodSync(file, 0o755);
  return file;
}

const ARGV_HELPERS = `
const fs = require("node:fs");
const argv = process.argv.slice(2);
const after = (flag) => argv[argv.indexOf(flag) + 1];
fs.writeFileSync(process.env.ARGS_LOG, JSON.stringify(argv));
`;

test("security scanners run fixed argv, summarize findings and never return secrets", { skip: process.platform === "win32" }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "aide-scan-"));
  const bins = mkdtempSync(join(tmpdir(), "aide-scan-bin-"));
  t.after(() => { rmSync(root, { recursive: true, force: true }); rmSync(bins, { recursive: true, force: true }); });
  mkdirSync(join(root, "src"));
  const log = join(bins, "args.json");
  process.env.ARGS_LOG = log;
  t.after(() => delete process.env.ARGS_LOG);

  const gitleaks = fakeScanner(bins, "gitleaks", ARGV_HELPERS + `
fs.writeFileSync(after("--report-path"), JSON.stringify([
  { RuleID: "aws-access-token", Description: "AWS key", File: argv[argv.length - 1] + "/src/cfg.py", StartLine: 3, Secret: "AKIASUPERSECRET", Match: "key=AKIASUPERSECRET" }
]));`);
  const out = unwrap(await scannerPlugin("gitleaks", { AIDE_GITLEAKS_BIN: gitleaks }).assistantTools.gitleaks_scan.execute({ rootDir: root }, { path: "src" }));
  assert.equal(out.total, 1);
  assert.equal(out.bySeverity.high, 1);
  assert.equal(out.findings[0].rule, "aws-access-token");
  assert.equal(out.findings[0].line, 3);
  assert.ok(!JSON.stringify(out).includes("AKIASUPERSECRET"));
  const gArgs = JSON.parse(readFileSync(log, "utf8"));
  assert.equal(gArgs[0], "dir");
  assert.ok(gArgs.includes("--redact"));
  assert.ok(!existsSync(gArgs[gArgs.indexOf("--report-path") + 1]), "temp report is removed");

  const semgrep = fakeScanner(bins, "semgrep", ARGV_HELPERS + `
fs.writeFileSync(after("--output"), JSON.stringify({ results: [
  { check_id: "python.lang.security.eval", path: "src/a.py", start: { line: 7 }, extra: { severity: "ERROR", message: "eval is dangerous\\nmore" } },
  { check_id: "python.style", path: "src/b.py", start: { line: 1 }, extra: { severity: "INFO", message: "style" } }
]}));`);
  writeFileSync(join(root, ".semgrep.yml"), "rules: []\n");
  const s = unwrap(await scannerPlugin("semgrep", { AIDE_SEMGREP_BIN: semgrep }).assistantTools.semgrep_scan.execute({ rootDir: root }, {}));
  assert.deepEqual(s.bySeverity, { high: 1, low: 1 });
  assert.equal(s.findings[0].title, "eval is dangerous");
  const sArgs = JSON.parse(readFileSync(log, "utf8"));
  assert.ok(sArgs.includes("--metrics=off"));
  assert.ok(sArgs[sArgs.indexOf("--config") + 1].endsWith(".semgrep.yml"));

  const trivy = fakeScanner(bins, "trivy", ARGV_HELPERS + `
fs.writeFileSync(after("--output"), JSON.stringify({ Results: [{ Target: "package-lock.json",
  Vulnerabilities: [{ VulnerabilityID: "CVE-2026-0001", PkgName: "lodash", InstalledVersion: "4.17.20", FixedVersion: "4.17.21", Severity: "CRITICAL", Title: "Prototype pollution" }],
  Secrets: [{ RuleID: "github-pat", Severity: "HIGH", Title: "GitHub PAT", StartLine: 2, Match: "ghp_SECRETVALUE" }] }]}));`);
  const tr = unwrap(await scannerPlugin("trivy", { AIDE_TRIVY_BIN: trivy, AIDE_TRIVY_OFFLINE: "1" }).assistantTools.trivy_scan.execute({ rootDir: root }, {}));
  assert.equal(tr.findings[0].rule, "CVE-2026-0001");
  assert.equal(tr.findings[0].fixedIn, "4.17.21");
  assert.ok(!JSON.stringify(tr).includes("ghp_SECRETVALUE"));
  const tArgs = JSON.parse(readFileSync(log, "utf8"));
  assert.ok(tArgs.includes("--offline-scan") && tArgs.includes("--skip-db-update"));

  const tool = scannerPlugin("gitleaks", { AIDE_GITLEAKS_BIN: gitleaks }).assistantTools.gitleaks_scan;
  await assert.rejects(tool.execute({ rootDir: root }, { path: "../" }), /escapes the project root/);
  await assert.rejects(tool.execute({ rootDir: root }, { path: "/etc" }), /relative/);
  const missing = scannerPlugin("semgrep", { AIDE_SEMGREP_BIN: join(bins, "nope") }).assistantTools.semgrep_scan;
  await assert.rejects(missing.execute({ rootDir: root }, {}), /binary not found.*pipx install semgrep/);
  const failing = fakeScanner(bins, "trivy-fail", `process.stderr.write("db error"); process.exit(2);`);
  await assert.rejects(scannerPlugin("trivy", { AIDE_TRIVY_BIN: failing }).assistantTools.trivy_scan.execute({ rootDir: root }, {}), /trivy exited with 2: db error/);
});

test("trivy parser skips passing misconfigurations", () => {
  const f = parseTrivy(JSON.stringify({ Results: [{ Target: "main.tf", Misconfigurations: [
    { ID: "AVD-1", Severity: "HIGH", Title: "open bucket", Status: "FAIL", CauseMetadata: { StartLine: 4 } },
    { ID: "AVD-2", Severity: "LOW", Title: "fine", Status: "PASS" },
  ] }] }));
  assert.deepEqual(f, [{ severity: "high", rule: "AVD-1", title: "open bucket", file: "main.tf", line: 4 }]);
});

test("qdrant and chroma plugins read collection metadata only", async (t) => {
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push([req.method, req.url, req.headers["api-key"], req.headers["x-chroma-token"]]);
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/collections") return res.end(JSON.stringify({ result: { collections: [{ name: "docs" }, { name: "../bad" }] } }));
    if (req.url === "/collections/docs") return res.end(JSON.stringify({ result: {
      status: "green", optimizer_status: "ok", points_count: 1200, indexed_vectors_count: 1200, segments_count: 2,
      config: { params: { vectors: { size: 768, distance: "Cosine" } }, hnsw_config: { m: 16 } }, payload_schema: { tenant: {} } } }));
    const prefix = "/api/v2/tenants/default_tenant/databases/default_database/collections";
    if (req.url === prefix) return res.end(JSON.stringify([{ id: "1f2e-aa", name: "kb", dimension: 384, metadata: { owner: "rag" } }]));
    if (req.url === prefix + "/1f2e-aa/count") return res.end("42");
    res.statusCode = 404; res.end("{}");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port;

  const q = qdrantPlugin({ AIDE_QDRANT_URL: base, AIDE_QDRANT_TOKEN: "qk" }).assistantTools;
  const list = unwrap(await q.qdrant_collections.execute({}, {}));
  assert.equal(list.total, 1);
  assert.deepEqual(list.collections[0].vectors, { size: 768, distance: "Cosine" });
  const info = unwrap(await q.qdrant_collection_info.execute({}, { collection: "docs" }));
  assert.equal(info.points, 1200);
  assert.deepEqual(info.payloadIndexes, ["tenant"]);
  await assert.rejects(q.qdrant_collection_info.execute({}, { collection: "../admin" }), /collection must be/);
  assert.ok(seen.every(([m, , key]) => m === "GET" && key === "qk"));

  const c = unwrap(await chromaPlugin({ AIDE_CHROMA_URL: base, AIDE_CHROMA_TOKEN: "ct" }).assistantTools.chroma_collections.execute({}, {}));
  assert.deepEqual(c.collections[0], { name: "kb", id: "1f2e-aa", dimension: 384, records: 42, metadata: { owner: "rag" } });
  assert.equal(seen.at(-1)[3], "ct");

  await assert.rejects(qdrantPlugin({ AIDE_QDRANT_URL: "http://example.org" }).assistantTools.qdrant_collections.execute({}, {}), /HTTPS/);
  assert.equal(qdrantPlugin({}), undefined);
});

test("doctor reports enablement and readiness without network", (t) => {
  const root = graphProject(t);
  const rows = pluginPackStatus(root, { AIDE_GRAPHIFY: "1", AIDE_GITLEAKS: "1", AIDE_GITLEAKS_BIN: join(root, "missing-bin") });
  const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual(Object.keys(byId), ["graphify", "gitleaks", "semgrep", "trivy", "qdrant", "chroma"]);
  assert.equal(byId.graphify.enabled && byId.graphify.ready, true);
  assert.equal(byId.gitleaks.enabled, true);
  assert.equal(byId.gitleaks.ready, false);
  assert.match(byId.gitleaks.detail, /Install Gitleaks/);
  assert.equal(byId.qdrant.enabled, false);
});

test("graph explorer and local report can coexist", () => {
  const saved = { ...process.env };
  try {
    process.env.AIDE_GRAPHIFY = "1";
    process.env.AIDE_GRAPHIFY_FILE = "graph.json";
    const registry = createDefaultPluginRegistry();
    for (const name of ["graphify_search", "graphify_query"]) assert.equal(registry.getAssistantTool(name).category, "read");
  } finally {
    for (const key of ["AIDE_GRAPHIFY", "AIDE_GRAPHIFY_FILE"]) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
