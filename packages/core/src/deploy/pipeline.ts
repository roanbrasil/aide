import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { LoadedAideProject } from "../types.js";
import { runValidation } from "../validate/hub.js";
import { packDeployBundle } from "./packager.js";

export type DeliveryEnv = "local" | "test" | "production";

export interface ReleaseArtifact {
  artifactId: string;
  version: string;
  sha256: string;
  targetId: string;
  bundleDir: string;
  createdAt: string;
  gatesPassed: boolean;
}

export interface EnvironmentDeployment {
  env: DeliveryEnv;
  current?: ReleaseArtifact;
  previous?: ReleaseArtifact;
  approver?: string;
  updatedAt?: string;
  status: "idle" | "healthy" | "rolled_back" | "blocked";
}

export interface DeliveryAuditEvent {
  ts: string;
  action: "deliver_test" | "promote_production" | "rollback" | "blocked";
  env: DeliveryEnv;
  actor: string;
  artifactId?: string;
  detail: string;
}

export interface DeliveryPipelineState {
  environments: Record<DeliveryEnv, EnvironmentDeployment>;
  history: DeliveryAuditEvent[];
}

function getStatePath(rootDir: string): string {
  return path.join(rootDir, ".aide", "runs", "delivery.json");
}

function defaultState(): DeliveryPipelineState {
  return {
    environments: {
      local: { env: "local", status: "healthy" },
      test: { env: "test", status: "idle" },
      production: { env: "production", status: "idle" },
    },
    history: [],
  };
}

export function getDeliveryPipelineStatus(rootDir: string): DeliveryPipelineState {
  const filePath = getStatePath(rootDir);
  if (!fs.existsSync(filePath)) return defaultState();
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as DeliveryPipelineState;
  } catch {
    return defaultState();
  }
}

function saveState(rootDir: string, state: DeliveryPipelineState): void {
  const filePath = getStatePath(rootDir);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(state, null, 2), "utf8");
}

/**
 * Computes a deterministic recursive SHA-256 digest of all files in a bundle directory,
 * including nested subdirectories such as `app/`.
 */
export function hashBundleDir(bundleDir: string): string {
  const h = crypto.createHash("sha256");
  if (!fs.existsSync(bundleDir) || !fs.statSync(bundleDir).isDirectory()) {
    return h.digest("hex");
  }
  const relFiles: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
      } else if (entry.isFile()) {
        relFiles.push(path.relative(bundleDir, abs).replace(/\\/g, "/"));
      }
    }
  };
  walk(bundleDir);
  relFiles.sort();
  for (const rel of relFiles) {
    h.update(rel);
    h.update("\0");
    h.update(fs.readFileSync(path.join(bundleDir, rel)));
    h.update("\0");
  }
  return h.digest("hex");
}

function verifyReleaseArtifact(
  rootDir: string,
  artifact: ReleaseArtifact
): { ok: true; absBundleDir: string } | { ok: false; reason: string } {
  if (!artifact.bundleDir || !artifact.bundleDir.trim()) {
    return { ok: false, reason: `Artifact "${artifact.artifactId}" has no recorded bundle directory.` };
  }
  if (!artifact.sha256 || !/^[0-9a-f]{64}$/i.test(artifact.sha256)) {
    return { ok: false, reason: `Artifact "${artifact.artifactId}" has an invalid recorded sha256 digest.` };
  }
  const absBundleDir = path.resolve(rootDir, artifact.bundleDir);
  if (!fs.existsSync(absBundleDir) || !fs.statSync(absBundleDir).isDirectory()) {
    return {
      ok: false,
      reason: `Artifact "${artifact.artifactId}" bundle directory is missing: ${artifact.bundleDir}`,
    };
  }
  const actualSha256 = hashBundleDir(absBundleDir);
  if (actualSha256 !== artifact.sha256) {
    return {
      ok: false,
      reason: `Artifact "${artifact.artifactId}" integrity check failed (expected sha256=${artifact.sha256.slice(0, 12)}, actual=${actualSha256.slice(0, 12)}).`,
    };
  }
  return { ok: true, absBundleDir };
}

