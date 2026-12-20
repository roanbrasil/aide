import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkProcess } from "../packages/studio/public/process-check.js";
import { startStudioServer } from "../packages/studio/dist/server.js";

const node = (id, kind) => ({ id, $type: "bpmn:" + kind });
const start = node("start", "StartEvent"),
  end = node("end", "EndEvent");
const service = {
  ...node("service", "ServiceTask"),
  get: (key) => (key === "aide:agentRef" ? "claims-agent" : undefined),
};
const review = node("review", "UserTask"),
  split = node("split", "ExclusiveGateway");
const flow = (sourceRef, targetRef) => ({
  $type: "bpmn:SequenceFlow",
  sourceRef,
  targetRef,
});
const graph = (...flowElements) => ({
  rootElements: [{ $type: "bpmn:Process", flowElements }],
});
const example = graph(
  start,
  split,
  service,
  review,
  end,
  flow(start, split),
  flow(split, service),
  flow(split, review),
  flow(review, end),
  flow(service, end),
);
assert.equal(checkProcess(example, ["claims-agent"]).length, 5);
assert.throws(() => checkProcess(example, []), /Choose a project agent/);
assert.throws(() => checkProcess(graph(start, end), []), /connections/);
assert.throws(
  () =>
    checkProcess(
      graph(start, end, flow(start, end), review, flow(review, review)),
      [],
    ),
  /cycle/,
);
assert.throws(
  () => checkProcess(graph(start, node("code", "ScriptTask")), []),
  /Unsupported/,
);
assert.throws(
  () => checkProcess(graph(start, end, flow(start, null)), []),
  /endpoint/,
);
assert.throws(
  () => checkProcess(graph(start, end, flow(start, end), review), []),
  /disconnected/,
);

const root = mkdtempSync(join(tmpdir(), "aide-process-"));
process.env.XDG_DATA_HOME = join(root, "history");
const { server, url } = await startStudioServer({
  projectDir: root,
  host: "127.0.0.1",
  port: 0,
});
try {
  const { origin, hash } = new URL(url);
  for (const asset of [
    "/process.html",
    "/bpmn/bpmn-modeler.production.min.js",
    "/bpmn/assets/bpmn-font/css/bpmn-embedded.css",
  ]) {
    const response = await fetch(origin + asset);
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  const path = "processes/review.bpmn";
  async function put(content, expected) {
    const response = await fetch(origin + "/api/file", {
      method: "PUT",
      headers: {
        "X-Aide-Token": hash.slice(7),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ content, expected, path }),
    });
    return response.status;
  }
  assert.equal(await put("original", null), 200);
  assert.equal(await put("conflict", null), 409);
  assert.equal(await put("new", "original"), 200);
  assert.equal(await put("stale", "original"), 409);
  assert.equal(readFileSync(join(root, path), "utf8"), "new");
  console.log("BPMN checks and guarded writes passed.");
} finally {
  server.close();
  rmSync(root, { recursive: true, force: true });
}
