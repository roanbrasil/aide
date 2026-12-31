import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BPMN_TEMPLATES,
  createBpmnTemplateXml,
  simulateBpmnXml,
  bpmnXmlToRunbookMarkdown,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const CLI_BIN = path.join(REPO_ROOT, "packages/cli/dist/index.js");

test("All 12 BPMN templates have complete BPMNDiagram DI shapes, edges, and valid lane/boundary refs", () => {
  assert.equal(BPMN_TEMPLATES.length, 12);
  for (const tpl of BPMN_TEMPLATES) {
    const xml = createBpmnTemplateXml(tpl.id, "claims-agent");
    const shapeIds = new Set(
      [...xml.matchAll(/<bpmndi:BPMNShape\b[^>]*bpmnElement="([^"]+)"/g)].map((m) => m[1])
    );
    const edgeIds = new Set(
      [...xml.matchAll(/<bpmndi:BPMNEdge\b[^>]*bpmnElement="([^"]+)"/g)].map((m) => m[1])
    );
    const topNodes = [
      ...xml.matchAll(
        /<bpmn:(startEvent|endEvent|serviceTask|userTask|scriptTask|sendTask|receiveTask|exclusiveGateway|parallelGateway|inclusiveGateway|intermediateThrowEvent|intermediateCatchEvent|boundaryEvent|subProcess|adHocSubProcess|callActivity)\b([^>]*?)(?:\/>|>)/g
      ),
    ];
    const allNodeIds = new Set();
    for (const m of topNodes) {
      const id = /id="([^"]+)"/.exec(m[2])?.[1];
      if (!id) continue;
      allNodeIds.add(id);
      if (id.startsWith("Tool_")) continue; // inner adHocSubProcess tools
      assert.ok(shapeIds.has(id), `${tpl.id}: missing BPMNShape for ${id}`);
      if (m[1] === "boundaryEvent") {
        const host = /attachedToRef="([^"]+)"/.exec(m[2])?.[1];
        assert.ok(host && allNodeIds.has(host), `${tpl.id}: boundaryEvent ${id} attachedTo invalid host`);
      }
    }
    for (const m of xml.matchAll(/<bpmn:sequenceFlow\b[^>]*id="([^"]+)"/g)) {
      assert.ok(edgeIds.has(m[1]), `${tpl.id}: missing BPMNEdge for ${m[1]}`);
    }
    for (const m of xml.matchAll(/<bpmn:flowNodeRef>([^<]+)<\/bpmn:flowNodeRef>/g)) {
      assert.ok(allNodeIds.has(m[1].trim()), `${tpl.id}: lane flowNodeRef ${m[1]} missing`);
    }
  }
});

test("simulateBpmnXml traverses parallel, exclusive branch, and boundary error paths across templates", () => {
  const cicd = createBpmnTemplateXml("cicd-release-gate", "claims-agent");
  const cicdSim = simulateBpmnXml(cicd);
  assert.equal(cicdSim.completed, true);
  assert.ok(cicdSim.visited.includes("Task_Tests"));
  assert.ok(cicdSim.visited.includes("Task_Security"));
  assert.ok(cicdSim.endEvents.includes("End_1"));

  const ml = createBpmnTemplateXml("ml-pipeline", "claims-agent");
  const mlPass = simulateBpmnXml(ml, { branchIndex: 0 });
  assert.ok(mlPass.endEvents.includes("End_Prod"));
  const mlFail = simulateBpmnXml(ml, { branchIndex: 1 });
  assert.ok(mlFail.endEvents.includes("End_Reject"));

  const saga = createBpmnTemplateXml("saga-compensation", "claims-agent");
  const sagaErr = simulateBpmnXml(saga, { triggerError: true });
  assert.equal(sagaErr.completed, true);
  assert.ok(sagaErr.visited.includes("Task_Compensate"));
  assert.ok(sagaErr.endEvents.includes("End_Failed"));
});

test("bpmnXmlToRunbookMarkdown generates Mermaid, swimlanes, step specs, and PASS status", () => {
  const xml = createBpmnTemplateXml("swimlanes-fullstack", "claims-agent");
  const md = bpmnXmlToRunbookMarkdown(xml, undefined, ["claims-agent"]);
  assert.match(md, /^# Multi-Lane Fullstack \+ AI \+ Ops/m);
  assert.match(md, /Lint Status\*\*: PASS \(0 error\(s\), 0 warning\(s\)\)/);
  assert.match(md, /```mermaid\nflowchart LR/);
  assert.match(md, /## Swimlanes \/ Ownership/);
  assert.match(md, /API & Gateway/);
  assert.match(md, /endpoint=`POST \/api\/cases`/);
  assert.match(md, /topic=`cases\.submitted`/);
  assert.match(md, /role=`ops-lead`/);
});

test("CLI runbook/simulate & Studio /api/bpmn/convert modes work end-to-end", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-bpmn-w3-"));
  fs.writeFileSync(
    path.join(tmp, "aide.yaml"),
    `apiVersion: aide/v1\nname: w3-test\nversion: 1.0.0\nagents:\n  - id: claims-agent\n    name: Claims\n    entry: agent.py\n`,
    "utf8"
  );
  const bpmnRel = "processes/saga.bpmn";
  const bpmnAbs = path.join(tmp, bpmnRel);
  fs.mkdirSync(path.dirname(bpmnAbs), { recursive: true });
  const xml = createBpmnTemplateXml("saga-compensation", "claims-agent");
  fs.writeFileSync(bpmnAbs, xml, "utf8");

  try {
    const rbOut = spawnSync(
      process.execPath,
      [CLI_BIN, "bpmn", "runbook", bpmnRel, "--project", tmp, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(rbOut.status, 0, rbOut.stderr);
    assert.match(JSON.parse(rbOut.stdout).markdown, /## Step Specifications/);

    const simOut = spawnSync(
      process.execPath,
      [CLI_BIN, "bpmn", "simulate", bpmnRel, "--trigger-error", "--project", tmp, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(simOut.status, 0, simOut.stderr);
    const simData = JSON.parse(simOut.stdout);
    assert.equal(simData.completed, true);
    assert.ok(simData.visited.includes("Task_Compensate"));

    const { startStudioServer } = await import(
      pathToFileURL(path.join(REPO_ROOT, "packages/studio/dist/server.js")).href
    );
    const { server, url } = await startStudioServer({ projectDir: tmp, port: 0 });
    const parsed = new URL(url);
    const headers = {
      "X-Aide-Token": parsed.hash.slice(7),
      "Content-Type": "application/json",
    };
    try {
      const rb = await (
        await fetch(`${parsed.origin}/api/bpmn/convert`, {
          method: "POST",
          headers,
          body: JSON.stringify({ mode: "runbook", xml }),
        })
      ).json();
      assert.equal(rb.ok, true);
      assert.match(rb.markdown, /## Flow Diagram/);

      const sim = await (
        await fetch(`${parsed.origin}/api/bpmn/convert`, {
          method: "POST",
          headers,
          body: JSON.stringify({ mode: "simulate", xml, triggerError: true }),
        })
      ).json();
      assert.equal(sim.ok, true);
      assert.equal(sim.completed, true);
      assert.ok(sim.visited.includes("Task_Compensate"));
    } finally {
      server.close();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("Process Studio exports Runbook MD purely via DOM", () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process.html"), "utf8");
  const processJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process.js"), "utf8");
  assert.match(html, /id="export-runbook"/);
  assert.match(processJs, /mode: "runbook"/);
  assert.doesNotMatch(processJs, /innerHTML|outerHTML|document\.write/);
});
