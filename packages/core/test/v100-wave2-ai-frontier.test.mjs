import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  planSlmAutoRetrain,
  evaluateRetrainPromotionGate,
  probeBrowserAgentRuntime,
  validateBrowserActionPlan,
  recordBrowserStepToDvr,
  probeLocalVoiceRuntimes,
  dispatchVoiceTranscript,
  buildSlackApprovalPayload,
  buildDiscordApprovalPayload,
  buildTelegramApprovalPayload,
  signApprovalCallback,
  verifyApprovalCallback,
  loadDvrFrames,
} from "../dist/index.js";

test("v1.0.0 Wave 2: Auto-Retrain SLM Gate, Browser Agent SSRF Guard + DVR, Voice Bridge (#109) & HITL Slack/Discord/Telegram", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aide-v100-w2-"));
  try {
    // 1. Auto-Retrain SLM Plan & Regression Gate
    const distillDir = path.join(tmp, ".aide", "distill");
    fs.mkdirSync(distillDir, { recursive: true });
    const rows = Array.from({ length: 12 }, (_, i) => JSON.stringify({ instruction: `Task ${i}`, output: `Answer ${i}` }));
    fs.writeFileSync(path.join(distillDir, "sft-captured.jsonl"), rows.join("\n") + "\n", "utf8");

    const plan = planSlmAutoRetrain(tmp, { minExamples: 10 });
    assert.equal(plan.ready, true);
    assert.equal(plan.validExamples, 12);
    assert.ok(plan.steps.some((s) => s.includes("train_aide_slm.py")));

    assert.equal(evaluateRetrainPromotionGate({ baselinePassRate: 90, candidatePassRate: 94 }).decision, "promote");
    assert.equal(evaluateRetrainPromotionGate({ baselinePassRate: 90, candidatePassRate: 82 }).decision, "rollback");

    // 2. Browser Agent Runtime Probe, SSRF/Allowlist Guard & DVR Recording
    const br = probeBrowserAgentRuntime();
    assert.equal(typeof br.playwrightAvailable, "boolean");

    const okPlan = validateBrowserActionPlan([{ action: "navigate", url: "https://roanbrasil.dev/aide/" }], ["roanbrasil.dev"]);
    assert.equal(okPlan.valid, true);

    const ssrf = validateBrowserActionPlan([{ action: "navigate", url: "http://169.254.169.254/latest/meta-data/" }]);
    assert.equal(ssrf.valid, false);
    assert.ok(ssrf.errors.some((e) => e.includes("SSRF")));

    recordBrowserStepToDvr(tmp, "browser-dvr", { action: "navigate", url: "https://roanbrasil.dev/aide/" }, "HTTP 200 OK");
    assert.equal(loadDvrFrames(tmp, "browser-dvr").length, 1);

    // 3. Voice-to-Code Real Audio Bridge (#109)
    const vr = probeLocalVoiceRuntimes();
    assert.equal(vr.browserWebSpeechSupported, true);
    const spoken = dispatchVoiceTranscript("rodar evals");
    assert.equal(spoken.handled, true);
    assert.equal(spoken.intent.action, "run_evals");

    // 4. External HITL Approval Bridges (Slack, Discord, Telegram) + HMAC Verification
    const secret = "hitl-bridge-secret";
    const sig = signApprovalCallback("apr_99", "approve", secret);
    assert.equal(verifyApprovalCallback("apr_99", "approve", sig, secret), true);
    assert.equal(verifyApprovalCallback("apr_99", "reject", sig, secret), false);

    const slack = buildSlackApprovalPayload({ approvalId: "apr_99", title: "Deploy Prod", summary: "v1.0.0", callbackBaseUrl: "http://127.0.0.1:4310", signingSecret: secret });
    assert.ok(Array.isArray(slack.blocks));
    const discord = buildDiscordApprovalPayload({ approvalId: "apr_99", title: "Deploy Prod", summary: "v1.0.0", callbackBaseUrl: "http://127.0.0.1:4310", signingSecret: secret });
    assert.ok(Array.isArray(discord.embeds));
    const tg = buildTelegramApprovalPayload({ approvalId: "apr_99", title: "Deploy Prod", summary: "v1.0.0", callbackBaseUrl: "http://127.0.0.1:4310", signingSecret: secret, chatId: "12345" });
    assert.equal(tg.chat_id, "12345");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
