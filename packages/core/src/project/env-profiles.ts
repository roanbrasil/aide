import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";

export type EnvProfileName = "dev" | "staging" | "prod" | string;

export interface EnvironmentProfile {
  name: EnvProfileName;
  networkMode: "airgap" | "closed" | "allowlist" | "open";
  modelEndpoint?: string;
  defaultModel?: string;
  maxDailyBudgetUsd?: number;
  variables: Record<string, string>;
}

const SECRET_KEY_PATTERN = /(?:secret|token|password|api_key|private_key)/i;

function getEnvFile(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "environments.yaml");
}

export function listEnvironmentProfiles(rootDir: string): EnvironmentProfile[] {
  const file = getEnvFile(rootDir);
  if (!fs.existsSync(file)) return [];
  const parsed = YAML.parse(fs.readFileSync(file, "utf8")) as { environments?: EnvironmentProfile[] } | null;
  return Array.isArray(parsed?.environments) ? parsed.environments : [];
}

/**
 * Saves an environment profile (`dev`, `staging`, `prod`) in `.aide/environments.yaml`,
 * refusing plaintext secret values (must reference `secret://...` instead).
 */
export function saveEnvironmentProfile(rootDir: string, profile: EnvironmentProfile): EnvironmentProfile {
  for (const [k, v] of Object.entries(profile.variables ?? {})) {
    if (SECRET_KEY_PATTERN.test(k) && v && !v.startsWith("secret://")) {
      throw new Error(`Plaintext secret "${k}" is forbidden in .aide/environments.yaml — use "secret://<key>" instead.`);
    }
  }
  const existing = listEnvironmentProfiles(rootDir).filter((e) => e.name !== profile.name);
  existing.push(profile);
  const file = getEnvFile(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, YAML.stringify({ environments: existing }), "utf8");
  return profile;
}

export function resolveEnvironmentProfile(rootDir: string, name: EnvProfileName): EnvironmentProfile {
  const found = listEnvironmentProfiles(rootDir).find((e) => e.name === name);
  if (!found) throw new Error(`Environment profile "${name}" not found in .aide/environments.yaml`);
  return found;
}