/**
 * Runs validation gates, packages an immutable artifact, and delivers it to `test` (#136).
 * A failing validation or release gate blocks delivery.
 */
export async function deliverToTest(
  project: LoadedAideProject,
  options: { targetId?: string; actor?: string; skipEvals?: boolean } = {}
): Promise<{ ok: boolean; artifact?: ReleaseArtifact; reason?: string; state: DeliveryPipelineState }> {
  const state = getDeliveryPipelineStatus(project.rootDir);
  const actor = options.actor ?? "engineer";
  const now = new Date().toISOString();

  const validation = await runValidation(project, { skipEvals: options.skipEvals });
  if (!validation.passed) {
    const failedIds = validation.checks.filter((c) => c.status === "failed").map((c) => `${c.group}/${c.id}`);
    const reason = `Blocked by failing gates: ${failedIds.join(", ")}`;
    state.environments.test.status = "blocked";
    state.history.unshift({ ts: now, action: "blocked", env: "test", actor, detail: reason });
    saveState(project.rootDir, state);
    return { ok: false, reason, state };
  }

  const targetId = options.targetId ?? project.deployTargets[0]?.id;
  if (!targetId) {
    return { ok: false, reason: "No deploy target configured in deploy/", state };
  }

  const packed = await packDeployBundle(project, targetId);
  if (packed.status !== "packaged") {
    const reason = `Deploy pack blocked by gates for target "${targetId}"`;
    state.environments.test.status = "blocked";
    state.history.unshift({ ts: now, action: "blocked", env: "test", actor, detail: reason });
    saveState(project.rootDir, state);
    return { ok: false, reason, state };
  }

  const sha256 = hashBundleDir(packed.bundleDir);
  const artifact: ReleaseArtifact = {
    artifactId: `rel-${project.manifest.version}-${sha256.slice(0, 8)}`,
    version: project.manifest.version,
    sha256,
    targetId,
    bundleDir: path.relative(project.rootDir, packed.bundleDir).replace(/\\/g, "/"),
    createdAt: now,
    gatesPassed: true,
  };

  state.environments.test = {
    env: "test",
    previous: state.environments.test.current,
    current: artifact,
    updatedAt: now,
    status: "healthy",
  };
  state.history.unshift({
    ts: now,
    action: "deliver_test",
    env: "test",
    actor,
    artifactId: artifact.artifactId,
    detail: `Delivered immutable artifact ${artifact.artifactId} (sha256=${sha256.slice(0, 12)}) to test`,
  });
  saveState(project.rootDir, state);
  return { ok: true, artifact, state };
}

/**
 * Promotes the EXACT immutable artifact already verified in `test` to `production`
 * (never rebuilds between test and production) and requires a named approver (#136).
 */
export function promoteTestToProduction(
  rootDir: string,
  approver: string
): { ok: boolean; artifact?: ReleaseArtifact; reason?: string; state: DeliveryPipelineState } {
  const state = getDeliveryPipelineStatus(rootDir);
  const cleanApprover = approver.trim();
  if (!cleanApprover) {
    return { ok: false, reason: "Promotion to production requires a named approver.", state };
  }
  const testArtifact = state.environments.test.current;
  if (!testArtifact || !testArtifact.gatesPassed) {
    return { ok: false, reason: "No verified artifact in test environment to promote.", state };
  }
  const verification = verifyReleaseArtifact(rootDir, testArtifact);
  if (!verification.ok) {
    return { ok: false, reason: verification.reason, state };
  }

  const now = new Date().toISOString();
  state.environments.production = {
    env: "production",
    previous: state.environments.production.current,
    current: testArtifact,
    approver: cleanApprover,
    updatedAt: now,
    status: "healthy",
  };
  state.history.unshift({
    ts: now,
    action: "promote_production",
    env: "production",
    actor: cleanApprover,
    artifactId: testArtifact.artifactId,
    detail: `Promoted ${testArtifact.artifactId} (sha256=${testArtifact.sha256.slice(0, 12)}) from test -> production (approved by ${cleanApprover})`,
  });
  saveState(rootDir, state);
  return { ok: true, artifact: testArtifact, state };
}

