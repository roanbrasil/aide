import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** The vault file exists but cannot be decrypted or parsed. Nothing was written. */
export class SecretVaultUnreadableError extends Error {
  constructor(vaultPath: string, cause: unknown) {
    super(
      `Secret vault ${vaultPath} exists but cannot be read, so it was left unchanged. ` +
        "Its key depends on the host name and user name. If the host was renamed, set AIDE_VAULT_HOST to the old name " +
        "and save any secret once to re-encrypt the vault. Otherwise restore a backup, or move the file away to start a new vault.",
      { cause }
    );
    this.name = "SecretVaultUnreadableError";
  }
}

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

/**
 * Derived from public machine facts. It stops casual reading and accidental commits of the vault file,
 * but not another program that runs as the same user.
 */
function deriveMachineKey(host: string = os.hostname()): Buffer {
  const material = `${host}|${os.userInfo().username}|aide-secret-vault-v1`;
  return crypto.createHash("sha256").update(material).digest();
}

type VaultMap = Record<string, Record<string, string>>;

function decryptVault(raw: EncryptedVault, key: Buffer): VaultMap {
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(raw.iv, "hex"), { authTagLength: 16 });
  decipher.setAuthTag(Buffer.from(raw.tag, "hex"));
  const text = Buffer.concat([decipher.update(Buffer.from(raw.data, "hex")), decipher.final()]).toString("utf8");
  return JSON.parse(text) as VaultMap;
}

/** Throws SecretVaultUnreadableError instead of reporting an existing vault as empty. */
function readVaultMap(vaultPath: string): VaultMap {
  let text: string;
  try {
    text = fs.readFileSync(vaultPath, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new SecretVaultUnreadableError(vaultPath, err);
  }
  try {
    const raw = JSON.parse(text) as EncryptedVault;
    try {
      return decryptVault(raw, deriveMachineKey());
    } catch (err) {
      const previousHost = process.env.AIDE_VAULT_HOST;
      if (!previousHost) throw err;
      return decryptVault(raw, deriveMachineKey(previousHost));
    }
  } catch (err) {
    throw new SecretVaultUnreadableError(vaultPath, err);
  }
}

const warnedVaults = new Set<string>();

/** For read-only callers such as log redaction: warns once and continues without vault values. */
function readVaultMapOrWarn(vaultPath: string): VaultMap {
  try {
    return readVaultMap(vaultPath);
  } catch (err) {
    if (!warnedVaults.has(vaultPath)) {
      warnedVaults.add(vaultPath);
      console.error(`Warning: ${(err as Error).message}`);
    }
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
  // Write beside the vault and rename, so a crash cannot leave a half-written file.
  const tmpPath = `${vaultPath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, vaultPath);
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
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
    const map = readVaultMapOrWarn(this.vaultPath);
    return map[env]?.[name] ?? map.default?.[name];
  }

  /** Returns secret metadata only — never exposes secret values. */
  listStatuses(requiredNames: string[] = [], env = "default"): SecretStatus[] {
    const map = readVaultMapOrWarn(this.vaultPath);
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
    const map = readVaultMapOrWarn(this.vaultPath);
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
