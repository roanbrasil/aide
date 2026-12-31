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
  diffBpmnXml,
  flowToBpmnXml,
  agentGraphToBpmnXml,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");

test("All 11 multi-domain BPMN templates use urn:aide:bpmn:v1, pass lint cleanly, and export Mermaid", () => {
  assert.equal(BPMN_TEMPLATES.length, 11);
  const categories = new Set(BPMN_TEMPLATES.map((t) => t.category));
  assert.ok(categories.has("AI / Agents"));
  assert.ok(categories.has("Backend / Microservices"));
  assert.ok(categories.has("Event-Driven / Kafka"));
  assert.ok(categories.has("CI/CD & DevOps"));
  assert.ok(categories.has("Data / ML / MLOps"));
  assert.ok(categories.has("SRE / Incidents"));
  assert.ok(categories.has("Compliance / LGPD"));

  for (const tpl of BPMN_TEMPLATES) {
    const xml = createBpmnTemplateXml(tpl.id, "claims-agent");
    assert.match(xml, /xmlns:aide="urn:aide:bpmn:v1"/, `${tpl.id} must use urn:aide:bpmn:v1`);
    assert.doesNotMatch(xml, /aide-ide\.dev\/schema\/bpmn/, `${tpl.id} must not use legacy namespace`);
    const report = lintBpmnXml(xml, ["claims-agent"]);
    assert.equal(report.valid, true, `${tpl.id} lint invalid: ${JSON.stringify(report.issues)}`);
    assert.equal(report.errors, 0, `${tpl.id} errors: ${JSON.stringify(report.issues)}`);
    assert.equal(report.warnings, 0, `${tpl.id} warnings: ${JSON.stringify(report.issues)}`);
    const mmd = bpmnXmlToMermaid(xml);
    assert.match(mmd, /^flowchart LR\n/, `${tpl.id} mermaid header`);
    assert.equal(diffBpmnXml(xml, xml).equal, true, `${tpl.id} self-diff must be equal`);
  }
});

test("flowToBpmnXml and agentGraphToBpmnXml emit unified urn:aide:bpmn:v1 namespace", () => {
  const flowXml = flowToBpmnXml({
    apiVersion: "aide/v1",
    id: "sample",
    name: "Sample",
    trigger: { type: "manual" },
    nodes: [
      { id: "start", type: "trigger", label: "Start" },
      { id: "step", type: "action", label: "Step", action: "log" },
    ],
    edges: [{ from: "start", to: "step" }],
  });
  assert.match(flowXml, /xmlns:aide="urn:aide:bpmn:v1"/);

  const agentXml = agentGraphToBpmnXml({
    agentId: "demo",
    file: "agents/demo.py",
    runtime: "python",
    nodes: [
      { id: "in", kind: "input", label: "In" },
      { id: "out", kind: "output", label: "Out" },
    ],
    edges: [{ from: "in", to: "out" }],
  });
  assert.match(agentXml, /xmlns:aide="urn:aide:bpmn:v1"/);
});

test("lintBpmnXml flags unattached boundaryEvent and accepts ServiceTask with aide:endpoint", () => {
  const bad = `<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL"><bpmn:process id="P"><bpmn:startEvent id="S" /><bpmn:boundaryEvent id="B" attachedToRef="MISSING" /><bpmn:endEvent id="E" /><bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="E" /><bpmn:sequenceFlow id="F2" sourceRef="B" targetRef="E" /></bpmn:process></bpmn:definitions>`;
  const badReport = lintBpmnXml(bad);
  assert.equal(badReport.valid, false);
  assert.ok(badReport.issues.some((i) => i.rule === "unattached-boundary-event"));

  const httpOk = `<?xml version="1.0"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:aide="urn:aide:bpmn:v1"><bpmn:process id="P"><bpmn:startEvent id="S" /><bpmn:serviceTask id="T" name="Call API" aide:endpoint="POST /charge" /><bpmn:endEvent id="E" /><bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="T" /><bpmn:sequenceFlow id="F2" sourceRef="T" targetRef="E" /></bpmn:process></bpmn:definitions>`;
  const okReport = lintBpmnXml(httpOk);
  assert.equal(okReport.valid, true);
  assert.equal(okReport.errors, 0);
});

test("process-lint.js accepts multi-domain BPMN elements and process.js stays pure-DOM", async () => {
  const { lintProcessDefinitions } = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/studio/public/process-lint.js")).href
  );
  const mk = (id, $type, extra = {}) => ({
    id,
    $type: `bpmn:${$type}`,
    name: id,
    get: (k) => extra[k],
    ...extra,
  });
  const s = mk("s", "StartEvent");
  const build = mk("build", "ScriptTask");
  const split = mk("split", "ParallelGateway");
  const api = mk("api", "ServiceTask", { "aide:endpoint": "POST /x" });
  const pub = mk("pub", "SendTask");
  const join = mk("join", "ParallelGateway");
  const review = mk("review", "UserTask");
  const errB = mk("errB", "BoundaryEvent", { attachedToRef: api });
  const e = mk("e", "EndEvent");
  const fl = (id, sourceRef, targetRef) => ({ id, $type: "bpmn:SequenceFlow", sourceRef, targetRef });
  const issues = lintProcessDefinitions(
    {
      rootElements: [
        {
          $type: "bpmn:Process",
          flowElements: [
            s, build, split, api, pub, join, review, errB, e,
            fl("f1", s, build),
            fl("f2", build, split),
            fl("f3", split, api),
            fl("f4", split, pub),
            fl("f5", api, join),
            fl("f6", pub, join),
            fl("f7", join, review),
            fl("f8", review, e),
            fl("f9", errB, review),
          ],
        },
      ],
    },
    []
  );
  assert.equal(issues.filter((i) => i.severity === "error").length, 0, JSON.stringify(issues));
  assert.equal(issues.filter((i) => i.rule === "unsupported-element").length, 0, JSON.stringify(issues));

  const processJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process.js"), "utf8");
  const processHtml = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process.html"), "utf8");
  assert.match(processJs, /ScriptBinding/);
  assert.match(processJs, /EventBinding/);
  assert.match(processJs, /GovernanceBinding/);
  assert.match(processHtml, /id="ext-endpoint"/);
  assert.match(processHtml, /id="ext-topic"/);
  assert.match(processHtml, /id="ext-command"/);
  assert.doesNotMatch(processJs, /innerHTML|outerHTML|document\.write/);
});
