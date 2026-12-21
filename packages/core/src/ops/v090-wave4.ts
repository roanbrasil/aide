import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { checkEnvDrift } from "./v090-wave2.js";
import { collectLiveTelemetrySnapshot } from "./v090-wave3.js";
import { validateAideProject } from "../project/validator.js";

// ---------------------------------------------------------------------------
// 1. Air-Gap Model & Plugin Bundle Export / Import (SHA-256 Verified)
// ---------------------------------------------------------------------------

export interface AirgapBundleFile {
  relPath: string;
  sha256: string;
  encoding: "base64";
  data: string;
}

export interface AirgapBundle {
  apiVersion: "aide-airgap-bundle/v1";
  createdAt: string;
  sourceProject: string;
  fileCount: number;
  files: AirgapBundleFile[];
}

const BUNDLE_INCLUDE_PATTERNS = ["aide.yaml", "policies", "evals", "plugins", ".aide/rules", ".aide/rubrics"];

function collectBundleFiles(rootDir: string, relTarget: string, out: AirgapBundleFile[]): void {
  const full = path.join(rootDir, relTarget);
  if (!fs.existsSync(full)) return;
  const st = fs.statSync(full);
  if (st.isFile()) {
    const buf = fs.readFileSync(full);
    out.push({
      relPath: relTarget.replace(/\\/g, "/"),
      sha256: crypto.createHash("sha256").update(buf).digest("hex"),
      encoding: "base64",
      data: buf.toString("base64"),
    });
    return;
  }
  if (st.isDirectory()) {
    for (const entry of fs.readdirSync(full, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      collectBundleFiles(rootDir, path.join(relTarget, entry.name), out);
    }
  }
}

/**
 * Exports manifests, policies, evals, plugins, rules, and rubrics into a single
 * SHA-256-verified air-gap bundle JSON file for offline transfer.
 */
export function exportAirgapBundle(rootDir: string, outFilePath: string): AirgapBundle {
  const root = path.resolve(rootDir);
  const files: AirgapBundleFile[] = [];
  for (const rel of BUNDLE_INCLUDE_PATTERNS) {
    collectBundleFiles(root, rel, files);
  }
  const bundle: AirgapBundle = {
    apiVersion: "aide-airgap-bundle/v1",
    createdAt: new Date().toISOString(),
    sourceProject: path.basename(root),
    fileCount: files.length,
    files,
  };
  const absOut = path.resolve(outFilePath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, JSON.stringify(bundle, null, 2), "utf8");
  return bundle;
}

/**
 * Verifies every SHA-256 digest and safely unpacks an air-gap bundle into `targetDir`.
 */
export function importAirgapBundle(
  bundleFilePath: string,
  targetDir: string
): { imported: number; verified: boolean; errors: string[] } {
  const bundle = JSON.parse(fs.readFileSync(path.resolve(bundleFilePath), "utf8")) as AirgapBundle;
  if (bundle.apiVersion !== "aide-airgap-bundle/v1" || !Array.isArray(bundle.files)) {
    return { imported: 0, verified: false, errors: ["Invalid air-gap bundle apiVersion"] };
  }
  const root = path.resolve(targetDir);
  const errors: string[] = [];

  // Pass 1: verify all hashes & paths before writing anything
  const decoded: Array<{ dest: string; buf: Buffer }> = [];
  for (const f of bundle.files) {
    if (path.isAbsolute(f.relPath) || f.relPath.includes("..")) {
      errors.push(`Unsafe bundle path rejected: ${f.relPath}`);
      continue;
    }
    const buf = Buffer.from(f.data, "base64");
    const actualHash = crypto.createHash("sha256").update(buf).digest("hex");
    if (actualHash !== f.sha256) {
      errors.push(`SHA-256 mismatch for ${f.relPath}`);
      continue;
    }
    decoded.push({ dest: path.join(root, f.relPath), buf });
  }
  if (errors.length > 0) {
    return { imported: 0, verified: false, errors };
  }

  // Pass 2: write verified files
  for (const item of decoded) {
    fs.mkdirSync(path.dirname(item.dest), { recursive: true });
    fs.writeFileSync(item.dest, item.buf);
  }
  return { imported: decoded.length, verified: true, errors: [] };
}

// ---------------------------------------------------------------------------
// 2. Multi-Repo Workspace Federation
// ---------------------------------------------------------------------------

export interface FederatedRepo {
  id: string;
  name: string;
  path: string;
  addedAt: string;
}

export interface FederatedSearchHit {
  repoName: string;
  relPath: string;
  line: number;
  snippet: string;
}

function federationPath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "federation.json");
}

