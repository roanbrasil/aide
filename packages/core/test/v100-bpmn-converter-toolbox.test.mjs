import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  agentGraphToBpmnXml,
  bpmnXmlToFlow,
  flowToBpmnXml,
  loadAideProject,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const CLI_BIN = path.join(REPO_ROOT, "packages", "cli", "dist", "index.js");
const SAMPLE_PROJECT = path.join(REPO_ROOT, "examples", "insurance-claims-agent");

test("BPMN 2.0 converter round-trips insurance-claims Flow & AgentGraph cleanly", () => {
  const project = loadAideProject(SAMPLE_PROJECT);
  const flow = project.flows[0];
  assert.ok(flow);

  const flowXml = flowToBpmnXml(flow);
  assert.match(flowXml, /<bpmn:definitions/);
  assert.match(flowXml, /<bpmndi:BPMNDiagram/);
  assert.match(flowXml, /<bpmn:sequenceFlow/);

  const imported = bpmnXmlToFlow(flowXml, flow.id, flow.name);
  assert.equal(imported.apiVersion, "aide/v1");
  assert.equal(imported.nodes.length, flow.nodes.length);
  assert.equal(imported.edges.length, flow.edges.length);

  const graph = project.graphs[0];
  assert.ok(graph);
  const agentXml = agentGraphToBpmnXml(graph);
  assert.match(agentXml, /<bpmn:definitions/);
  assert.match(agentXml, /aide:nodeKind="/);
  assert.match(agentXml, /<bpmndi:BPMNShape/);
});

test("CLI aide bpmn export-flow/export-agent/import & aide toolbox work end-to-end", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-bpmn-cli-"));
  try {
    const outFlow = path.join(tmp, "claim.bpmn");
    const outAgent = path.join(tmp, "agent.bpmn");
    const outYaml = path.join(tmp, "imported.yaml");

    const expFlow = spawnSync(
      process.execPath,
      [CLI_BIN, "bpmn", "export-flow", "--project", SAMPLE_PROJECT, "--out", outFlow, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(expFlow.status, 0, expFlow.stderr);
    assert.ok(fs.existsSync(outFlow));

    const expAgent = spawnSync(
      process.execPath,
      [CLI_BIN, "bpmn", "export-agent", "--project", SAMPLE_PROJECT, "--out", outAgent, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(expAgent.status, 0, expAgent.stderr);
    assert.ok(fs.existsSync(outAgent));

    const imp = spawnSync(
      process.execPath,
      [CLI_BIN, "bpmn", "import", outFlow, "--project", SAMPLE_PROJECT, "--out", outYaml, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(imp.status, 0, imp.stderr);
    const impJson = JSON.parse(imp.stdout);
    assert.ok(impJson.nodes > 0);
    assert.ok(fs.existsSync(outYaml));

    const tb = spawnSync(
      process.execPath,
      [CLI_BIN, "toolbox", "--project", SAMPLE_PROJECT, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(tb.status, 0, tb.stderr);
    const tbJson = JSON.parse(tb.stdout);
    assert.equal(tbJson.version, "1.0.0");
    assert.ok(tbJson.cheatsheet.length >= 10);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Studio right-click context menu wires BPMN export/import actions", () => {
  const appJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/app.js"), "utf8");
  assert.match(appJs, /Export Agent to BPMN 2\.0…/);
  assert.match(appJs, /Export Flow to BPMN 2\.0…/);
  assert.match(appJs, /Convert BPMN to Flow YAML…/);
  assert.match(appJs, /\/api\/bpmn\/convert/);
});
