import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BPMN_TEMPLATES,
  createBpmnTemplateXml,
  lintBpmnXml,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const CLI_BIN = path.join(REPO_ROOT, "packages", "cli", "dist", "index.js");
const SAMPLE_PROJECT = path.join(REPO_ROOT, "examples", "insurance-claims-agent");

test("BPMN templates generate clean urn:aide:bpmn:v1 XML passing lintBpmnXml with 0 errors and 0 warnings", () => {
  assert.equal(BPMN_TEMPLATES.length, 4);
  for (const tpl of BPMN_TEMPLATES) {
    const xml = createBpmnTemplateXml(tpl.id, "claims-agent");
    assert.match(xml, /xmlns:aide="urn:aide:bpmn:v1"/);
    assert.match(xml, /<bpmndi:BPMNDiagram/);
    const report = lintBpmnXml(xml, ["claims-agent"]);
    assert.equal(report.valid, true, `${tpl.id} should be valid: ${JSON.stringify(report.issues)}`);
    assert.equal(report.errors, 0);
    assert.equal(report.warnings, 0, `${tpl.id} unexpected warnings: ${JSON.stringify(report.issues)}`);
  }
});

test("lintBpmnXml detects structural, binding, cycle, and AI-governance issues", () => {
  const broken = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:aide="urn:aide:bpmn:v1">
    <bpmn:process id="P1">
      <bpmn:startEvent id="S1" />
      <bpmn:startEvent id="S2" />
      <bpmn:serviceTask id="T1" aide:agentRef="ghost" />
      <bpmn:serviceTask id="T2" name="Ambig" aide:agentRef="claims-agent" aide:prompt="hi" />
      <bpmn:serviceTask id="T3" name="Unassigned" />
      <bpmn:exclusiveGateway id="G1" name="Branch" />
      <bpmn:sequenceFlow id="F1" sourceRef="S1" targetRef="T1" />
      <bpmn:sequenceFlow id="F2" sourceRef="T1" targetRef="G1" />
      <bpmn:sequenceFlow id="F3" sourceRef="G1" targetRef="T1" />
      <bpmn:sequenceFlow id="F4" sourceRef="G1" targetRef="MISSING" />
    </bpmn:process>
  </bpmn:definitions>`;
  const report = lintBpmnXml(broken, ["claims-agent"]);
  assert.equal(report.valid, false);
  const rules = new Set(report.issues.map((i) => i.rule));
  for (const expected of [
    "multiple-start-events",
    "missing-end-event",
    "missing-label",
    "unknown-agent-ref",
    "ambiguous-agent-binding",
    "unassigned-agent-task",
    "broken-sequence-flow",
    "gateway-needs-branch",
    "unlabeled-gateway-flow",
    "cycle-detected",
    "hitl-recommended",
  ]) {
    assert.ok(rules.has(expected), `Expected rule "${expected}" in ${JSON.stringify([...rules])}`);
  }
});

test("process-lint.js lintProcessDefinitions runs directly and stays XSS-safe", async () => {
  const lintUrl = pathToFileURL(path.join(REPO_ROOT, "packages/studio/public/process-lint.js")).href;
  const { lintProcessDefinitions } = await import(lintUrl);

  const mkEl = (type, id, name, attrs = {}) => ({
    $type: `bpmn:${type}`,
    id,
    name,
    get: (k) => attrs[k],
  });
  const s = mkEl("StartEvent", "S1", "Start");
  const t = mkEl("ServiceTask", "T1", "Analyze", { "aide:agentRef": "claims-agent" });
  const u = mkEl("UserTask", "U1", "Review");
  const e = mkEl("EndEvent", "E1", "Done");
  const defs = {
    rootElements: [
      {
        $type: "bpmn:Process",
        flowElements: [
          s,
          t,
          u,
          e,
          { $type: "bpmn:SequenceFlow", id: "F1", sourceRef: s, targetRef: t },
          { $type: "bpmn:SequenceFlow", id: "F2", sourceRef: t, targetRef: u },
          { $type: "bpmn:SequenceFlow", id: "F3", sourceRef: u, targetRef: e },
        ],
      },
    ],
  };
  assert.deepEqual(lintProcessDefinitions(defs, ["claims-agent"]), []);

  for (const rel of [
    "packages/studio/public/process-lint.js",
    "packages/studio/public/process.js",
    "packages/studio/public/process-panel.js",
  ]) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    assert.doesNotMatch(src, /innerHTML|outerHTML|document\.write/, `${rel} must avoid raw HTML injection`);
  }
  const html = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process.html"), "utf8");
  assert.match(html, /id="export-svg"/);
  assert.match(html, /id="export-flow"/);
  assert.match(html, /id="lint-summary"/);
  assert.match(html, /id="lint-list"/);
});

test("CLI aide bpmn templates/new/lint works end-to-end", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-bpmn-lint-"));
  try {
    const tpls = spawnSync(
      process.execPath,
      [CLI_BIN, "bpmn", "templates", "--project", SAMPLE_PROJECT, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(tpls.status, 0, tpls.stderr);
    assert.equal(JSON.parse(tpls.stdout).templates.length, 4);

    const outPath = path.join(tmp, "hitl.bpmn");
    const created = spawnSync(
      process.execPath,
      [CLI_BIN, "bpmn", "new", "hitl-review", "--agent", "claims-agent", "--project", SAMPLE_PROJECT, "--out", outPath, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(created.status, 0, created.stderr);
    assert.ok(fs.existsSync(outPath));

    const lintOk = spawnSync(
      process.execPath,
      [CLI_BIN, "bpmn", "lint", outPath, "--project", SAMPLE_PROJECT, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(lintOk.status, 0, lintOk.stderr);
    const parsed = JSON.parse(lintOk.stdout);
    assert.equal(parsed.valid, true);
    assert.equal(parsed.errors, 0);

    const badPath = path.join(tmp, "bad.bpmn");
    fs.writeFileSync(badPath, "<bpmn:definitions><bpmn:process id='P'><bpmn:serviceTask id='T'/></bpmn:process></bpmn:definitions>", "utf8");
    const lintBad = spawnSync(
      process.execPath,
      [CLI_BIN, "bpmn", "lint", badPath, "--project", SAMPLE_PROJECT, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(lintBad.status, 1);
    assert.equal(JSON.parse(lintBad.stdout).valid, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});
