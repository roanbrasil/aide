import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import type { AidePlugin, AssistantToolAdapter, LoadedAideProject } from "../types.js";
import { boundedInt, isEnabled, resolveInside, wrapPluginOutput } from "./plugin-output.js";

/**
 * Security scanner plugins for the Guard workspace: Gitleaks (secrets), Semgrep (SAST)
 * and Trivy (dependency vulnerabilities, IaC misconfiguration, secrets).
 *
 * Each scanner is enabled on its own (AIDE_GITLEAKS=1, AIDE_SEMGREP=1, AIDE_TRIVY=1) and runs
 * the locally installed binary with a fixed argument list, no shell, a timeout, and its report
 * written to a private temp file. Results are summarized; secret values are never returned.
 */

export type ScannerId = "gitleaks" | "semgrep" | "trivy";

export interface ScanFinding {
  severity: string;
  rule: string;
  title: string;
  file?: string;
  line?: number;
  package?: string;
  installed?: string;
  fixedIn?: string;
}

export interface ScanSummary {
  scanner: ScannerId;
  target: string;
  total: number;
  bySeverity: Record<string, number>;
  findings: ScanFinding[];
  note?: string;
}

export const SCANNER_INSTALL_HINTS: Record<ScannerId, string> = {
  gitleaks: "Install Gitleaks 8.19+ (https://github.com/gitleaks/gitleaks#installing), e.g. `brew install gitleaks`.",
  semgrep: "Install Semgrep (https://semgrep.dev/docs/getting-started/), e.g. `pipx install semgrep`.",
  trivy: "Install Trivy (https://trivy.dev/latest/getting-started/installation/), e.g. `brew install trivy`.",
};

interface RunResult { code: number; stdout: string; stderr: string }

export function scannerBinary(id: ScannerId, env: NodeJS.ProcessEnv = process.env): string {
  return env[`AIDE_${id.toUpperCase()}_BIN`]?.trim() || id;
}

