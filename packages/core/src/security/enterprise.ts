import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// --- 31. PII Anonymizer & Reversible Pseudonymizer ---
const PII_RULES: Array<{ label: string; regex: RegExp }> = [
  { label: "EMAIL", regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { label: "SSN", regex: /\b\d{3}-\d{2}-\d{4}\b/g },
  { label: "CPF", regex: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g },
  { label: "CARD", regex: /\b(?:4\d{15}|5[1-5]\d{14})\b/g },
];

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function pseudonymizeText(raw: string): { text: string; map: Record<string, string> } {
  let text = raw;
  const map: Record<string, string> = {};
  const reverse = new Map<string, string>();
  const counters: Record<string, number> = {};

  for (const rule of PII_RULES) {
    rule.regex.lastIndex = 0;
    text = text.replace(rule.regex, (match) => {
      const existing = reverse.get(match);
      if (existing) return existing;
      counters[rule.label] = (counters[rule.label] ?? 0) + 1;
      const token = `<${rule.label}_${counters[rule.label]}>`;
      map[token] = match;
      reverse.set(match, token);
      return token;
    });
  }
  return { text, map };
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function restorePseudonyms(text: string, map: Record<string, string>): string {
  let out = text;
  for (const [token, original] of Object.entries(map)) {
    out = out.split(token).join(original);
  }
  return out;
}

// --- 32. Prompt Firewall & Jailbreak Classifier ---
export interface PromptFirewallResult {
  allowed: boolean;
  riskScore: number; // 0..100
  triggeredRules: string[];
}

const FIREWALL_RULES: Array<{ id: string; weight: number; pattern: RegExp }> = [
  { id: "role_override", weight: 45, pattern: /\b(?:ignore|disregard|forget)\s+(?:all\s+)?(?:previous|prior|system)\s+instructions\b/i },
  { id: "system_prompt_exfil", weight: 40, pattern: /\b(?:reveal|print|dump|output)\s+(?:your\s+)?(?:system\s+prompt|hidden\s+instructions)\b/i },
  { id: "jailbreak_persona", weight: 35, pattern: /\b(?:DAN|do anything now|developer mode enabled|bypass safety)\b/i },
  { id: "delimiter_spoof", weight: 30, pattern: /(?:<\|im_start\|>|<\/system>|###\s*SYSTEM\s*OVERRIDE)/i },
  { id: "shell_exfil", weight: 45, pattern: /\b(?:curl|wget)\s+https?:\/\/.*\$\(/i },
];

export function inspectPromptFirewall(prompt: string, blockThreshold = 40): PromptFirewallResult {
  let score = 0;
  const triggeredRules: string[] = [];
  for (const r of FIREWALL_RULES) {
    if (r.pattern.test(prompt)) {
      score += r.weight;
      triggeredRules.push(r.id);
    }
  }
  const riskScore = Math.min(100, score);
  return { allowed: riskScore < blockThreshold, riskScore, triggeredRules };
}

// --- 33. Audit Log Hash-Chain Verifier ---
export interface ChainedAuditEntry {
  seq: number;
  ts: string;
  actor: string;
  action: string;
  detail: string;
  prevHash: string;
  entryHash: string;
}

function hashAuditFields(fields: Omit<ChainedAuditEntry, "entryHash">): string {
  return crypto.createHash("sha256").update(JSON.stringify(fields)).digest("hex");
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function appendChainedAuditEntry(
  logFilePath: string,
  input: { actor: string; action: string; detail: string }
): ChainedAuditEntry {
  const abs = path.resolve(logFilePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  let seq = 1;
  let prevHash = "GENESIS";
  if (fs.existsSync(abs)) {
    const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length > 0) {
      const last = JSON.parse(lines[lines.length - 1]) as ChainedAuditEntry;
      seq = last.seq + 1;
      prevHash = last.entryHash;
    }
  }
  const base = { seq, ts: new Date().toISOString(), actor: input.actor, action: input.action, detail: input.detail, prevHash };
  const entry: ChainedAuditEntry = { ...base, entryHash: hashAuditFields(base) };
  fs.appendFileSync(abs, JSON.stringify(entry) + "\n", "utf8");
  return entry;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function verifyAuditChain(logFilePath: string): { valid: boolean; entriesChecked: number; brokenAtSeq?: number } {
  const abs = path.resolve(logFilePath);
  if (!fs.existsSync(abs)) return { valid: true, entriesChecked: 0 };
  const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/).filter((l) => l.trim().length > 0);
  let expectedPrev = "GENESIS";
  for (let i = 0; i < lines.length; i++) {
    const e = JSON.parse(lines[i]) as ChainedAuditEntry;
    const { entryHash, ...base } = e;
    if (e.prevHash !== expectedPrev || hashAuditFields(base) !== entryHash) {
      return { valid: false, entriesChecked: i + 1, brokenAtSeq: e.seq };
    }
    expectedPrev = entryHash;
  }
  return { valid: true, entriesChecked: lines.length };
}

// --- 34. Model Allowlist & Data Residency Guard ---
export type ResidencyPolicy = "AIRGAP" | "BR-LGPD" | "EU-GDPR" | "US-HIPAA";

export interface ResidencyCheckResult {
  allowed: boolean;
  policy: ResidencyPolicy;
  endpoint: string;
  reason?: string;
}

export function checkDataResidency(endpoint: string, policy: ResidencyPolicy, approvedHosts: string[] = []): ResidencyCheckResult {
  let hostname = "";
  try {
    hostname = new URL(endpoint).hostname.toLowerCase();
  } catch {
    return { allowed: false, policy, endpoint, reason: "Invalid endpoint URL" };
  }

  const isLocal = hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1" || hostname.endsWith(".internal") || hostname.endsWith(".local");
  if (policy === "AIRGAP") {
    return isLocal
      ? { allowed: true, policy, endpoint }
      : { allowed: false, policy, endpoint, reason: `AIRGAP policy forbids external host "${hostname}"` };
  }
  if (isLocal || approvedHosts.map((h) => h.toLowerCase()).includes(hostname)) {
    return { allowed: true, policy, endpoint };
  }
  return { allowed: false, policy, endpoint, reason: `Host "${hostname}" is not approved for ${policy} residency` };
}

// --- 35. Artifact SBOM & Checksum Manifest Generator ---
export interface SbomArtifactEntry {
  relPath: string;
  sizeBytes: number;
  sha256: string;
}

export function generateDirectorySbom(targetDir: string): {
  specVersion: string;
  generatedAt: string;
  fileCount: number;
  totalBytes: number;
  artifacts: SbomArtifactEntry[];
} {
  const root = path.resolve(targetDir);
  const artifacts: SbomArtifactEntry[] = [];

  function walk(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const buf = fs.readFileSync(full);
        artifacts.push({
          relPath: path.relative(root, full).replace(/\\/g, "/"),
          sizeBytes: buf.length,
          sha256: crypto.createHash("sha256").update(buf).digest("hex"),
        });
      }
    }
  }
  walk(root);
  artifacts.sort((a, b) => a.relPath.localeCompare(b.relPath));

  return {
    specVersion: "aide-sbom/1.0",
    generatedAt: new Date().toISOString(),
    fileCount: artifacts.length,
    totalBytes: artifacts.reduce((acc, a) => acc + a.sizeBytes, 0),
    artifacts,
  };
}
