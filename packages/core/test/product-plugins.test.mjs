import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { productPlugins } from "../dist/plugins/products.js";
import { createDefaultPluginRegistry } from "../dist/index.js";

test("product integrations are independent and use fixed read routes", async t => {
  assert.deepEqual(productPlugins({}), []);
  const calls = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    calls.push([req.method, req.url, req.headers["x-urdime-user"], body]);
    res.end("ok");
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const base = "http://127.0.0.1:" + server.address().port;
  const routes = {
    CHASKI: "/v1/db/stats", AI_SECURITY_SHIELD: "/v1/shield/keys/status",
    SVALBA: "/api/ai/cache/stats", TEMPERA: "/api/v1/algorithms",
    SINEW: "/api/metrics", KHIPA: "/healthz", URDIME: "/v1/search",
  };
  for (const [name, route] of Object.entries(routes)) {
    const plugins = productPlugins({ ["AIDE_" + name + "_URL"]: base, AIDE_URDIME_USER: "reader" });
    assert.equal(plugins.length, 1);
    const [tool] = Object.values(plugins[0].assistantTools);
    await tool.execute({}, { query: "test", user: "other", url: "/wrong" });
    assert.deepEqual(calls.pop(), name === "URDIME"
      ? ["POST", route, "reader", '{"query":"test","limit":5}'] : ["GET", route, undefined, ""]);
  }
  const saved = process.env.AIDE_CHASKI_URL;
  try {
    process.env.AIDE_CHASKI_URL = "http://example.org";
    const tool = createDefaultPluginRegistry().getAssistantTool("chaski_db_stats");
    await assert.rejects(tool.execute({}, {}), /HTTPS/);
  } finally {
    if (saved === undefined) delete process.env.AIDE_CHASKI_URL;
    else process.env.AIDE_CHASKI_URL = saved;
  }
});

test("patterns only reads known guides", async t => {
  const root = mkdtempSync(join(tmpdir(), "aide-guides-"));
  t.after(() => rmSync(root, { recursive: true }));
  mkdirSync(join(root, "patterns"));
  writeFileSync(join(root, "patterns", "FAILURE-MAP.md"), "guide");
  const [p] = productPlugins({ AIDE_AGENTIC_DESIGN_PATTERNS_DIR: root });
  const tool = p.assistantTools.agentic_design_patterns_guide;
  assert.equal(await tool.execute({}, { guide: "FAILURE-MAP" }), "guide");
  await assert.rejects(tool.execute({}, { guide: "../../etc/passwd" }), /Unknown guide/);
});

test("Graphify reads the configured graph, refreshes it and limits context", async t => {
  const root = mkdtempSync(join(tmpdir(), "graphify-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "graph.json");
  const [plugin] = productPlugins({ AIDE_GRAPHIFY_FILE: path });
  const tool = plugin.assistantTools.graphify_search;
  assert.equal(tool.category, "read");
  const nodes = Array.from({ length: 20 }, (_, id) => ({ id, label: "Client", raw: "private" }));
  const links = nodes.map(n => ({ source: 0, target: n.id, relation: "calls", confidence: "EXTRACTED" }));
  writeFileSync(path, JSON.stringify({ nodes, links }));
  const result = JSON.parse(await tool.execute({}, { query: "CLIENT", path: "/ignored" }));
  assert.equal(result.matches, 20);
  assert.equal(result.nodes.length, 5);
  assert.equal(result.links.length, 10);
  assert.equal(result.links[0].confidence, "EXTRACTED");
  assert.ok(!JSON.stringify(result).includes("private"));
  writeFileSync(path, JSON.stringify({ nodes: [], edges: [] }));
  assert.equal(JSON.parse(await tool.execute({}, { query: "client" })).matches, 0);
  for (const query of [" ", "x".repeat(161), 3]) await assert.rejects(tool.execute({}, { query }));
  writeFileSync(path, "{");
  await assert.rejects(tool.execute({}, { query: "client" }), /Invalid JSON/);
  writeFileSync(path, Buffer.alloc(16 * 1024 * 1024 + 1));
  await assert.rejects(tool.execute({}, { query: "client" }), /16 MiB/);
});

test("SARIF and CycloneDX are independently configured and expose selected fields", async t => {
  const root = mkdtempSync(join(tmpdir(), "artifact-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "report.json");
  const [sarif] = productPlugins({ AIDE_SARIF_FILE: path });
  const [bom] = productPlugins({ AIDE_CYCLONEDX_FILE: path });
  writeFileSync(path, JSON.stringify({ runs: [{ results: [{ ruleId: "X1", level: "error", message: { text: "sample" } }] }] }));
  assert.equal(JSON.parse(await sarif.assistantTools.sarif_findings.execute({}, { query: "ERROR" })).results[0].rule, "X1");
  const components = bom.assistantTools.cyclonedx_components;
  await assert.rejects(components.execute({}, { query: "example" }), /CycloneDX/);
  writeFileSync(path, JSON.stringify({ bomFormat: "CycloneDX", components: [{ name: "example", version: "2" }] }));
  assert.equal(JSON.parse(await components.execute({}, { query: "example" })).components[0].version, "2");
});

test("local SonarQube and OTLP queries keep attributes, samples and messages out of results", async t => {
  const { saveOtlpTrace } = await import("../dist/index.js");
  const base = mkdtempSync(join(tmpdir(), "aide-reports-"));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const file = join(base, "issues.json");
  writeFileSync(file, JSON.stringify({ issues: [{ severity: "MAJOR", rule: "ts:S1", message: "sensitive" }] }));
  const trace = saveOtlpTrace(base, "example", { resourceSpans: [
    { scopeSpans: [] },
    { scopeSpans: [{ spans: [{ name: "call", status: { code: 2, message: "sensitive" },
      attributes: [{ key: "sensitive" }], startTimeUnixNano: "1700000000000000001", endTimeUnixNano: "1700000000001000002" }] }] },
  ] });
  const tools = Object.assign({}, ...productPlugins({ AIDE_SONARQUBE_FILE: file, AIDE_OTEL_FILE: trace }).map(p => p.assistantTools));
  const sonar = await tools.sonarqube_issues.execute({}, { query: "major" });
  const otel = await tools.otel_spans.execute({}, { query: "ERROR" });
  assert.equal(JSON.parse(sonar).issues[0].rule, "ts:S1");
  assert.equal(JSON.parse(otel).spans[0].durationMs, 1.000001);
  assert.doesNotMatch(sonar + otel, /sensitive/);
  writeFileSync(file, "{}");
  await assert.rejects(tools.sonarqube_issues.execute({}, { query: "major" }), /Invalid artifact/);
});