function run(bin: string, args: string[], cwd: string, timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { cwd, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, windowsHide: true, encoding: "utf8" }, (err, stdout, stderr) => {
      if (err && (err as NodeJS.ErrnoException).code === "ENOENT") {
        reject(new Error(`ENOENT:${bin}`));
        return;
      }
      if (err && (err as { killed?: boolean }).killed) {
        reject(new Error(`Scanner timed out after ${Math.round(timeoutMs / 1000)} s`));
        return;
      }
      const code = err ? Number((err as { code?: unknown }).code ?? 1) : 0;
      resolve({ code: Number.isFinite(code) ? code : 1, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });
}

function projectRoot(project: LoadedAideProject | undefined): string {
  const root = (project as { rootDir?: string } | undefined)?.rootDir;
  return typeof root === "string" && root ? root : process.cwd();
}

function normSeverity(s: unknown): string {
  const v = String(s ?? "unknown").toLowerCase();
  if (v === "error") return "high";
  if (v === "warning") return "medium";
  if (v === "info" || v === "note") return "low";
  return v;
}

const SEVERITY_ORDER = ["critical", "high", "medium", "low", "unknown"];

export function summarize(scanner: ScannerId, target: string, findings: ScanFinding[], limit: number, note?: string): ScanSummary {
  const bySeverity: Record<string, number> = {};
  for (const f of findings) bySeverity[f.severity] = (bySeverity[f.severity] ?? 0) + 1;
  const rank = (s: string) => { const i = SEVERITY_ORDER.indexOf(s); return i < 0 ? SEVERITY_ORDER.length : i; };
  const sorted = [...findings].sort((a, b) => rank(a.severity) - rank(b.severity));
  return { scanner, target, total: findings.length, bySeverity, findings: sorted.slice(0, limit), ...(note ? { note } : {}) };
}

function rel(root: string, file: unknown): string | undefined {
  if (typeof file !== "string" || !file) return undefined;
  return path.isAbsolute(file) ? path.relative(root, file) || file : file;
}

/** Gitleaks JSON report: array of findings. Secret and Match fields are dropped on purpose. */
export function parseGitleaks(raw: string, root: string): ScanFinding[] {
  const data = raw.trim() ? (JSON.parse(raw) as Array<Record<string, unknown>>) : [];
  if (!Array.isArray(data)) return [];
  return data.map((f) => ({
    severity: "high",
    rule: String(f.RuleID ?? "secret"),
    title: String(f.Description ?? "Possible secret"),
    file: rel(root, f.File),
    line: typeof f.StartLine === "number" ? f.StartLine : undefined,
  }));
}

/** Semgrep `--json` report. */
export function parseSemgrep(raw: string, root: string): ScanFinding[] {
  const data = raw.trim() ? (JSON.parse(raw) as { results?: Array<Record<string, any>> }) : {};
  return (data.results ?? []).map((r) => ({
    severity: normSeverity(r.extra?.severity),
    rule: String(r.check_id ?? "semgrep"),
    title: String(r.extra?.message ?? "").split("\n")[0].slice(0, 300),
    file: rel(root, r.path),
    line: typeof r.start?.line === "number" ? r.start.line : undefined,
  }));
}

/** Trivy `fs --format json` report: vulnerabilities, misconfigurations and secrets per target. */
export function parseTrivy(raw: string): ScanFinding[] {
  const data = raw.trim() ? (JSON.parse(raw) as { Results?: Array<Record<string, any>> }) : {};
  const out: ScanFinding[] = [];
  for (const r of data.Results ?? []) {
    const target = typeof r.Target === "string" ? r.Target : undefined;
    for (const v of r.Vulnerabilities ?? []) {
      out.push({
        severity: normSeverity(v.Severity), rule: String(v.VulnerabilityID ?? "vuln"),
        title: String(v.Title ?? v.VulnerabilityID ?? "").slice(0, 300), file: target,
        package: v.PkgName, installed: v.InstalledVersion, fixedIn: v.FixedVersion || undefined,
      });
    }
    for (const m of r.Misconfigurations ?? []) {
      if (m.Status && m.Status !== "FAIL") continue;
      out.push({
        severity: normSeverity(m.Severity), rule: String(m.ID ?? m.AVDID ?? "misconfig"),
        title: String(m.Title ?? "").slice(0, 300), file: target,
        line: typeof m.CauseMetadata?.StartLine === "number" ? m.CauseMetadata.StartLine : undefined,
      });
    }
    for (const s of r.Secrets ?? []) {
      out.push({
        severity: normSeverity(s.Severity), rule: String(s.RuleID ?? "secret"),
        title: String(s.Title ?? "Secret").slice(0, 300), file: target,
        line: typeof s.StartLine === "number" ? s.StartLine : undefined,
      });
    }
  }
  return out;
}

async function scan(
  id: ScannerId,
  project: LoadedAideProject,
  args: Record<string, unknown>,
  env: NodeJS.ProcessEnv
): Promise<ScanSummary> {
  const root = fs.realpathSync(projectRoot(project));
  const target = resolveInside(root, args.path);
  const relTarget = path.relative(root, target) || ".";
  const limit = boundedInt(args.limit, 30, 1, 100);
  const timeoutMs = boundedInt(env.AIDE_SCANNER_TIMEOUT_MS, 180_000, 5_000, 1_800_000);
  const bin = scannerBinary(id, env);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `aide-${id}-`));
  const report = path.join(tmp, "report.json");
  try {
    if (id === "gitleaks") {
      const common = ["--no-banner", "--redact", "--report-format", "json", "--report-path", report, "--exit-code", "0"];
      let res = await run(bin, ["dir", ...common, target], root, timeoutMs);
      if (res.code !== 0 && /unknown command/i.test(res.stderr)) {
        res = await run(bin, ["detect", "--no-git", "--source", target, ...common], root, timeoutMs);
      }
      if (res.code !== 0) throw new Error(`gitleaks exited with ${res.code}: ${res.stderr.trim().slice(0, 400)}`);
      const raw = fs.existsSync(report) ? fs.readFileSync(report, "utf8") : "[]";
      return summarize(id, relTarget, parseGitleaks(raw, root), limit, "Secret values are redacted and never returned.");
    }
    if (id === "semgrep") {
      const local = [".semgrep.yml", ".semgrep.yaml", ".semgrep"].find((f) => fs.existsSync(path.join(root, f)));
      const config = env.AIDE_SEMGREP_CONFIG?.trim() || (local ? path.join(root, local) : "p/default");
      const res = await run(bin, ["scan", "--config", config, "--json", "--output", report, "--metrics=off", "--quiet", target], root, timeoutMs);
      if (res.code !== 0 && res.code !== 1) throw new Error(`semgrep exited with ${res.code}: ${res.stderr.trim().slice(0, 400)}`);
      const raw = fs.existsSync(report) ? fs.readFileSync(report, "utf8") : res.stdout;
      return summarize(id, relTarget, parseSemgrep(raw, root), limit, `Rules: ${local && !env.AIDE_SEMGREP_CONFIG ? local : config}`);
    }
    const scanners = env.AIDE_TRIVY_SCANNERS?.trim() || "vuln,misconfig,secret";
    if (!/^[a-z,]+$/.test(scanners)) throw new Error("AIDE_TRIVY_SCANNERS must be a comma-separated list such as vuln,misconfig,secret");
    const trivyArgs = ["fs", "--quiet", "--format", "json", "--output", report, "--scanners", scanners];
    if (isEnabled(env.AIDE_TRIVY_OFFLINE)) trivyArgs.push("--skip-db-update", "--offline-scan");
    const res = await run(bin, [...trivyArgs, target], root, timeoutMs);
    if (res.code !== 0) throw new Error(`trivy exited with ${res.code}: ${res.stderr.trim().slice(0, 400)}`);
    const raw = fs.existsSync(report) ? fs.readFileSync(report, "utf8") : res.stdout;
    return summarize(id, relTarget, parseTrivy(raw), limit, "Secret matches are not returned.");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.startsWith("ENOENT:")) {
      throw new Error(`${id} binary not found (${bin}). ${SCANNER_INSTALL_HINTS[id]} Or set AIDE_${id.toUpperCase()}_BIN.`);
    }
    throw err;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const DESCRIPTIONS: Record<ScannerId, [string, string]> = {
  gitleaks: ["gitleaks_scan", "Scan the project (or a sub-path) for hard-coded secrets with Gitleaks. Returns rule, file and line; values stay redacted."],
  semgrep: ["semgrep_scan", "Run Semgrep static analysis on the project (or a sub-path). Uses .semgrep.yml when present, otherwise AIDE_SEMGREP_CONFIG or p/default."],
  trivy: ["trivy_scan", "Scan dependencies, IaC and secrets with Trivy filesystem mode. Returns CVEs with installed and fixed versions."],
};

