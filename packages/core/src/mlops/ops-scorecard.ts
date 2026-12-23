import fs from "node:fs";
import path from "node:path";

// ---------------------------------------------------------------------------
// MLOps, LLMOps & AIOps Essentials Scorecard (#57)
// ---------------------------------------------------------------------------

export interface OpsPillarCheck {
  id: string;
  label: string;
  present: boolean;
  evidence?: string;
  recommendation?: string;
}

export interface OpsPillarScore {
  pillar: "mlops" | "llmops" | "aiops";
  scorePct: number;
  checks: OpsPillarCheck[];
}

export interface ProjectOpsScorecard {
  projectDir: string;
  overallScorePct: number;
  pillars: OpsPillarScore[];
  generatedAt: string;
}

function existsAny(root: string, rels: string[]): string | undefined {
  for (const r of rels) {
    const p = path.join(root, r);
    if (fs.existsSync(p)) return r;
  }
  return undefined;
}

function hasFilesInDir(root: string, relDir: string, extRe: RegExp): string | undefined {
  const dir = path.join(root, relDir);
  if (!fs.existsSync(dir)) return undefined;
  const hit = fs.readdirSync(dir).find((f) => extRe.test(f));
  return hit ? `${relDir}/${hit}` : undefined;
}

function scorePillar(pillar: OpsPillarScore["pillar"], checks: OpsPillarCheck[]): OpsPillarScore {
  const passed = checks.filter((c) => c.present).length;
  return {
    pillar,
    scorePct: Math.round((passed / Math.max(1, checks.length)) * 100),
    checks,
  };
}

/**
 * Inspects a real AIDE project and computes deterministic readiness across
 * MLOps, LLMOps, and AIOps essentials (#57).
 */
export function evaluateProjectOpsScorecard(rootDir: string): ProjectOpsScorecard {
  const root = path.resolve(rootDir);

  const mlopsChecks: OpsPillarCheck[] = [
    (() => {
      const ev = existsAny(root, ["datasets", "data"]) || hasFilesInDir(root, ".", /\.csv$/i);
      return { id: "ml-datasets", label: "Versioned datasets present", present: Boolean(ev), evidence: ev, recommendation: "Add datasets/ with versioned CSV/JSONL data." };
    })(),
    (() => {
      const ev = existsAny(root, [".aide/ml/experiments.jsonl", ".aide/models/registry.json"]);
      return { id: "ml-tracking", label: "Experiment tracking or model registry active", present: Boolean(ev), evidence: ev, recommendation: "Log runs with logExperimentRun() or register models in Model Registry." };
    })(),
    (() => {
      const ev = existsAny(root, ["requirements.txt", "pyproject.toml", "Cargo.toml", "package.json"]);
      return { id: "ml-deps", label: "Reproducible dependency manifest", present: Boolean(ev), evidence: ev, recommendation: "Pin runtime dependencies in requirements.txt, pyproject.toml, or package.json." };
    })(),
  ];

  const llmopsChecks: OpsPillarCheck[] = [
    (() => {
      const ev = hasFilesInDir(root, "evals", /\.ya?ml$/i);
      return { id: "llm-evals", label: "Automated eval suites defined", present: Boolean(ev), evidence: ev, recommendation: "Add an eval suite under evals/*.yaml." };
    })(),
    (() => {
      const ev = existsAny(root, [".aide/snapshots/prompts", ".aide/prompts", ".aide/rubrics"]);
      return { id: "llm-prompts", label: "Prompt snapshots, registry, or eval rubrics", present: Boolean(ev), evidence: ev, recommendation: "Capture golden prompts via checkPromptSnapshot() or saveEvalRubric()." };
    })(),
    (() => {
      const ev = existsAny(root, [".aide/chaski/collections.json", ".aide/rag", ".aide/distill/sft-captured.jsonl"]);
      return { id: "llm-rag-distill", label: "RAG/Chaski index or distillation dataset", present: Boolean(ev), evidence: ev, recommendation: "Index docs in Chaski or capture approved mission outputs for AIDE-SLM." };
    })(),
  ];

  const aiopsChecks: OpsPillarCheck[] = [
    (() => {
      const ev = hasFilesInDir(root, "policies", /\.ya?ml$/i);
      return { id: "aiops-policies", label: "Policy guardrails configured", present: Boolean(ev), evidence: ev, recommendation: "Add policies/*.yaml guardrails and run aide owasp-scan." };
    })(),
    (() => {
      const ev = existsAny(root, [".aide/environments.yaml", ".github/workflows", "deploy"]);
      return { id: "aiops-env-ci", label: "Environments, CI workflow, or deploy target", present: Boolean(ev), evidence: ev, recommendation: "Configure .aide/environments.yaml or run aide ci-gate in CI." };
    })(),
    (() => {
      const ev = existsAny(root, [".aide/runs", ".aide/compliance/evidence-bundle.json", ".aide/events"]);
      return { id: "aiops-observability", label: "Execution traces, runs, or signed compliance evidence", present: Boolean(ev), evidence: ev, recommendation: "Run aide evidence-bundle or record traces/DVR sessions." };
    })(),
  ];

  const pillars = [
    scorePillar("mlops", mlopsChecks),
    scorePillar("llmops", llmopsChecks),
    scorePillar("aiops", aiopsChecks),
  ];
  const overallScorePct = Math.round(pillars.reduce((acc, p) => acc + p.scorePct, 0) / pillars.length);

  return {
    projectDir: root,
    overallScorePct,
    pillars,
    generatedAt: new Date().toISOString(),
  };
}
