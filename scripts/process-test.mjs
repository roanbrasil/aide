import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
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
const comparison = {
  ...node("classify", "ServiceTask"),
  get: (key) => (key === "aide:prompt" ? "Classify" : undefined),
};
const modelPlan = prepareRun(
  graph(
    start,
    comparison,
    service,
    end,
    flow(start, comparison),
    flow(comparison, service),
    flow(service, end),
  ),
  agents,
);
const modelHooks = {
  ...hooks,
  models: [{ id: "a" }, { id: "b" }],
  choose: () => 0,
  infer: async (model, prompt, state) => {
    assert.equal(prompt, "Classify");
    assert.deepEqual(state, { value: 42 });
    return { modelId: model.id, content: "answer " + model.id };
  },
};
let dispatchCount = 0;
const useB = (agentId, state) => {
  assert.deepEqual(state, {
    value: 42,
    modelResults: { classify: { modelId: "b", content: "answer b" } },
  });
  dispatchCount++;
  return { status: "completed", agentId, state };
};
assert.equal(
  await runProcess(
    modelPlan,
    { value: 42 },
    { ...modelHooks, invoke: useB, choose: (_, choices) => choices.length - 1 },
  ),
  "Completed",
);
assert.equal(dispatchCount, 1);
assert.equal(
  await runProcess(
    modelPlan,
    { value: 42 },
    {
      ...modelHooks,
      invoke: useB,
      infer: (model, ...args) => {
        if (model.id === "a") throw Error("unavailable");
        return modelHooks.infer(model, ...args);
      },
    },
  ),
  "Completed",
);
assert.equal(dispatchCount, 2);
await assert.rejects(
  runProcess(modelPlan, {}, { ...modelHooks, models: [] }),
  /distinct chat models/,
);
await assert.rejects(
  runProcess(
    modelPlan,
    {},
    { ...modelHooks, models: [{ id: "a" }, { id: "a" }] },
  ),
  /distinct chat models/,
);
await assert.rejects(
  runProcess(
    modelPlan,
    {},
    {
      ...modelHooks,
      infer: () => {
        throw Error("offline");
      },
    },
  ),
  /No model returned/,
);
let sent = 0;
assert.equal(
  await runProcess(
    modelPlan,
    {},
    {
      ...modelHooks,
      choose: () => -1,
      infer: () => {
        sent++;
      },
    },
  ),
  "Stopped",
);
assert.equal(sent, 0);
assert.equal(
  await runProcess(
    modelPlan,
    {},
    {
      ...modelHooks,
      infer: (model) => {
        sent++;
        return { modelId: model.id, content: "reply" };
      },
      stopped: () => sent > 0,
    },
  ),
  "Stopped",
);
assert.equal(sent, 1);
assert.throws(
  () =>
    prepareRun(
      graph(
        start,
        {
          ...comparison,
          get: (k) => (k === "aide:agentRef" ? "claims-agent" : "Classify"),
        },
        end,
        flow(start, comparison),
        flow(comparison, end),
      ),
      agents,
    ),
  /Choose a project agent/,
);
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
  const diagram = "processes/review.bpmn";
  const xml = readFileSync(join(root, diagram), "utf8");
  const checkpoint = {
    nodeId: "Review",
    phase: "ready",
    models: [],
    state: { count: 1 },
  };
  async function exchange(
    action,
    fields = {},
    expected = 200,
    token = hash.slice(7),
  ) {
    const response = await fetch(origin + "/api/process/checkpoint", {
      method: "POST",
      headers: { "X-Aide-Token": token, "Content-Type": "application/json" },
      body: JSON.stringify({ action, path: diagram, ...fields }),
    });
    if (expected !== null) assert.equal(response.status, expected);
    return { status: response.status, ...(await response.json()) };
  }
  await exchange("read", {}, 401, "");
  await exchange("read", { path: "../outside.bpmn" }, 409);
  const create = { revision: null, checkpoint, xml };
  await exchange("write", { ...create, xml: "stale" }, 409);
  const saved = await exchange("write", create);
  const revision = saved.checkpoint.revision;
  await exchange(
    "write",
    { ...create, revision, checkpoint: { ...checkpoint, sandbox: true } },
    409,
  );
  await exchange("write", create, 409);
  const entry = join(root, "agents/claims_agent.py");
  const code = readFileSync(entry, "utf8");
  writeFileSync(entry, code + "\n# changed\n");
  await exchange("write", { ...create, revision }, 409);
  writeFileSync(entry, code);
  const race = await Promise.all(
    [0, 1].map(() =>
      exchange(
        "write",
        {
          ...create,
          revision,
          checkpoint: { ...checkpoint, phase: "dispatching" },
        },
        null,
      ),
    ),
  );
  assert.deepEqual(race.map((x) => x.status).sort(), [200, 409]);
  const winner = race.find((x) => x.status === 200);
  const snapshot = await exchange("read");
  assert.equal(snapshot.owner, undefined);
  assert.equal(snapshot.checkpoint.phase, "dispatching");
  const update = { ...create, revision: winner.checkpoint.revision };
  await exchange("write", update, 409);
  const ready = await exchange("write", { ...update, owner: winner.owner });
  await exchange("clear", { revision }, 409);
  const resumePlan = prepareRun(
    graph(
      start,
      service,
      node("Review", "UserTask"),
      end,
      flow(start, service),
      flow(service, node("Review", "UserTask")),
      flow(node("Review", "UserTask"), end),
    ),
    agents,
  );
  const progress = [];
  const resumeResult = await runProcess(resumePlan, ready.checkpoint.state, {
    ...hooks,
    choose: () => 0,
    resumeId: ready.checkpoint.nodeId,
    checkpoint: (id, state, phase) => progress.push([id, state.count, phase]),
  });
  assert.equal(resumeResult, "Completed");
  assert.deepEqual(progress, [
    ["Review", 1, "ready"],
    ["end", 1, "ready"],
  ]);
  await exchange("clear", { revision: ready.checkpoint.revision });
  assert.equal((await exchange("read")).checkpoint, null);
  const phases = [];
  await assert.rejects(
    runProcess(
      sequential,
      {},
      {
        ...hooks,
        checkpoint: (id, state, phase) => phases.push(phase),
        invoke: () => {
          throw Error("connection lost");
        },
      },
    ),
    /connection lost/,
  );
  assert.equal(phases.at(-1), "dispatching");
  const received = [];
  const provider = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    received.push(JSON.parse(body));
    res.end(
      JSON.stringify({
        choices: [{ message: { content: "urgent" } }],
        usage: { prompt_tokens: 8, completion_tokens: 2 },
      }),
    );
  });
  await new Promise((resolve) => provider.listen(0, "127.0.0.1", resolve));
  try {
    const endpoint = "http://127.0.0.1:" + provider.address().port + "/v1";
    const file = join(root, "aide.yaml");
    const manifest = readFileSync(file, "utf8");
    writeFileSync(
      file,
      manifest.replace(
        /models:\r?\n/,
        "models:\n  - id: probe\n    provider: local\n    model: probe-model\n    endpoint: " +
          endpoint +
          "\n    maxTokens: 31\n",
      ),
    );
    const request = (changes = {}, token = hash.slice(7)) =>
      fetch(origin + "/api/process/model", {
        method: "POST",
        headers: { "X-Aide-Token": token, "Content-Type": "application/json" },
        body: JSON.stringify({
          modelId: "probe",
          provider: "local",
          model: "probe-model",
          endpoint,
          prompt: "Classify",
          state: { priority: "urgent" },
          ...changes,
        }),
      });
    assert.equal((await request({}, "")).status, 401);
    assert.equal((await request({ modelId: "other" })).status, 409);
    assert.equal(
      (await request({ endpoint: "http://localhost:1234" })).status,
      409,
    );
    assert.equal((await request({ prompt: " " })).status, 400);
    assert.equal(
      (await request({ state: { large: "x".repeat(128001) } })).status,
      413,
    );
    assert.equal(received.length, 0);
    const result = await (await request()).json();
    assert.equal(result.content, "urgent");
    assert.equal(result.inputTokens, 8);
    assert.equal(result.outputTokens, 2);
    assert.equal(received.length, 1);
    assert.equal(received[0].max_tokens, 31);
    assert.equal(received[0].tools, undefined);
    assert.deepEqual(received[0].messages, [
      { role: "system", content: "Classify" },
      { role: "user", content: '{"priority":"urgent"}' },
    ]);
    writeFileSync(file, manifest);
  } finally {
    provider.close();
  }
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
  const streamRequest = (sandbox) =>
    fetch(origin + "/api/agent/run", {
      method: "POST",
      headers: {
        "X-Aide-Token": hash.slice(7),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ stream: true, sandbox, input: { amount: 1 } }),
    });
  assert.equal((await streamRequest("false")).status, 400);
  writeFileSync(
    entry,
    code.replace(
      "    claim_type =",
      '    print("triage ready")\n    claim_type =',
    ),
  );
  const streamResponse = await streamRequest(false);
  const frames = (await streamResponse.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(frames.at(-1).result.status, "completed");
  assert.match(
    frames
      .slice(0, -1)
      .map((frame) => frame.log)
      .join(""),
    /triage ready/,
  );
  writeFileSync(entry, code);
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
