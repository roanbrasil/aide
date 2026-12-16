import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import {
  loadAideProject,
  inspectLocalHardware,
  probeLocalRuntimes,
  listOllamaModels,
  recommendLocalModels,
  benchmarkOllamaModel,
  saveMultiTurnSuite,
  listMultiTurnSuites,
  runMultiTurnEval,
  parseCronExpression,
  getNextCronRun,
  saveSchedule,
  listSchedules,
  removeSchedule,
  runScheduleNow,
} from "../dist/index.js";

function cloneSampleProject() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-lm-mt-sched-"));
  const src = path.resolve(process.cwd(), "../../examples/insurance-claims-agent");
  fs.cpSync(src, tmp, { recursive: true });
  return tmp;
}

test("Local Model Manager inspects hardware, probes runtimes, lists models & benchmarks over HTTP", async () => {
  const hw = inspectLocalHardware();
  assert.ok(hw.cpus >= 1);
  assert.ok(hw.totalRamGb > 0);

  const recs = recommendLocalModels(hw);
  assert.ok(recs.length >= 4);

  // Spin up a lightweight local Ollama-compatible HTTP server so CI passes even without Ollama running
  const srv = http.createServer((req, res) => {
    if (req.url === "/api/tags") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          models: [
            {
              name: "qwen2.5-coder:7b",
              size: 4700000000,
              details: { family: "qwen2", parameter_size: "7B", quantization_level: "Q4_K_M" },
            },
          ],
        })
      );
      return;
    }
    if (req.url === "/api/generate") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ response: "local benchmark ok.", eval_count: 10, eval_duration: 200_000_000 }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const runtimes = await probeLocalRuntimes(baseUrl);
    const ollama = runtimes.find((r) => r.id === "ollama");
    assert.equal(ollama?.running, true);

    const models = await listOllamaModels(baseUrl);
    assert.equal(models.length, 1);
    assert.equal(models[0].name, "qwen2.5-coder:7b");
    assert.equal(models[0].quantization, "Q4_K_M");

    const bench = await benchmarkOllamaModel("qwen2.5-coder:7b", baseUrl);
    assert.equal(bench.ok, true);
    assert.equal(bench.evalTokens, 10);
    assert.equal(bench.tokensPerSec, 50);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
});

test("Multi-turn Conversational Evals executes chained turns with history and turn-level assertions", async () => {
  const dir = cloneSampleProject();
  try {
    const project = loadAideProject(dir);
    const agentId = project.manifest.agents[0].id;
    saveMultiTurnSuite(dir, {
      id: "claims-followup",
      title: "Two-turn claims conversation",
      agent: agentId,
      turns: [
        {
          user: "Hello, I want to check claim status for LEGACY-POL-1001",
          assertions: [
            { type: "no_pii_leak", value: "" },
            { type: "max_latency_ms", value: 10000 },
          ],
        },
        {
          user: "Thanks! Can you also confirm next steps?",
          assertions: [{ type: "no_pii_leak", value: "" }],
        },
      ],
    });

    const suites = listMultiTurnSuites(dir);
    assert.equal(suites.length, 1);

    const report = await runMultiTurnEval(project, suites[0]);
    assert.equal(report.totalTurns, 2);
    assert.equal(report.conversationPassed, true);
    assert.equal(report.passedTurns, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Scheduler parses cron expressions, computes next UTC run, persists .aide/schedules.yaml, and executes runs", async () => {
  const dir = cloneSampleProject();
  try {
    const parsed = parseCronExpression("*/15 9-17 * * 1-5");
    assert.equal(parsed.minutes.has(0), true);
    assert.equal(parsed.minutes.has(15), true);
    assert.equal(parsed.minutes.has(10), false);

    const from = new Date("2026-01-05T08:50:00Z"); // Monday
    const next = getNextCronRun("0 9 * * 1-5", from);
    assert.equal(next.toISOString(), "2026-01-05T09:00:00.000Z");

    const project = loadAideProject(dir);
    const agentId = project.manifest.agents[0].id;
    saveSchedule(dir, {
      id: "daily-triage",
      name: "Daily Triage Check",
      cron: "0 9 * * 1-5",
      kind: "agent",
      targetId: agentId,
      input: { message: "Daily scheduled check" },
      enabled: true,
    });
    assert.equal(listSchedules(dir).length, 1);

    const rec = await runScheduleNow(project, "daily-triage");
    assert.equal(rec.ok, true);
    assert.equal(rec.scheduleId, "daily-triage");

    assert.equal(removeSchedule(dir, "daily-triage"), true);
    assert.equal(listSchedules(dir).length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
