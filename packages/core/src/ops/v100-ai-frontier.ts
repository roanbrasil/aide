import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { recordDvrFrame } from "../collab/session-dvr.js";
import { parseVoiceCommand, type VoiceCommandIntent } from "../devex/mobile-voice-git.js";

// ---------------------------------------------------------------------------
// 1. Closed-Loop Auto-Retrain Pipeline for aide-slm (LoRA -> GGUF -> Gate)
// ---------------------------------------------------------------------------

export interface SlmRetrainPlan {
  ready: boolean;
  datasetPath: string;
  validExamples: number;
  minRequiredExamples: number;
  baseModel: string;
  targetOllamaTag: string;
  steps: string[];
  reason?: string;
}

export function planSlmAutoRetrain(
  rootDir: string,
  opts: { minExamples?: number; baseModel?: string; targetOllamaTag?: string } = {}
): SlmRetrainPlan {
  const datasetPath = path.join(path.resolve(rootDir), ".aide", "distill", "sft-captured.jsonl");
  const minRequired = opts.minExamples ?? 10;
  const baseModel = opts.baseModel ?? "Qwen/Qwen2.5-Coder-0.5B-Instruct";
  const targetOllamaTag = opts.targetOllamaTag ?? "aide-slm:latest";

  let validExamples = 0;
  if (fs.existsSync(datasetPath)) {
    for (const line of fs.readFileSync(datasetPath, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line) as { instruction?: string; output?: string };
        if (obj.instruction && obj.output) validExamples++;
      } catch {
        // skip malformed lines
      }
    }
  }

  const ready = validExamples >= minRequired;
  return {
    ready,
    datasetPath,
    validExamples,
    minRequiredExamples: minRequired,
    baseModel,
    targetOllamaTag,
    steps: [
      `python3 scripts/train_aide_slm.py --dataset "${datasetPath}" --base-model "${baseModel}"`,
      "python3 scripts/merge_and_export.py --outtype q8_0",
      `ollama create ${targetOllamaTag} -f Modelfile`,
      "aide eval --project . --gate-promotion",
    ],
    reason: ready ? undefined : `Need at least ${minRequired} distilled SFT examples (found ${validExamples}).`,
  };
}

