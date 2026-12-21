import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  collectLiveTelemetrySnapshot,
  saveEvalRubric,
  listEvalRubrics,
  scoreWithRubric,
  runAutoFixLoop,
  inspectLiveEvents,
  recordDvrFrame,
} from "../dist/index.js";

test("v0.9.0 Wave 3 (#263): Live Telemetry, Custom Eval Rubrics, Auto-Fix Loop & Live Event Inspector", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-v090-w3-"));
  try {
    // 1. Live Telemetry Snapshot from real files
    const missionsDir = path.join(tmp, ".aide", "runs", "missions");
    fs.mkdirSync(missionsDir, { recursive: true });
    fs.writeFileSync(path.join(missionsDir, "m1.json"), JSON.stringify({ status: "completed", durationMs: 420 }), "utf8");
    fs.writeFileSync(path.join(missionsDir, "m2.json"), JSON.stringify({ status: "completed", durationMs: 580 }), "utf8");
    recordDvrFrame(tmp, "w3-session", { kind: "checkpoint", actor: "qa", summary: "verified build" });

    const snap = collectLiveTelemetrySnapshot(tmp);
    assert.equal(snap.missionsTotal, 2);
    assert.equal(snap.missionsFailed, 0);
    assert.equal(snap.avgMissionLatencyMs, 500);
    assert.equal(snap.dvrSessions, 1);
    assert.equal(snap.sla.status, "healthy");

    // 2. Custom Eval Rubric Builder & Scorer
    const rubric = saveEvalRubric(tmp, {
      id: "fastapi-quality",
      name: "FastAPI Quality Gate",
      passScorePct: 80,
      criteria: [
        { id: "c1", label: "Mentions FastAPI", weight: 2, mustContain: "FastAPI" },
        { id: "c2", label: "No eval()", weight: 2, mustNotContain: "eval(" },
        { id: "c3", label: "Substantive", weight: 1, minLength: 20 },
      ],
    });
    assert.equal(listEvalRubrics(tmp).length, 1);
    const passScore = scoreWithRubric("FastAPI service with typed Pydantic models.", rubric);
    assert.equal(passScore.passed, true);
    assert.equal(passScore.scorePct, 100);
    const failScore = scoreWithRubric("eval(x)", rubric);
    assert.equal(failScore.passed, false);

    // 3. Real Automated Test-Fail -> Patch -> Re-Test Auto-Fix Loop
    const targetFile = path.join(tmp, "calc.mjs");
    fs.writeFileSync(targetFile, "export const add = (a, b) => a - b;\n", "utf8");
    const testFile = path.join(tmp, "calc.test.mjs");
    fs.writeFileSync(
      testFile,
      "import { add } from './calc.mjs'; if (add(2, 3) !== 5) { console.error('FAIL: expected 5'); process.exit(1); } console.log('PASS');\n",
      "utf8"
    );

    const loop = await runAutoFixLoop(tmp, {
      command: process.execPath,
      args: [testFile],
      maxIterations: 3,
      applyPatch: (failOut) => {
        assert.match(failOut, /FAIL: expected 5/);
        fs.writeFileSync(targetFile, "export const add = (a, b) => a + b;\n", "utf8");
        return "Fixed subtraction bug in calc.mjs";
      },
    });
    assert.equal(loop.fixed, true);
    assert.equal(loop.iterations.length, 2);
    assert.equal(loop.iterations[0].passed, false);
    assert.equal(loop.iterations[1].passed, true);

    // 4. Live Event Inspector
    const events = inspectLiveEvents(tmp, { query: "verified build" });
    assert.equal(events.length, 1);
    assert.match(events[0].source, /dvr\/w3-session\.jsonl/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("Telemetry counts terminal outcomes and only recorded durations", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aide-outcomes-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, ".aide", "runs", "missions");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "running.json"), '{"status":"running","durationMs":999}');
  fs.writeFileSync(path.join(dir, "broken.json"), "{");
  const empty = collectLiveTelemetrySnapshot(root);
  assert.equal(empty.sla.status, "no_data");
  assert.equal(empty.sla.observedAvailabilityPct, null);
  assert.equal(empty.avgMissionLatencyMs, null);
  fs.writeFileSync(path.join(dir, "ok.json"), '{"status":"completed","durationMs":120}');
  fs.writeFileSync(path.join(dir, "fail.json"), '{"status":"failed"}');
  const sample = collectLiveTelemetrySnapshot(root);
  assert.equal(sample.sla.observedAvailabilityPct, 50);
  assert.equal(sample.avgMissionLatencyMs, 120);
  assert.equal(sample.missionsTotal, 2);
});