export function scannerPlugin(id: ScannerId, env: NodeJS.ProcessEnv = process.env): AidePlugin {
  const [toolName, description] = DESCRIPTIONS[id];
  const tool: AssistantToolAdapter = {
    name: toolName,
    category: "exec",
    description,
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        path: { type: "string", maxLength: 500, description: "Relative sub-path to scan; defaults to the project root" },
        limit: { type: "integer", minimum: 1, maximum: 100, description: "Maximum findings to list (most severe first)" },
      },
    },
    async execute(project, args) {
      return wrapPluginOutput(id, toolName, await scan(id, project, args ?? {}, env));
    },
  };
  const names: Record<ScannerId, string> = { gitleaks: "Gitleaks Secret Scanner", semgrep: "Semgrep SAST", trivy: "Trivy Vulnerability Scanner" };
  return {
    id: `@aide-ide/plugin-${id}`,
    name: names[id],
    version: "0.1.0",
    description,
    lifecyclePhase: "harden",
    assistantTools: { [toolName]: tool },
  };
}

export function scannerPlugins(env: NodeJS.ProcessEnv = process.env): AidePlugin[] {
  return (["gitleaks", "semgrep", "trivy"] as ScannerId[])
    .filter((id) => isEnabled(env[`AIDE_${id.toUpperCase()}`]))
    .map((id) => scannerPlugin(id, env));
}