export interface RetrainPromotionDecision {
  decision: "promote" | "rollback";
  baselinePassRate: number;
  candidatePassRate: number;
  deltaPct: number;
  reason: string;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function evaluateRetrainPromotionGate(input: {
  baselinePassRate: number;
  candidatePassRate: number;
  maxAllowedDropPct?: number;
}): RetrainPromotionDecision {
  const maxDrop = input.maxAllowedDropPct ?? 0;
  const deltaPct = Number((input.candidatePassRate - input.baselinePassRate).toFixed(2));
  const promote = deltaPct >= -maxDrop;
  return {
    decision: promote ? "promote" : "rollback",
    baselinePassRate: input.baselinePassRate,
    candidatePassRate: input.candidatePassRate,
    deltaPct,
    reason: promote
      ? `Candidate pass rate (${input.candidatePassRate}%) meets or exceeds baseline (${input.baselinePassRate}%).`
      : `Regression detected (${deltaPct}% drop); automatic rollback to baseline model.`,
  };
}

// ---------------------------------------------------------------------------
// 2. Playwright / Browser Computer-Use Agent with URL Guard & Session DVR
// ---------------------------------------------------------------------------

export interface BrowserActionStep {
  action: "navigate" | "extract_text" | "click" | "fill" | "screenshot";
  url?: string;
  selector?: string;
  value?: string;
}

export interface BrowserRuntimeStatus {
  playwrightAvailable: boolean;
  chromiumBinary: string | null;
}

function findBinary(candidates: string[]): string | null {
  const probe = process.platform === "win32" ? "where" : "which";
  for (const bin of candidates) {
    const res = spawnSync(probe, [bin], { encoding: "utf8", timeout: 3000 });
    if (res.status === 0 && res.stdout.trim()) return res.stdout.trim().split("\n")[0].trim();
  }
  return null;
}

export function probeBrowserAgentRuntime(): BrowserRuntimeStatus {
  const pw = spawnSync("python3", ["-c", "import playwright"], { encoding: "utf8", timeout: 3000 });
  const chromiumBinary = findBinary(["chromium", "chromium-browser", "google-chrome"]);
  return {
    playwrightAvailable: pw.status === 0,
    chromiumBinary,
  };
}

const BLOCKED_HOSTS_RE = /^(169\.254\.169\.254|metadata\.google\.internal|0\.0\.0\.0)$/i;

export function validateBrowserActionPlan(
  steps: BrowserActionStep[],
  allowedDomains?: string[]
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.action === "navigate") {
      if (!s.url) {
        errors.push(`step[${i}] navigate requires a url`);
        continue;
      }
      try {
        const u = new URL(s.url);
        if (u.protocol !== "https:" && u.protocol !== "http:") {
          errors.push(`step[${i}] disallowed protocol "${u.protocol}"`);
        }
        if (BLOCKED_HOSTS_RE.test(u.hostname)) {
          errors.push(`step[${i}] blocked metadata/SSRF host "${u.hostname}"`);
        }
        if (allowedDomains?.length && !allowedDomains.some((d) => u.hostname === d || u.hostname.endsWith(`.${d}`))) {
          errors.push(`step[${i}] host "${u.hostname}" not in allowlist`);
        }
      } catch {
        errors.push(`step[${i}] invalid URL "${s.url}"`);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function recordBrowserStepToDvr(
  rootDir: string,
  sessionId: string,
  step: BrowserActionStep,
  resultSummary: string
) {
  return recordDvrFrame(rootDir, sessionId, {
    kind: "agent_step",
    actor: "browser-agent",
    summary: `[${step.action}] ${step.url ?? step.selector ?? ""} — ${resultSummary}`.trim(),
    meta: { step },
  });
}

// ---------------------------------------------------------------------------
// 3. Voice-to-Code Real Audio Runtime Bridge (#109)
// ---------------------------------------------------------------------------

export interface VoiceRuntimeStatus {
  sttBinary: string | null;
  ttsBinary: string | null;
  browserWebSpeechSupported: true;
}

export function probeLocalVoiceRuntimes(): VoiceRuntimeStatus {
  return {
    sttBinary: findBinary(["whisper", "whisper-cli", "whisper.cpp"]),
    ttsBinary: findBinary(["piper", "espeak-ng", "espeak", "say"]),
    browserWebSpeechSupported: true,
  };
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function dispatchVoiceTranscript(transcript: string): {
  transcript: string;
  intent: VoiceCommandIntent;
  handled: boolean;
} {
  const intent = parseVoiceCommand(transcript);
  return {
    transcript: transcript.trim(),
    intent,
    handled: intent.action !== "unknown",
  };
}

// ---------------------------------------------------------------------------
// 4. External HITL Approval Bridges (Slack / Discord / Telegram + HMAC)
// ---------------------------------------------------------------------------

export interface ApprovalBridgeInput {
  approvalId: string;
  title: string;
  summary: string;
  callbackBaseUrl: string;
  signingSecret: string;
}

export function signApprovalCallback(
  approvalId: string,
  decision: "approve" | "reject",
  secret: string
): string {
  const payload = `${approvalId}:${decision}`;
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function verifyApprovalCallback(
  approvalId: string,
  decision: "approve" | "reject",
  signature: string,
  secret: string
): boolean {
  const expected = signApprovalCallback(approvalId, decision, secret);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function buildSlackApprovalPayload(input: ApprovalBridgeInput): Record<string, unknown> {
  const approveSig = signApprovalCallback(input.approvalId, "approve", input.signingSecret);
  const rejectSig = signApprovalCallback(input.approvalId, "reject", input.signingSecret);
  return {
    text: `AIDE HITL Approval Required: ${input.title}`,
    blocks: [
      { type: "header", text: { type: "plain_text", text: `AIDE Approval: ${input.title}` } },
      { type: "section", text: { type: "mrkdwn", text: input.summary } },
      {
        type: "actions",
        elements: [
          {
            type: "button",
            style: "primary",
            text: { type: "plain_text", text: "Approve" },
            url: `${input.callbackBaseUrl}/api/approvals/${input.approvalId}?decision=approve&sig=${approveSig}`,
          },
          {
            type: "button",
            style: "danger",
            text: { type: "plain_text", text: "Reject" },
            url: `${input.callbackBaseUrl}/api/approvals/${input.approvalId}?decision=reject&sig=${rejectSig}`,
          },
        ],
      },
    ],
  };
}

export function buildDiscordApprovalPayload(input: ApprovalBridgeInput): Record<string, unknown> {
  const approveSig = signApprovalCallback(input.approvalId, "approve", input.signingSecret);
  const rejectSig = signApprovalCallback(input.approvalId, "reject", input.signingSecret);
  return {
    embeds: [
      {
        title: `AIDE HITL Approval: ${input.title}`,
        description: input.summary,
        color: 0x4f8cff,
        fields: [
          { name: "Approve", value: `${input.callbackBaseUrl}/api/approvals/${input.approvalId}?decision=approve&sig=${approveSig}` },
          { name: "Reject", value: `${input.callbackBaseUrl}/api/approvals/${input.approvalId}?decision=reject&sig=${rejectSig}` },
        ],
      },
    ],
  };
}

export function buildTelegramApprovalPayload(input: ApprovalBridgeInput & { chatId: string }): Record<string, unknown> {
  const approveSig = signApprovalCallback(input.approvalId, "approve", input.signingSecret);
  const rejectSig = signApprovalCallback(input.approvalId, "reject", input.signingSecret);
  return {
    chat_id: input.chatId,
    text: `AIDE Approval Required: ${input.title}\n\n${input.summary}`,
    reply_markup: {
      inline_keyboard: [
        [
          { text: "✅ Approve", url: `${input.callbackBaseUrl}/api/approvals/${input.approvalId}?decision=approve&sig=${approveSig}` },
          { text: "❌ Reject", url: `${input.callbackBaseUrl}/api/approvals/${input.approvalId}?decision=reject&sig=${rejectSig}` },
        ],
      ],
    },
  };
}
