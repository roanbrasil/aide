import type { LoadedAideProject } from "../types.js";
import { validateAideProject } from "../project/validator.js";
import { runPolicyChecks } from "../policies/engine.js";
import { runSecurityScan } from "../security/scanner.js";
import { runEvalSuite } from "../evals/runner.js";

export type CheckGroup = "governance" | "security" | "quality" | "operations";
/** `not_available` means the check is planned (see `issue`) and is not counted in the result. */
export type CheckStatus = "passed" | "failed" | "skipped" | "not_available";

export interface ValidationCheck {
  id: string;
  group: CheckGroup;
  title: string;
  status: CheckStatus;
  detail: string;
  /** Where to look: a project file, or a backlog issue for planned checks. */
  evidence?: string;
  issue?: number;
  durationMs: number;
}

export interface ValidationResult {
  profile: "standard" | "regulated";
  passed: boolean;
  timestamp: string;
  checks: ValidationCheck[];
  summary: Record<CheckStatus, number>;
}

export interface ValidationOptions {
  /** `regulated` also fails on skipped checks. Default `standard`. */
  profile?: "standard" | "regulated";
  /** Do not execute eval suites (they run the agent). The checks are reported as skipped. */
  skipEvals?: boolean;
}

const PLANNED: Array<Pick<ValidationCheck, "id" | "group" | "title" | "issue">> = [
  { id: "risk-tier", group: "governance", title: "Risk tier and system card", issue: 78 },
  { id: "framework-packs", group: "governance", title: "Framework packs (EU AI Act, NIST AI RMF, ISO/IEC 42001)", issue: 112 },
  { id: "red-team", group: "security", title: "Prompt-injection and red-team suites", issue: 41 },
  { id: "supply-chain", group: "security", title: "Model and supply-chain scan", issue: 96 },
  { id: "permissions", group: "security", title: "Permissions and approvals", issue: 37 },
  { id: "audit-trail", group: "operations", title: "Audit trail of runs and approvals", issue: 152 },
  { id: "aibom", group: "operations", title: "AI bill of materials and evidence bundle", issue: 54 },
];

async function timed(
  base: Pick<ValidationCheck, "id" | "group" | "title" | "evidence">,
  fn: () => Promise<Pick<ValidationCheck, "status" | "detail">> | Pick<ValidationCheck, "status" | "detail">
): Promise<ValidationCheck> {
  const started = Date.now();
  try {
    const r = await fn();
    return { ...base, ...r, durationMs: Date.now() - started };
  } catch (err) {
    return { ...base, status: "failed", detail: `The check could not run: ${(err as Error).message}`, durationMs: Date.now() - started };
  }
}

/** Runs every available check of the project and returns one matrix. Checks never share state. */
export async function runValidation(project: LoadedAideProject, options: ValidationOptions = {}): Promise<ValidationResult> {
  const profile = options.profile ?? "standard";
  const checks: ValidationCheck[] = [];

  checks.push(
    await timed({ id: "schemas", group: "quality", title: "Project files match their schemas" }, () => {
      const v = validateAideProject(project.rootDir);
      const errors = v.issues.filter((i) => i.severity === "error");
      return errors.length
        ? { status: "failed", detail: `${errors.length} issue(s), first: ${errors[0].file}: ${errors[0].message}` }
        : { status: "passed", detail: `${v.checkedFiles} files checked` };
    })
  );

  checks.push(
    await timed({ id: "policies", group: "governance", title: "Guardrail policies", evidence: "policies/" }, () => {
      const p = runPolicyChecks(project);
      return p.passed
        ? { status: "passed", detail: `${p.checkedRules} rules passed` }
        : { status: "failed", detail: `${p.errors} error(s), ${p.warnings} warning(s)` };
    })
  );

  checks.push(
    await timed({ id: "security-scan", group: "security", title: "AI code and config security scan" }, () => {
      const s = runSecurityScan(project);
      return s.passed
        ? { status: "passed", detail: `${s.scannedFiles} files scanned, ${s.findings.length} finding(s) below the failure level` }
        : { status: "failed", detail: `${s.findings.length} finding(s): ${s.summaryBySeverity.critical} critical, ${s.summaryBySeverity.high} high` };
    })
  );

  for (const suite of project.evals) {
    const base = { id: `evals:${suite.id}`, group: "quality" as const, title: `Eval suite "${suite.id}"`, evidence: ".aide/runs/latest-eval.json" };
    if (options.skipEvals) {
      checks.push({ ...base, status: "skipped", detail: "Not executed (evals were skipped on request)", durationMs: 0 });
      continue;
    }
    checks.push(
      await timed(base, async () => {
        const r = await runEvalSuite(project, suite.id);
        return r.status === "passed"
          ? { status: "passed", detail: `${r.passed}/${r.total} passed (required ${Math.round(r.passThreshold * 100)}%)` }
          : { status: "failed", detail: r.statusReason ?? `${r.passed}/${r.total} passed (required ${Math.round(r.passThreshold * 100)}%)` };
      })
    );
  }
  if (project.evals.length === 0) {
    checks.push({ id: "evals", group: "quality", title: "Eval suites", status: "skipped", detail: "The project has no eval suite", durationMs: 0 });
  }

  for (const p of PLANNED) {
    checks.push({ ...p, status: "not_available", detail: `Planned, see issue #${p.issue}`, durationMs: 0 });
  }

  const summary: Record<CheckStatus, number> = { passed: 0, failed: 0, skipped: 0, not_available: 0 };
  for (const c of checks) summary[c.status]++;
  const passed = summary.failed === 0 && (profile === "standard" || summary.skipped === 0);
  return { profile, passed, timestamp: new Date().toISOString(), checks, summary };
}
