import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface SecretStatus {
  name: string;
  env: string;
  isSet: boolean;
  source: "process.env" | "vault" | "missing";
}

interface EncryptedVault {
  version: 1;
  iv: string;
  tag: string;
  data: string;
}

const DEFAULT_VAULT_PATH = path.join(os.homedir(), ".config", "aide", "secrets.enc.json");

function deriveMachineKey(): Buffer {
  const material = `${os.hostname()}|${os.userInfo().username}|aide-secret-vault-v1`;
  return crypto.createHash("sha256").update(material).digest();
}

function readVaultMap(vaultPath: string): Record<string, Record<string, string>> {
  if (!fs.existsSync(vaultPath)) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(vaultPath, "utf8")) as EncryptedVault;
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      deriveMachineKey(),
      Buffer.from(raw.iv, "hex")
    );
    decipher.setAuthTag(Buffer.from(raw.tag, "hex"));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(raw.data, "hex")),
      decipher.final(),
    ]).toString("utf8");
    return JSON.parse(decrypted) as Record<string, Record<string, string>>;
  } catch {
    return {};
  }
}

function writeVaultMap(vaultPath: string, map: Record<string, Record<string, string>>): void {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", deriveMachineKey(), iv);
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(map), "utf8"),
    cipher.final(),
  ]);
  const tag = cipher.getAuthTag();
  const payload: EncryptedVault = {
    version: 1,
    iv: iv.toString("hex"),
    tag: tag.toString("hex"),
    data: encrypted.toString("hex"),
  };
  fs.mkdirSync(path.dirname(vaultPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(vaultPath, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
}

/**
 * Local encrypted secret store (#76).
 * Secrets live outside any project directory (in ~/.config/aide/secrets.enc.json with 0600 permissions)
 * and are never written to git files, runs, logs, or deploy bundles.
 */
export class SecretStore {
  constructor(private readonly vaultPath: string = DEFAULT_VAULT_PATH) {}

  setSecret(name: string, value: string, env = "default"): void {
    const cleanName = name.trim();
    if (!cleanName) throw new Error("Secret name is required");
    const map = readVaultMap(this.vaultPath);
    map[env] ??= {};
    map[env][cleanName] = value;
    writeVaultMap(this.vaultPath, map);
  }

  deleteSecret(name: string, env = "default"): boolean {
    const map = readVaultMap(this.vaultPath);
    if (!map[env] || !(name in map[env])) return false;
    delete map[env][name];
    writeVaultMap(this.vaultPath, map);
    return true;
  }

  resolveSecret(name: string, env = "default"): string | undefined {
    if (process.env[name]) return process.env[name];
    const map = readVaultMap(this.vaultPath);
    return map[env]?.[name] ?? map.default?.[name];
  }

  /** Returns secret metadata only — never exposes secret values. */
  listStatuses(requiredNames: string[] = [], env = "default"): SecretStatus[] {
    const map = readVaultMap(this.vaultPath);
    const vaultNames = new Set([
      ...Object.keys(map.default ?? {}),
      ...Object.keys(map[env] ?? {}),
    ]);
    const allNames = Array.from(new Set([...requiredNames, ...vaultNames])).sort();

    return allNames.map((name) => {
      if (process.env[name]) return { name, env, isSet: true, source: "process.env" };
      if (vaultNames.has(name)) return { name, env, isSet: true, source: "vault" };
      return { name, env, isSet: false, source: "missing" };
    });
  }

  /** Collects all stored secret values for log/trace redaction. */
  getAllSecretValues(env = "default"): string[] {
    const map = readVaultMap(this.vaultPath);
    const values = new Set<string>();
    for (const bucket of [map.default, map[env]]) {
      if (!bucket) continue;
      for (const val of Object.values(bucket)) {
        if (val && val.length >= 6) values.add(val);
      }
    }
    return Array.from(values);
  }
}

export const defaultSecretStore = new SecretStore();

/** Redacts any known secret values from logs, traces, or serialized run artifacts (#76). */
export function redactSecrets(text: string, secretValues: string[]): string {
  let out = text;
  for (const val of secretValues) {
    if (!val || val.length < 4) continue;
    out = out.split(val).join("[REDACTED:SECRET]");
  }
  return out;
}
