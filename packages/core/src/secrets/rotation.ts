import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";

export interface SecretRotationRecord {
  key: string;
  owner: string;
  lastRotatedAt: string;
  maxAgeDays: number;
}

export interface SecretRotationAuditItem extends SecretRotationRecord {
  ageDays: number;
  expired: boolean;
  daysRemaining: number;
}

export interface SecretRotationAuditReport {
  checkedAt: string;
  totalTracked: number;
  expiredCount: number;
  items: SecretRotationAuditItem[];
}

function getAuditFile(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "secret-audit.yaml");
}

function loadRecords(rootDir: string): SecretRotationRecord[] {
  const file = getAuditFile(rootDir);
  if (!fs.existsSync(file)) return [];
  const parsed = YAML.parse(fs.readFileSync(file, "utf8")) as { secrets?: SecretRotationRecord[] } | null;
  return Array.isArray(parsed?.secrets) ? parsed.secrets : [];
}

/**
 * Records rotation metadata (NEVER secret values!) in `.aide/secret-audit.yaml`.
 */
export function recordSecretRotation(
  rootDir: string,
  input: { key: string; owner: string; maxAgeDays?: number; lastRotatedAt?: string }
): SecretRotationRecord {
  const rec: SecretRotationRecord = {
    key: input.key,
    owner: input.owner,
    maxAgeDays: Math.max(1, input.maxAgeDays ?? 90),
    lastRotatedAt: input.lastRotatedAt ?? new Date().toISOString(),
  };
  const existing = loadRecords(rootDir).filter((r) => r.key !== rec.key);
  existing.push(rec);
  const file = getAuditFile(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify({ secrets: existing }), "utf8");
  return rec;
}

export function auditSecretRotations(rootDir: string, now: Date = new Date()): SecretRotationAuditReport {
  const records = loadRecords(rootDir);
  const items: SecretRotationAuditItem[] = records.map((r) => {
    const ageMs = Math.max(0, now.getTime() - Date.parse(r.lastRotatedAt));
    const ageDays = Math.floor(ageMs / 86_400_000);
    const daysRemaining = r.maxAgeDays - ageDays;
    return { ...r, ageDays, expired: daysRemaining < 0, daysRemaining };
  });
  return {
    checkedAt: now.toISOString(),
    totalTracked: items.length,
    expiredCount: items.filter((i) => i.expired).length,
    items,
  };
}
