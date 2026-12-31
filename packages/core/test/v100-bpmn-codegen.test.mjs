import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parse as parseYaml } from "yaml";
import {
  createBpmnTemplateXml,
  bpmnXmlToGitHubActionsYaml,
  bpmnXmlToAsyncApiYaml,
  bpmnXmlToOpenApiYaml,
  bpmnXmlToLangGraphPython,
  bpmnXmlToKubernetesManifestYaml,
  bpmnXmlToChaskiSpecYaml,
} from "../dist/index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../..");
const CLI_BIN = path.join(REPO_ROOT, "packages/cli/dist/index.js");

test("bpmnXmlToGitHubActionsYaml generates valid parallel CI/CD workflow with approval environment", () => {
  const xml = createBpmnTemplateXml("cicd-release-gate", "claims-agent");
  const yaml = bpmnXmlToGitHubActionsYaml(xml);
  const doc = parseYaml(yaml);
  assert.equal(doc.name, "CI/CD Release Gate");
  assert.ok(doc.jobs.task_tests.needs.includes("task_build"));
  assert.ok(doc.jobs.task_security.needs.includes("task_build"));
  assert.ok(doc.jobs.task_approve.needs.includes("task_tests"));
  assert.ok(doc.jobs.task_approve.needs.includes("task_security"));
  assert.equal(doc.jobs.task_approve.environment, "release-manager");
  assert.equal(doc.jobs.task_build.steps.at(-1).run, "npm run build");
});

test("bpmnXmlToAsyncApiYaml generates valid AsyncAPI 3.0 channels, DLQ, and operations", () => {
  const xml = createBpmnTemplateXml("event-driven-dlq", "claims-agent");
  const yaml = bpmnXmlToAsyncApiYaml(xml);
  const doc = parseYaml(yaml);
  assert.equal(doc.asyncapi, "3.0.0");
  assert.equal(doc.channels.orders_created.address, "orders.created");
  assert.equal(doc.channels.orders_created["x-aide-dlq"], "orders.dlq");
  assert.equal(doc.operations.task_publish.action, "send");
  assert.equal(doc.operations.task_consumera.action, "receive");
  assert.equal(doc.operations.task_consumera["x-aide-max-retries"], 3);
});

test("bpmnXmlToOpenApiYaml generates valid OpenAPI 3.1 paths from aide:endpoint", () => {
  const xml = createBpmnTemplateXml("saga-compensation", "claims-agent");
  const yaml = bpmnXmlToOpenApiYaml(xml);
  const doc = parseYaml(yaml);
  assert.equal(doc.openapi, "3.1.0");
  assert.ok(doc.paths["/inventory/reserve"].post);
  assert.equal(doc.paths["/payments/charge"].post["x-aide-timeout-ms"], 5000);
  assert.ok(doc.paths["/inventory/release"].post);
});

test("CLI aide bpmn codegen & Studio /api/bpmn/convert mode=codegen work end-to-end", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-bpmn-codegen-"));
  fs.writeFileSync(
    path.join(tmp, "aide.yaml"),
    `apiVersion: aide/v1\nname: cg-test\nversion: 1.0.0\nagents:\n  - id: claims-agent\n    name: Claims\n    entry: agent.py\n`,
    "utf8"
  );
  const procDir = path.join(tmp, "processes");
  fs.mkdirSync(procDir, { recursive: true });
  const xml = createBpmnTemplateXml("event-driven-dlq", "claims-agent");
  fs.writeFileSync(path.join(procDir, "events.bpmn"), xml, "utf8");

  try {
    const out = spawnSync(
      process.execPath,
      [CLI_BIN, "bpmn", "codegen", "processes/events.bpmn", "--target", "asyncapi", "--project", tmp, "--json"],
      { encoding: "utf8" }
    );
    assert.equal(out.status, 0, out.stderr);
    const parsedOut = JSON.parse(out.stdout);
    assert.equal(parsedOut.filename, "asyncapi.yaml");
    assert.equal(parseYaml(parsedOut.yaml).asyncapi, "3.0.0");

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
      const res = await (
        await fetch(`${parsed.origin}/api/bpmn/convert`, {
          method: "POST",
          headers,
          body: JSON.stringify({ mode: "codegen", target: "openapi", xml: createBpmnTemplateXml("saga-compensation", "claims-agent") }),
        })
      ).json();
      assert.equal(res.ok, true);
      assert.equal(res.filename, "openapi.yaml");
      assert.equal(parseYaml(res.yaml).openapi, "3.1.0");
    } finally {
      server.close();
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test("Process Studio exposes spec codegen selector purely via DOM", () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process.html"), "utf8");
  const processJs = fs.readFileSync(path.join(REPO_ROOT, "packages/studio/public/process.js"), "utf8");
  assert.match(html, /id="codegen-select"/);
  assert.match(html, /value="langgraph"/);
  assert.match(html, /value="k8s"/);
  assert.match(html, /value="chaski"/);
  assert.match(processJs, /mode: "codegen"/);
  assert.doesNotMatch(processJs, /innerHTML|outerHTML|document\.write/);
});

test("bpmnXmlToLangGraphPython generates syntactically valid Python with conditional routing and HITL interrupts", () => {
  const xml = createBpmnTemplateXml("hitl-review", "claims-agent");
  const py = bpmnXmlToLangGraphPython(xml);
  assert.match(py, /StateGraph\(WorkflowState\)/);
  assert.match(py, /add_conditional_edges/);
  assert.match(py, /interrupt_before=\["task_approve"\]/);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-lg-"));
  const file = path.join(tmp, "graph.py");
  try {
    fs.writeFileSync(file, py, "utf8");
    const chk = spawnSync("python3", ["-m", "py_compile", file], { encoding: "utf8" });
    assert.equal(chk.status, 0, chk.stderr);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("bpmnXmlToKubernetesManifestYaml and bpmnXmlToChaskiSpecYaml emit valid specs", () => {
  const cicd = createBpmnTemplateXml("cicd-release-gate", "claims-agent");
  const k8sDoc = parseYaml(bpmnXmlToKubernetesManifestYaml(cicd));
  assert.equal(k8sDoc.kind, "Job");
  assert.equal(k8sDoc.spec.template.spec.automountServiceAccountToken, false);
  assert.equal(k8sDoc.spec.template.spec.containers[0].securityContext.runAsNonRoot, true);
  assert.ok(k8sDoc.spec.template.spec.containers.some((c) => c.image === "node:20-alpine"));

  const ev = createBpmnTemplateXml("event-driven-dlq", "claims-agent");
  const chaskiDoc = parseYaml(bpmnXmlToChaskiSpecYaml(ev));
  assert.equal(chaskiDoc.apiVersion, "chaski/v1");
  assert.equal(chaskiDoc.kind, "EventTopology");
  assert.equal(chaskiDoc.spec.topics[0].name, "orders.created");
  assert.equal(chaskiDoc.spec.topics[0].dlq, "orders.dlq");
  assert.equal(chaskiDoc.spec.producers.length, 1);
  assert.equal(chaskiDoc.spec.consumers.length, 2);
});
