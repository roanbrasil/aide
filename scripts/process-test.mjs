import {
  prepareRun,
  runProcess,
} from "../packages/studio/public/process-run.js";
import { cpSync } from "node:fs";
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
const agents = ["claims-agent"];
const noDispatch = () => {
  throw Error("unexpected dispatch");
};
const hooks = {
  invoke: noDispatch,
  report() {},
  choose: noDispatch,
  stopped: () => false,
};
const plan = prepareRun(example, agents);
assert.equal(
  await runProcess(plan, {}, { ...hooks, choose: () => 1 }),
  "Rejected",
);
assert.equal(
  await runProcess(plan, {}, { ...hooks, choose: () => -1 }),
  "Stopped",
);
assert.equal(
  await runProcess(
    plan,
    {},
    {
      ...hooks,
      choose: () => 0,
      invoke: (agentId, state) => ({ agentId, state, status: "completed" }),
    },
  ),
  "Completed",
);
assert.throws(
  () =>
    prepareRun(
      graph(start, end, { ...flow(start, end), conditionExpression: {} }),
      agents,
    ),
  /Unsupported execution/,
);
await assert.rejects(runProcess(plan, [], hooks), /JSON object/);

const second = { ...service, id: "after-approval" };
const sequential = prepareRun(
  graph(
    start,
    service,
    review,
    second,
    end,
    flow(start, service),
    flow(service, review),
    flow(review, second),
    flow(second, end),
  ),
  agents,
);
let calls = 0;
const invoke = (agentId, state) => {
  assert.equal(state.count, calls);
  return { status: "completed", agentId, state: { count: ++calls } };
};
assert.equal(
  await runProcess(
    sequential,
    { count: 0 },
    { ...hooks, invoke, choose: () => 0 },
  ),
  "Completed",
);
assert.equal(calls, 2);
calls = 0;
assert.equal(
  await runProcess(
    sequential,
    { count: 0 },
    { ...hooks, invoke, choose: () => 1 },
  ),
  "Rejected",
);
assert.equal(calls, 1);
assert.equal(
  await runProcess(sequential, {}, { ...hooks, step: true, choose: () => -1 }),
  "Stopped",
);
await assert.rejects(
  runProcess(
    sequential,
    {},
    { ...hooks, invoke: () => ({ status: "failed", error: "task failed" }) },
  ),
  /task failed/,
);
let stopped = false;
assert.equal(
  await runProcess(
    sequential,
    {},
    {
      ...hooks,
      stopped: () => stopped,
      invoke: (agentId, state) => {
        stopped = true;
        return { agentId, state, status: "completed" };
      },
    },
  ),
  "Stopped",
);
process.env.XDG_DATA_HOME = join(root, "history");
cpSync("examples/insurance-claims-agent", root, {
  recursive: true,
  filter: (p) => !p.endsWith(".aide"),
});
const { server, url } = await startStudioServer({
  projectDir: root,
  host: "127.0.0.1",
  port: 0,
});
try {
  const { origin, hash } = new URL(url);
  async function dispatch(agentId, input) {
    const response = await fetch(origin + "/api/agent/run", {
      method: "POST",
      headers: {
        "X-Aide-Token": hash.slice(7),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ agentId, input }),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  let result;
  const live = {
    ...hooks,
    invoke: dispatch,
    choose: () => 0,
    report: (node, phase, data) => {
      if (node.id === "end") result = data;
    },
  };
  assert.equal(
    await runProcess(plan, { policy_id: "POL-20001", amount: 12500 }, live),
    "Completed",
  );
  assert.equal(result.status, "approved_for_review");
  assert.equal(result.priority, "high");
  result = null;
  await assert.rejects(runProcess(plan, { amount: "invalid" }, live));
  assert.equal(result, null);
  for (const asset of [
    "/process.html",
    "/bpmn/bpmn-modeler.production.min.js",
    "/bpmn/assets/bpmn-font/css/bpmn-embedded.css",
  ]) {
    const response = await fetch(origin + asset);
    assert.equal(response.status, 200);
    await response.arrayBuffer();
  }
  const path = "processes/new.bpmn";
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
