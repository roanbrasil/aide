import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export interface MockModelRule {
  id: string;
  match: string; // case-insensitive substring or regex pattern
  response: string;
  toolCalls?: Array<{ name: string; args: Record<string, unknown> }>;
  simulateErrorStatus?: number;
}

export interface MockModelResponse {
  content: string;
  matchedRuleId: string | null;
  toolCalls: Array<{ name: string; args: Record<string, unknown> }>;
  simulatedErrorStatus?: number;
  /** Explicit safety stamps — AIDE release gates MUST block production deploys backed by mock runs. */
  isMock: true;
  productionBlocked: true;
  warning: string;
}

export interface MockCassetteEntry {
  promptHash: string;
  promptPreview: string;
  response: string;
  recordedAt: string;
}

/**
 * Deterministic CI/test-only mock & cassette engine.
 * Every response is stamped `isMock: true` and `productionBlocked: true` so it can never bypass release gates.
 */
export function evaluateTestMockPrompt(
  prompt: string,
  rules: MockModelRule[],
  opts: { defaultResponse?: string } = {}
): MockModelResponse {
  const lower = prompt.toLowerCase();
  for (const r of rules) {
    let matched = lower.includes(r.match.toLowerCase());
    if (!matched) {
      try {
        matched = new RegExp(r.match, "i").test(prompt);
      } catch {
        matched = false;
      }
    }
    if (matched) {
      return {
        content: r.response,
        matchedRuleId: r.id,
        toolCalls: r.toolCalls ?? [],
        ...(r.simulateErrorStatus ? { simulatedErrorStatus: r.simulateErrorStatus } : {}),
        isMock: true,
        productionBlocked: true,
        warning: "MOCK RESPONSE (CI/testing only — blocked from production release gates).",
      };
    }
  }
  return {
    content: opts.defaultResponse ?? `[MOCK] Deterministic test reply for: ${prompt.slice(0, 80)}`,
    matchedRuleId: null,
    toolCalls: [],
    isMock: true,
    productionBlocked: true,
    warning: "MOCK RESPONSE (CI/testing only — blocked from production release gates).",
  };
}

function hashPrompt(prompt: string): string {
  return crypto.createHash("sha256").update(prompt.trim()).digest("hex").slice(0, 16);
}

export function saveMockCassetteEntry(
  rootDir: string,
  cassetteName: string,
  prompt: string,
  response: string
): { filePath: string; entry: MockCassetteEntry } {
  const safe = cassetteName.replace(/[^a-zA-Z0-9._-]/g, "-");
  const filePath = path.join(path.resolve(rootDir), ".aide", "cassettes", `${safe}.json`);
  const existing: MockCassetteEntry[] = fs.existsSync(filePath)
    ? (JSON.parse(fs.readFileSync(filePath, "utf8")) as MockCassetteEntry[])
    : [];
  const promptHash = hashPrompt(prompt);
  const entry: MockCassetteEntry = {
    promptHash,
    promptPreview: prompt.slice(0, 100),
    response,
    recordedAt: new Date().toISOString(),
  };
  const next = existing.filter((e) => e.promptHash !== promptHash);
  next.push(entry);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(next, null, 2), "utf8");
  return { filePath, entry };
}

export function replayMockCassette(
  rootDir: string,
  cassetteName: string,
  prompt: string
): MockModelResponse | null {
  const safe = cassetteName.replace(/[^a-zA-Z0-9._-]/g, "-");
  const filePath = path.join(path.resolve(rootDir), ".aide", "cassettes", `${safe}.json`);
  if (!fs.existsSync(filePath)) return null;
  const entries = JSON.parse(fs.readFileSync(filePath, "utf8")) as MockCassetteEntry[];
  const hit = entries.find((e) => e.promptHash === hashPrompt(prompt));
  if (!hit) return null;
  return {
    content: hit.response,
    matchedRuleId: `cassette:${safe}:${hit.promptHash}`,
    toolCalls: [],
    isMock: true,
    productionBlocked: true,
    warning: "REPLAYED CASSETTE (CI/testing only — blocked from production release gates).",
  };
}
