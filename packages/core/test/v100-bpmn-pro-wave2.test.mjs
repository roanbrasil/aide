import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BPMN_TEMPLATES,
  createBpmnTemplateXml,
  lintBpmnXml,
  bpmnXmlToMermaid,
  flowToBpmnXml,
  bpmnXmlToFlow,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

test("Token simulation (process-sim.js) traverses ParallelGateway, ExclusiveGateway, and BoundaryEvent error path", async () => {
  const { createTokenSimulation, stepSimulation, inspectActiveToken } = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/studio/public/process-sim.js")).href
  );

  const mk = (id, $type, extra = {}) => ({ id, $type: `bpmn:${$type}`, name: id, ...extra });
  const s = mk("s", "StartEvent");
  const split = mk("split", "ParallelGateway");
  const a = mk("a", "ServiceTask");
  const errB = mk("errB", "BoundaryEvent", { attachedToRef: a });
  const comp = mk("comp", "UserTask");
  const b = mk("b", "ScriptTask");
  const gw = mk("gw", "ExclusiveGateway");
  const e1 = mk("e1", "EndEvent");
  const e2 = mk("e2", "EndEvent");
  const fl = (id, sourceRef, targetRef, name) => ({ id, $type: "bpmn:SequenceFlow", sourceRef, targetRef, name });
  const defs = {
    rootElements: [
      {
        $type: "bpmn:Process",
        flowElements: [
          s, split, a, errB, comp, b, gw, e1, e2,
          fl("f1", s, split),
          fl("f2", split, a),
          fl("f3", split, b),
          fl("f4", a, e1),
          fl("f5", b, gw),
          fl("f6", gw, e1, "ok"),
          fl("f7", gw, e2, "retry"),
          fl("f8", errB, comp, "onError"),
          fl("f9", comp, e2),
        ],
      },
    ],
  };

  let state = createTokenSimulation(defs);
  assert.deepEqual(state.active, ["s"]);
  state = stepSimulation(state); // -> split
  assert.deepEqual(state.active, ["split"]);
  state = stepSimulation(state); // -> a, b (parallel fork!)
  assert.deepEqual(state.active, ["a", "b"]);
  assert.equal(inspectActiveToken(state).canTriggerError, true);

  // Trigger boundary error on "a" -> routes to errB
  state = stepSimulation(state, { triggerError: true });
  assert.equal(state.active[0], "errB");
  state = stepSimulation(state); // -> comp
  assert.ok(state.active.includes("comp"));

  // Advance until gateway "gw" reaches the front
  for (let i = 0; i < 8 && state.active[0] !== "gw" && !state.done; i++) {
    state = stepSimulation(state);
  }
  assert.equal(state.active[0], "gw");
  const branches = inspectActiveToken(state).branches;
  assert.equal(branches.length, 2);
  state = stepSimulation(state, { choiceIndex: 1 }); // choose "retry" -> e2
  assert.ok(state.active.includes("e2"));
});

test("flowToBpmnXml <-> bpmnXmlToFlow round-trips extended aide:* config metadata", () => {
  const original = {
    apiVersion: "aide/v1",
    id: "roundtrip-flow",
    name: "Roundtrip Flow",
    trigger: { type: "manual" },
    nodes: [
      { id: "start", type: "trigger", label: "Start" },
      {
        id: "call_api",
        type: "action",
        label: "Charge API",
        action: "http_request",
        config: {
          endpoint: "POST /payments/charge",
          method: "POST",
          maxRetries: "3",
          timeoutMs: "5000",
          piiPolicy: "strict",
          outputSchema: "schemas/charge.json",
        },
      },
      {
        id: "approve",
        type: "human_approval",
        label: "Ops Approval",
        config: { approvalRole: "ops-lead", slaMs: "60000" },
      },
    ],
    edges: [
      { from: "start", to: "call_api" },
      { from: "call_api", to: "approve" },
    ],
  };

  const xml = flowToBpmnXml(original);
  const back = bpmnXmlToFlow(xml, "roundtrip-flow", "Roundtrip Flow");
  const api = back.nodes.find((n) => n.id === "call_api");
  assert.equal(api.config.endpoint, "POST /payments/charge");
  assert.equal(api.config.method, "POST");
  assert.equal(api.config.maxRetries, "3");
  assert.equal(api.config.timeoutMs, "5000");
  assert.equal(api.config.piiPolicy, "strict");
  assert.equal(api.config.outputSchema, "schemas/charge.json");
  const approve = back.nodes.find((n) => n.id === "approve");
  assert.equal(approve.config.approvalRole, "ops-lead");
  assert.equal(approve.config.slaMs, "60000");
});

test("swimlanes-fullstack template includes laneSet, passes lint cleanly, and exports Mermaid subgraphs", () => {
  assert.ok(BPMN_TEMPLATES.length >= 12);
  assert.ok(BPMN_TEMPLATES.some((t) => t.id === "swimlanes-fullstack"));
  const xml = createBpmnTemplateXml("swimlanes-fullstack", "claims-agent");
  assert.match(xml, /<bpmn:laneSet\b/);
  assert.match(xml, /name="API &amp; Gateway"/);
  assert.match(xml, /name="AI &amp; Messaging"/);
  assert.match(xml, /name="Human Ops"/);
  const report = lintBpmnXml(xml, ["claims-agent"]);
  assert.equal(report.valid, true, JSON.stringify(report.issues));
  assert.equal(report.errors, 0);
  assert.equal(report.warnings, 0);

  const mmd = bpmnXmlToMermaid(xml);
  assert.match(mmd, /subgraph Lane_Api\["API & Gateway"\]/);
  assert.match(mmd, /subgraph Lane_Ai\["AI & Messaging"\]/);
  assert.match(mmd, /subgraph Lane_Ops\["Human Ops"\]/);
});

test("Process Studio wires Token Simulation and Lint Quick-Fix purely via DOM", () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process.html"), "utf8");
  const processJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process.js"), "utf8");
  const simJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process-sim.js"), "utf8");
  assert.match(html, /id="sim-toggle"/);
  assert.match(html, /id="sim-panel"/);
  assert.match(processJs, /applyQuickFix/);
  assert.match(processJs, /createTokenSimulation/);
  assert.doesNotMatch(processJs, /innerHTML|outerHTML|document\.write/);
  assert.doesNotMatch(simJs, /innerHTML|outerHTML|document\.write/);
});