export function listFederatedRepos(rootDir: string): FederatedRepo[] {
  const file = federationPath(rootDir);
  if (!fs.existsSync(file)) return [];
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as FederatedRepo[];
  } catch {
    return [];
  }
}

export function registerFederatedRepo(rootDir: string, repoDir: string, name?: string): FederatedRepo {
  const absRepo = path.resolve(repoDir);
  if (!fs.existsSync(absRepo)) {
    throw new Error(`Federated repository path does not exist: ${absRepo}`);
  }
  const list = listFederatedRepos(rootDir).filter((r) => path.resolve(r.path) !== absRepo);
  const entry: FederatedRepo = {
    id: crypto.createHash("sha1").update(absRepo).digest("hex").slice(0, 10),
    name: name?.trim() || path.basename(absRepo),
    path: absRepo,
    addedAt: new Date().toISOString(),
  };
  list.push(entry);
  const file = federationPath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(list, null, 2), "utf8");
  return entry;
}

const FED_SKIP = new Set([".git", "node_modules", "dist", "target", ".aide", "__pycache__", "site"]);

function searchDirText(repoName: string, baseDir: string, dir: string, needle: string, hits: FederatedSearchHit[], maxHits: number): void {
  if (hits.length >= maxHits || !fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (hits.length >= maxHits) break;
    if (FED_SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      searchDirText(repoName, baseDir, full, needle, hits, maxHits);
    } else if (/\.(ts|tsx|js|mjs|py|rs|yaml|yml|md|json)$/i.test(entry.name)) {
      const lines = fs.readFileSync(full, "utf8").split("\n");
      for (let i = 0; i < lines.length && hits.length < maxHits; i++) {
        if (lines[i].toLowerCase().includes(needle)) {
          hits.push({
            repoName,
            relPath: path.relative(baseDir, full).replace(/\\/g, "/"),
            line: i + 1,
            snippet: lines[i].trim().slice(0, 140),
          });
        }
      }
    }
  }
}

export function searchFederatedWorkspaces(rootDir: string, query: string, maxHits = 50): FederatedSearchHit[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const repos = listFederatedRepos(rootDir);
  const hits: FederatedSearchHit[] = [];
  for (const repo of repos) {
    searchDirText(repo.name, repo.path, repo.path, needle, hits, maxHits);
  }
  return hits;
}

// ---------------------------------------------------------------------------
// 3. Automated Drift & Regression Watchdog
// ---------------------------------------------------------------------------

export interface WatchdogAlert {
  severity: "warning" | "critical";
  source: "schema" | "env_drift" | "sla";
  message: string;
}

export interface WatchdogReport {
  checkedAt: string;
  healthy: boolean;
  alerts: WatchdogAlert[];
}

export function runRegressionWatchdog(rootDir: string): WatchdogReport {
  const alerts: WatchdogAlert[] = [];
  const root = path.resolve(rootDir);

  if (fs.existsSync(path.join(root, "aide.yaml"))) {
    const val = validateAideProject(root);
    if (!val.valid) {
      alerts.push({
        severity: "critical",
        source: "schema",
        message: `Project schema validation failed with ${val.issues.length} issue(s)`,
      });
    }
  }

  const env = checkEnvDrift(root);
  if (!env.inSync) {
    alerts.push({
      severity: "warning",
      source: "env_drift",
      message: `Environment drift detected: ${env.missingKeys.length} missing, ${env.emptyKeys.length} empty key(s)`,
    });
  }

  const tel = collectLiveTelemetrySnapshot(root);
  if (tel.sla.status === "warning" || tel.sla.status === "critical") {
    alerts.push({
      severity: tel.sla.status === "critical" ? "critical" : "warning",
      source: "sla",
      message: `SLA burn rate elevated (${tel.sla.burnRate}x, availability ${tel.sla.observedAvailabilityPct}%)`,
    });
  }

  return {
    checkedAt: new Date().toISOString(),
    healthy: alerts.length === 0,
    alerts,
  };
}
