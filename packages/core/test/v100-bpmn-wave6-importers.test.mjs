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
  lintBpmnXml,
  bpmnXmlToOpenApiYaml,
  bpmnXmlToAsyncApiYaml,
  bpmnXmlToTerraformHcl,
  bpmnXmlToCrewAiPython,
  bpmnXmlToTemporalPython,
  specToBpmnXml,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const CLI_BIN = path.join(REPO_ROOT, "packages/cli/dist/index.js");

test("terraform, crewai, and temporal codegen emit valid HCL and compilable Python", () => {
  const ev = createBpmnTemplateXml("event-driven-dlq", "claims-agent");
  const tf = bpmnXmlToTerraformHcl(ev);
  assert.match(tf, /resource "aws_sqs_queue" "orders_dlq"/);
  assert.match(tf, /resource "aws_sqs_queue" "orders_created"/);

  const hitl = createBpmnTemplateXml("hitl-review", "claims-agent");
  const crewPy = bpmnXmlToCrewAiPython(hitl);
  assert.match(crewPy, /from crewai import Agent, Crew, Process, Task/);
  assert.match(crewPy, /human_input=True/);

  const temporalPy = bpmnXmlToTemporalPython(hitl);
  assert.match(temporalPy, /@workflow\.defn/);
  assert.match(temporalPy, /await workflow\.wait_condition/);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-py-cg-"));
  try {
    const f1 = path.join(tmp, "crew.py");
    const f2 = path.join(tmp, "temporal_workflow.py");
    fs.writeFileSync(f1, crewPy, "utf8");
    fs.writeFileSync(f2, temporalPy, "utf8");
    const c1 = spawnSync("python3", ["-m", "py_compile", f1], { encoding: "utf8" });
    const c2 = spawnSync("python3", ["-m", "py_compile", f2], { encoding: "utf8" });
    assert.equal(c1.status, 0, c1.stderr);
    assert.equal(c2.status, 0, c2.stderr);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("OpenAPI & AsyncAPI specs round-trip back into lint-clean BPMN 2.0 XML", () => {
  const sagaXml = createBpmnTemplateXml("saga-compensation", "claims-agent");
  const openApi = bpmnXmlToOpenApiYaml(sagaXml);
  const reOpenApi = specToBpmnXml(openApi);
  assert.equal(reOpenApi.kind, "openapi");
  assert.equal(reOpenApi.lint.valid, true, JSON.stringify(reOpenApi.lint.issues));
  assert.match(reOpenApi.xml, /aide:endpoint="POST \/payments\/charge"/);

  const evXml = createBpmnTemplateXml("event-driven-dlq", "claims-agent");
  const asyncApi = bpmnXmlToAsyncApiYaml(evXml);
  const reAsyncApi = specToBpmnXml(asyncApi);
  assert.equal(reAsyncApi.kind, "asyncapi");
  assert.equal(reAsyncApi.lint.valid, true, JSON.stringify(reAsyncApi.lint.issues));
  assert.match(reAsyncApi.xml, /aide:topic="orders\.created"/);
  assert.match(reAsyncApi.xml, /<bpmn:parallelGateway/);
});

test("factory-delivery template passes lint cleanly with 4/4 parallel gates", () => {
  assert.ok(BPMN_TEMPLATES.some((t) => t.id === "factory-delivery"));
  const xml = createBpmnTemplateXml("factory-delivery", "claims-agent");
  const report = lintBpmnXml(xml, ["claims-agent"]);
  assert.equal(report.valid, true, JSON.stringify(report.issues));
  assert.equal(report.errors, 0);
  assert.equal(report.warnings, 0);
  assert.match(xml, /4\/4 A FAVOR/);
});

test("CLI aide bpmn import-spec & Studio /api/bpmn/import-spec work end-to-end", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-spec-imp-"));
  fs.writeFileSync(
    path.join(tmp, "aide.yaml"),
    `apiVersion: aide/v1\nname: imp-test\nversion: 1.0.0\nagents:\n  - id: claims-agent\n    name: Claims\n    entry: agent.py\n`,
    "utf8"
  );
  const openApi = bpmnXmlToOpenApiYaml(createBpmnTemplateXml("saga-compensation", "claims-agent"));
  fs.writeFileSync(path.join(tmp, "api.yaml"), openApi, "utf8");

  try {
    const cliOut = spawnSync(
      process.execPath,
      [CLI_BIN, "bpmn", "import-spec", "api.yaml", "--out", "processes/api.bpmn", "--project", tmp, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(cliOut.status, 0, cliOut.stderr);
    const parsed = JSON.parse(cliOut.stdout);
    assert.equal(parsed.kind, "openapi");
    assert.equal(parsed.lint.valid, true);
    assert.ok(fs.existsSync(path.join(tmp, "processes/api.bpmn")));

    const { startStudioServer } = await import(
      pathToFileURL(path.join(REPO_ROOT, "packages/studio/dist/server.js")).href
    );
    const { server, url } = await startStudioServer({ projectDir: tmp, port: 0 });
    const parsedUrl = new URL(url);
    const headers = { "X-Aide-Token": parsedUrl.hash.slice(7), "Content-Type": "application/json" };
    try {
      const res = await (
        await fetch(`${parsedUrl.origin}/api/bpmn/import-spec`, {
          method: "POST",
          headers,
          body: JSON.stringify({ filePath: "api.yaml" }),
        })
      ).json();
      assert.equal(res.ok, true);
      assert.equal(res.kind, "openapi");
      assert.equal(res.lint.valid, true);
    } finally {
      server.close();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});
