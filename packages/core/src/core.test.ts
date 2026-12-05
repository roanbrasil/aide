import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import {
  loadAideProject,
  validateAideProject,
  parseAgentGraphFromSource,
  syncAgentGraphToSource,
  runEvalSuite,
  runPolicyChecks,
  runFlow,
  triggerHooks,
  packDeployBundle,
  createDefaultPluginRegistry,
} from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXAMPLE_PROJECT = path.resolve(
  __dirname,
  "../../../examples/insurance-claims-agent"
);

describe("@aide-ide/core", () => {
  it("validates the reference insurance-claims-agent project against all JSON Schemas", () => {
    const result = validateAideProject(EXAMPLE_PROJECT);
    assert.equal(result.valid, true, JSON.stringify(result.issues, null, 2));
    assert.ok(result.checkedFiles >= 7);
  });

  it("loads the single git project model and parses the agent graph", () => {
    const project = loadAideProject(EXAMPLE_PROJECT);
    assert.equal(project.manifest.name, "insurance-claims-agent");
    assert.equal(project.discovery[0].systems.length, 12);
    assert.equal(project.graphs.length, 1);
    assert.deepEqual(
      project.graphs[0].nodes.map((n) => n.id),
      ["triage", "lookup_policy", "respond"]
    );
  });

  it("losslessly syncs canvas edits back to Python code and round-trips", () => {
    const samplePython = `# Custom client comment preserved
@aide.node(id="triage", kind="router", label="Triage", x=80, y=120)
def triage(state: dict) -> dict:
    # Important business logic
    return {**state, "route": "policy"}

# --- AIDE Graph Edges ---
agent.connect("triage", "respond")
`;
    const agent = {
      id: "demo",
      name: "Demo",
      entry: "agents/demo.py",
      runtime: "python" as const,
    };
    const graph = parseAgentGraphFromSource(agent, samplePython);
    assert.equal(graph.nodes.length, 1);

    // Edit label/position & add a new node on the canvas
    graph.nodes[0].label = "Claim Triage";
    graph.nodes[0].position = { x: 100, y: 150 };
    graph.nodes.push({
      id: "human_review",
      label: "Human Review",
      kind: "human_in_loop",
      handler: "human_review",
      line: 0,
      position: { x: 360, y: 150 },
    });
    graph.edges = [{ from: "triage", to: "human_review", condition: "high_value" }];

    const updated = syncAgentGraphToSource(graph, samplePython);
    assert.ok(updated.includes("# Custom client comment preserved"));
    assert.ok(updated.includes("# Important business logic"));
    assert.ok(updated.includes('label="Claim Triage"'));
    assert.ok(updated.includes("def human_review(state: dict) -> dict:"));
    assert.ok(updated.includes('agent.connect("triage", "human_review", condition="high_value")'));

    const reparsed = parseAgentGraphFromSource(agent, updated);
    assert.equal(reparsed.nodes.length, 2);
    assert.equal(reparsed.edges[0].to, "human_review");
  });

  it("runs eval suites and verifies 50/50 passing after legacy policy normalization", () => {
    const project = loadAideProject(EXAMPLE_PROJECT);
    const evalRun = runEvalSuite(project, "claims");
    assert.equal(evalRun.total, 50);
    assert.equal(evalRun.passed, 50);
    assert.equal(evalRun.failed, 0);
    assert.equal(evalRun.passRate, 1);
    assert.equal(evalRun.status, "passed");
  });

  it("runs policy guardrails and emits clean pass/diagnostics", () => {
    const project = loadAideProject(EXAMPLE_PROJECT);
    const policyRes = runPolicyChecks(project);
    assert.equal(policyRes.passed, true);
    assert.ok(policyRes.checkedRules >= 4);
  });

  it("executes n8n-style automation flows with step-by-step I/O traces", () => {
    const project = loadAideProject(EXAMPLE_PROJECT);
    const flowRun = runFlow(project, "claim-escalation", {
      failed: 8,
      suiteId: "claims",
      node: "lookup_policy",
    });
    assert.equal(flowRun.status, "completed");
    assert.ok(flowRun.steps.length >= 4);
    assert.equal(flowRun.steps[0].type, "trigger");
  });

  it("triggers lifecycle hooks and supports custom plugins via PluginRegistry", async () => {
    const project = loadAideProject(EXAMPLE_PROJECT);
    const registry = createDefaultPluginRegistry();
    assert.ok(registry.list().length >= 7);

    const hookResults = await triggerHooks(
      project,
      "eval.failed",
      { suiteId: "claims", node: "lookup_policy", failed: 8 },
      registry
    );
    assert.ok(hookResults.length >= 1);
    assert.equal(hookResults[0].actionType, "jira.create_ticket");
  });

  it("passes all release gates and packages deployment bundle cleanly", () => {
    const project = loadAideProject(EXAMPLE_PROJECT);
    const packaged = packDeployBundle(project, "client-vpc");
    assert.equal(packaged.status, "packaged");
    assert.ok(packaged.gates.every((g) => g.passed));
    assert.ok(packaged.files.includes("Dockerfile"));
    assert.ok(packaged.files.includes("deployment.yaml"));
  });

  it("evaluates >= and <= flow conditions", () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "aide-flow-"));
    const run = (expression: string, failed: number) =>
      runFlow(
        {
          rootDir,
          flows: [
            {
              apiVersion: "aide/v1",
              id: "f",
              name: "f",
              trigger: { type: "manual" },
              nodes: [{ id: "c", type: "condition", label: "c", expression }],
              edges: [],
            },
          ],
        } as unknown as Parameters<typeof runFlow>[0],
        "f",
        { failed }
      ).steps[0].output as { conditionResult: boolean };

    assert.equal(run("failed >= 5", 5).conditionResult, true);
    assert.equal(run("failed >= 5", 4).conditionResult, false);
    assert.equal(run("failed <= 5", 5).conditionResult, true);
    assert.equal(run("failed <= 5", 6).conditionResult, false);
    fs.rmSync(rootDir, { recursive: true, force: true });
  });

  it("keeps extra arguments, quotes and user code when syncing Python and TypeScript", () => {
    const py = `@aide.node(id="t", kind="tool", label="T", tool="x", description="keep", retries=3, x=1, y=1)
def t(s): return s

def wire(agent):
    agent.connect("a", "b")

# --- AIDE Graph Edges ---
agent.connect("t", "t")
`;
    const agent = { id: "d", name: "D", entry: "a.py", runtime: "python" as const };
    const graph = parseAgentGraphFromSource(agent, py);
    graph.edges = graph.edges.filter((e) => e.from === "t");
    assert.equal(syncAgentGraphToSource(graph, py), py);

    graph.nodes[0].label = 'say "hi"';
    const updated = syncAgentGraphToSource(graph, py);
    assert.equal(parseAgentGraphFromSource(agent, updated).nodes[0].label, 'say "hi"');

    const tsAgent = { ...agent, entry: "a.ts", runtime: "typescript" as const };
    const ts = `aide.node({ id: "t", kind: "tool", label: "T: x", tool: "crm", model: "m", x: 1, y: 1 }, async (s) => s);
`;
    const tsOut = syncAgentGraphToSource(parseAgentGraphFromSource(tsAgent, ts), ts);
    assert.equal(tsOut.trim(), ts.trim());
  });
});