/** Rolls back `test` or `production` to its previous immutable artifact in 1 step (#136). */
export function rollbackDeliveryEnvironment(
  rootDir: string,
  env: "test" | "production",
  actor = "engineer"
): { ok: boolean; restoredArtifact?: ReleaseArtifact; reason?: string; state: DeliveryPipelineState } {
  const state = getDeliveryPipelineStatus(rootDir);
  const target = state.environments[env];
  if (!target.previous) {
    return { ok: false, reason: `No previous artifact recorded in "${env}" to roll back to.`, state };
  }
  const verification = verifyReleaseArtifact(rootDir, target.previous);
  if (!verification.ok) {
    return { ok: false, reason: verification.reason, state };
  }

  const now = new Date().toISOString();
  const prev = target.previous;
  const rolledFrom = target.current;
  target.current = prev;
  target.previous = rolledFrom;
  target.updatedAt = now;
  target.status = "rolled_back";
  state.history.unshift({
    ts: now,
    action: "rollback",
    env,
    actor,
    artifactId: prev.artifactId,
    detail: `Rolled back ${env} to ${prev.artifactId}`,
  });
  saveState(rootDir, state);
  return { ok: true, restoredArtifact: prev, state };
}

/** Generates CI/CD delivery pipeline config for GitHub Actions or GitLab CI (#136). */
export function generateCiPipeline(
  project: LoadedAideProject,
  provider: "github" | "gitlab",
  write = false
): { path: string; content: string } {
  const relPath = provider === "github" ? ".github/workflows/aide-deliver.yml" : ".gitlab-ci.yml";
  const content =
    provider === "github"
      ? `name: AIDE Deliver (${project.manifest.name})
on:
  push:
    branches: [main]
  pull_request:

jobs:
  verify-and-pack:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: "20" }
      - run: npx @aide-ide/cli validate
      - run: npx @aide-ide/cli policy check
      - run: npx @aide-ide/cli scan
      - run: npx @aide-ide/cli eval run
      - run: npx @aide-ide/cli deploy pack
`
      : `stages: [verify, package]
aide_verify:
  stage: verify
  image: node:20
  script:
    - npx @aide-ide/cli validate
    - npx @aide-ide/cli policy check
    - npx @aide-ide/cli scan
    - npx @aide-ide/cli eval run
aide_package:
  stage: package
  image: node:20
  script:
    - npx @aide-ide/cli deploy pack
`;

  if (write) {
    const abs = path.join(project.rootDir, relPath);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  return { path: relPath, content };
}

/** Generates a local user service unit (systemd on Linux or launchd plist on macOS) (#136). */
export function generateLocalServiceSpec(
  project: LoadedAideProject,
  options: { platform?: "systemd" | "launchd"; schedule?: string } = {}
): { platform: "systemd" | "launchd"; unitName: string; content: string } {
  const slug = project.manifest.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "aide-agent";
  const platform = options.platform ?? (process.platform === "darwin" ? "launchd" : "systemd");
  const schedule = options.schedule ?? "daily";

  if (platform === "launchd") {
    return {
      platform,
      unitName: `ai.daath.aide.${slug}.plist`,
      content: `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>ai.daath.aide.${slug}</string>
  <key>WorkingDirectory</key><string>${project.rootDir}</string>
  <key>ProgramArguments</key><array><string>aide</string><string>verify</string></array>
  <key>StartInterval</key><integer>86400</integer>
</dict></plist>
`,
    };
  }

  return {
    platform,
    unitName: `aide-${slug}.service`,
    content: `[Unit]
Description=AIDE Local Agent Service (${project.manifest.name})

[Service]
Type=oneshot
WorkingDirectory=${project.rootDir}
ExecStart=/usr/bin/env aide verify

# Schedule hint: ${schedule} (pair with aide-${slug}.timer)
`,
  };
}
