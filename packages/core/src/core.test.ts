import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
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

  it("runs eval suites and attributes failures to the exact canvas node", () => {
    const project = loadAideProject(EXAMPLE_PROJECT);
    const evalRun = runEvalSuite(project, "claims");
    assert.equal(evalRun.total, 50);
    assert.equal(evalRun.passed, 42);
    assert.equal(evalRun.failed, 8);
    assert.equal(evalRun.failuresByNode.lookup_policy, 8);
    assert.equal(evalRun.status, "failed");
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

  it("blocks deployment when eval quality gate fails, and allows --force packaging", () => {
    const project = loadAideProject(EXAMPLE_PROJECT);
    const blocked = packDeployBundle(project, "client-vpc");
    assert.equal(blocked.status, "blocked_by_gates");

    const forced = packDeployBundle(project, "client-vpc", { force: true });
    assert.equal(forced.status, "packaged");
    assert.ok(forced.files.includes("Dockerfile"));
    assert.ok(forced.files.includes("deployment.yaml"));
  });
});
