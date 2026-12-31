import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { bpmnXmlToMermaid, createBpmnTemplateXml } from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const CLI_BIN = path.join(REPO_ROOT, "packages", "cli", "dist", "index.js");
const SAMPLE_PROJECT = path.join(REPO_ROOT, "examples", "insurance-claims-agent");

test("bpmnXmlToMermaid renders flowchart LR including adHocSubProcess subgraph & gateways", () => {
  const toolboxXml = createBpmnTemplateXml("agent-toolbox", "claims-agent");
  const mmd = bpmnXmlToMermaid(toolboxXml);
  assert.match(mmd, /^flowchart LR/m);
  assert.match(mmd, /subgraph Sub_Toolbox\[/);
  assert.match(mmd, /Tool_Lookup\["Lookup Policy Record"\]/);
  assert.match(mmd, /Task_Review\[\/"Approve Final Action \(HITL\)"\/\]/);

  const hitlXml = createBpmnTemplateXml("hitl-review", "claims-agent");
  const hitlMmd = bpmnXmlToMermaid(hitlXml);
  assert.match(hitlMmd, /Gw_Risk\{"High Risk\?"\}/);
  assert.match(hitlMmd, /-->\|"high risk"\|/);
});

test("CLI aide bpmn mermaid & Studio /api/bpmn/templates + mermaid/template convert work end-to-end", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-bpmn-mmd-"));
  const { startStudioServer } = await import(
    pathToFileURL(path.join(REPO_ROOT, "packages/studio/dist/server.js")).href
  );
  const { server, url } = await startStudioServer({ projectDir: SAMPLE_PROJECT, port: 0 });
  const parsed = new URL(url);
  const headers = {
    "X-Aide-Token": parsed.hash.slice(7),
    "Content-Type": "application/json",
  };
  try {
    const cliOut = spawnSync(
      process.execPath,
      [CLI_BIN, "bpmn", "mermaid", "processes/review.bpmn", "--project", SAMPLE_PROJECT, "--json"],
      { encoding: "utf8" },
    );
    assert.equal(cliOut.status, 0, cliOut.stderr);
    assert.match(JSON.parse(cliOut.stdout).mermaid, /^flowchart LR/m);

    const tpls = await (await fetch(`${parsed.origin}/api/bpmn/templates`, { headers })).json();
    assert.ok(tpls.templates.length >= 11);

    const generated = await (
      await fetch(`${parsed.origin}/api/bpmn/convert`, {
        method: "POST",
        headers,
        body: JSON.stringify({ mode: "template", id: "agent-toolbox" }),
      })
    ).json();
    assert.equal(generated.ok, true);
    assert.match(generated.xml, /<bpmn:adHocSubProcess/);

    const mmdRes = await (
      await fetch(`${parsed.origin}/api/bpmn/convert`, {
        method: "POST",
        headers,
        body: JSON.stringify({ mode: "mermaid", xml: generated.xml }),
      })
    ).json();
    assert.equal(mmdRes.ok, true);
    assert.match(mmdRes.mermaid, /subgraph Sub_Toolbox/);
  } finally {
    server.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Studio coworker.js and process.html/process.js wire Kalmar UI, Template Picker & Mermaid copy safely", () => {
  const coworkerJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/coworker.js"), "utf8");
  assert.match(coworkerJs, /\/api\/kalmar\/runs/);
  assert.match(coworkerJs, /Kalmar Experiment Runs/);
  assert.doesNotMatch(coworkerJs, /innerHTML|outerHTML|document\.write/);

  const html = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process.html"), "utf8");
  assert.match(html, /id="template-select"/);
  assert.match(html, /id="export-mermaid"/);

  const procJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process.js"), "utf8");
  assert.match(procJs, /\/api\/bpmn\/templates/);
  assert.match(procJs, /mode: "mermaid"/);
  assert.doesNotMatch(procJs, /innerHTML|outerHTML|document\.write/);
});
