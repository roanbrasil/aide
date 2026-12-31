import fs from "node:fs";
import path from "node:path";
import type { LoadedAideProject } from "../types.js";

export interface SpecRequirement {
  id: string; // e.g. REQ-001
  text: string;
}

export interface SpecCriterion {
  id: string; // e.g. AC-001
  reqId?: string;
  text: string;
}

export interface SpecTask {
  id: string; // e.g. TASK-001
  reqIds: string[];
  title: string;
  done: boolean;
}

export interface FeatureSpec {
  featureId: string;
  dir: string;
  requirements: SpecRequirement[];
  criteria: SpecCriterion[];
  tasks: SpecTask[];
  linkedFiles: string[];
  progress: { done: number; total: number; percent: number };
}

export interface CriterionTrace {
  criterionId: string;
  reqId?: string;
  text: string;
  linkedTasks: string[];
  matchedEvalCases: string[];
  status: "covered" | "untested";
}

export interface SpecTraceabilityReport {
  featureId: string;
  progress: { done: number; total: number; percent: number };
  criteria: CriterionTrace[];
  drift: Array<{ kind: "code_newer_than_spec" | "missing_file" | "unlinked_requirement"; target: string; detail: string }>;
  healthy: boolean;
}

function slugify(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "feature"
  );
}

export function getSpecsRoot(rootDir: string): string {
  return path.join(rootDir, "specs");
}

/**
 * Scaffolds a spec-driven feature directory (`specs/<featureId>/requirements.md`,
 * `design.md`, `tasks.md`) with stable IDs for Git PR review and traceability (#125).
 */
export function initFeatureSpec(
  rootDir: string,
  featureName: string,
  options: {
    idea?: string;
    criteria?: string[];
    files?: string[];
  } = {}
): FeatureSpec {
  const featureId = slugify(featureName);
  const dir = path.join(getSpecsRoot(rootDir), featureId);
  fs.mkdirSync(dir, { recursive: true });

  const idea = options.idea?.trim() || `Implement ${featureName}`;
  const criteriaList =
    options.criteria && options.criteria.length > 0
      ? options.criteria
      : [
          `Core behavior for ${featureId} succeeds on valid input`,
          `Invalid or missing inputs fail safely without PII leakage`,
        ];
  const linkedFiles = options.files ?? [];

  const reqMd = `# Requirements — ${featureId}

## Summary
${idea}

## Requirements
- **REQ-001**: ${idea}

## Acceptance Criteria
${criteriaList.map((c, i) => `- **AC-${String(i + 1).padStart(3, "0")}** [REQ-001]: ${c}`).join("\n")}
`;

  const designMd = `# Design — ${featureId}

## Architecture
Addresses **REQ-001** while preserving AIDE's Git-first, air-gap, and policy-gated invariants.

## Linked Files
${linkedFiles.length ? linkedFiles.map((f) => `- \`${f}\``).join("\n") : "- (add target files here, e.g. `agents/claims_agent.py`)"}
`;

  const tasksMd = `# Tasks — ${featureId}

- [ ] TASK-001 [REQ-001] Implement core logic for ${featureId}
- [ ] TASK-002 [REQ-001] Add eval cases & unit tests covering ${criteriaList.map((_, i) => `AC-${String(i + 1).padStart(3, "0")}`).join(", ")}
- [ ] TASK-003 [REQ-001] Run \`aide verify\` and security scan
`;

  fs.writeFileSync(path.join(dir, "requirements.md"), reqMd, "utf8");
  fs.writeFileSync(path.join(dir, "design.md"), designMd, "utf8");
  fs.writeFileSync(path.join(dir, "tasks.md"), tasksMd, "utf8");

  return loadFeatureSpec(rootDir, featureId);
}

export function loadFeatureSpec(rootDir: string, featureId: string): FeatureSpec {
  const dir = path.join(getSpecsRoot(rootDir), featureId);
  if (!fs.existsSync(dir)) throw new Error(`Feature spec "${featureId}" not found under specs/`);

  const reqText = fs.existsSync(path.join(dir, "requirements.md"))
    ? fs.readFileSync(path.join(dir, "requirements.md"), "utf8")
    : "";
  const designText = fs.existsSync(path.join(dir, "design.md"))
    ? fs.readFileSync(path.join(dir, "design.md"), "utf8")
    : "";
  const tasksText = fs.existsSync(path.join(dir, "tasks.md"))
    ? fs.readFileSync(path.join(dir, "tasks.md"), "utf8")
    : "";

  const requirements: SpecRequirement[] = [];
  for (const m of reqText.matchAll(/^-\s+\*\*(REQ-\d+)\*\*:\s*(.+)$/gm)) {
    requirements.push({ id: m[1], text: m[2].trim() });
  }

  const criteria: SpecCriterion[] = [];
  for (const m of reqText.matchAll(/^-\s+\*\*(AC-\d+)\*\*(?:\s+\[(REQ-\d+)\])?:\s*(.+)$/gm)) {
    criteria.push({ id: m[1], reqId: m[2], text: m[3].trim() });
  }

  const tasks: SpecTask[] = [];
  for (const m of tasksText.matchAll(/^-\s+\[([ xX])\]\s+(TASK-\d+)\s*((?:\[REQ-\d+\]\s*)*)(.+)$/gm)) {
    const reqIds = Array.from(m[3].matchAll(/REQ-\d+/g)).map((r) => r[0]);
    tasks.push({
      id: m[2],
      reqIds,
      title: m[4].trim(),
      done: m[1].toLowerCase() === "x",
    });
  }

  const linkedFiles: string[] = [];
  for (const m of designText.matchAll(/^-\s+`([^`]+)`/gm)) {
    const candidate = m[1].trim();
    if (candidate && !candidate.includes(" ")) linkedFiles.push(candidate);
  }

  const done = tasks.filter((t) => t.done).length;
  const total = tasks.length;
  return {
    featureId,
    dir: path.relative(rootDir, dir).replace(/\\/g, "/"),
    requirements,
    criteria,
    tasks,
    linkedFiles,
    progress: { done, total, percent: total === 0 ? 100 : Math.round((done / total) * 100) },
  };
}

export function listFeatureSpecs(rootDir: string): FeatureSpec[] {
  const root = getSpecsRoot(rootDir);
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(root, d.name, "requirements.md")))
    .map((d) => loadFeatureSpec(rootDir, d.name))
    .sort((a, b) => a.featureId.localeCompare(b.featureId));
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function updateSpecTaskStatus(rootDir: string, featureId: string, taskId: string, done: boolean): FeatureSpec {
  const tasksPath = path.join(getSpecsRoot(rootDir), featureId, "tasks.md");
  if (!fs.existsSync(tasksPath)) throw new Error(`tasks.md not found for spec "${featureId}"`);
  const content = fs.readFileSync(tasksPath, "utf8");
  const re = new RegExp(`^(-\\s+\\[)[ xX](\\]\\s+${taskId}\\b)`, "m");
  if (!re.test(content)) throw new Error(`Task "${taskId}" not found in ${featureId}/tasks.md`);
  const updated = content.replace(re, `$1${done ? "x" : " "}$2`);
  fs.writeFileSync(tasksPath, updated, "utf8");
  return loadFeatureSpec(rootDir, featureId);
}

/**
 * Generates draft JSONL eval cases directly from acceptance criteria (`AC-*`) in a feature spec (#125).
 */
export function generateEvalCasesFromSpec(
  rootDir: string,
  featureId: string
): Array<{ id: string; description: string; sourceCriterion: string; input: Record<string, unknown>; expected: Record<string, unknown> }> {
  const spec = loadFeatureSpec(rootDir, featureId);
  return spec.criteria.map((c) => ({
    id: `${featureId}-${c.id.toLowerCase()}`,
    description: c.text,
    sourceCriterion: c.id,
    input: { scenario: c.text },
    expected: { status: "ok" },
  }));
}

/**
 * Builds a requirement -> task -> code -> eval traceability matrix and detects
 * spec-to-code drift (e.g. linked source files modified after spec docs) (#125).
 */
export function buildTraceabilityReport(project: LoadedAideProject, featureId: string): SpecTraceabilityReport {
  const spec = loadFeatureSpec(project.rootDir, featureId);
  const specDir = path.join(getSpecsRoot(project.rootDir), featureId);
  const reqMtime = fs.existsSync(path.join(specDir, "requirements.md"))
    ? fs.statSync(path.join(specDir, "requirements.md")).mtimeMs
    : 0;
  const designMtime = fs.existsSync(path.join(specDir, "design.md"))
    ? fs.statSync(path.join(specDir, "design.md")).mtimeMs
    : 0;
  const latestSpecMtime = Math.max(reqMtime, designMtime);

  // Collect all eval case IDs & descriptions across project eval suites
  const evalEntries: Array<{ id: string; text: string }> = [];
  for (const suite of project.evals ?? []) {
    const dsPath = path.resolve(project.rootDir, suite.dataset);
    if (!fs.existsSync(dsPath)) continue;
    for (const line of fs.readFileSync(dsPath, "utf8").split(/\r?\n/).filter(Boolean)) {
      try {
        const obj = JSON.parse(line) as { id?: string; description?: string };
        evalEntries.push({ id: String(obj.id ?? ""), text: line.toLowerCase() });
      } catch {
        // Ignore malformed line
      }
    }
  }

  const criteriaTraces: CriterionTrace[] = spec.criteria.map((c) => {
    const linkedTasks = spec.tasks
      .filter((t) => (c.reqId && t.reqIds.includes(c.reqId)) || t.title.includes(c.id))
      .map((t) => t.id);

    const keywords = c.text
      .toLowerCase()
      .split(/[^a-z0-9_-]+/)
      .filter((w) => w.length >= 4)
      .slice(0, 5);
    const matchedEvalCases = evalEntries
      .filter(
        (e) =>
          e.text.includes(c.id.toLowerCase()) ||
          (keywords.length > 0 && keywords.some((kw) => e.text.includes(kw)))
      )
      .map((e) => e.id)
      .slice(0, 10);

    return {
      criterionId: c.id,
      reqId: c.reqId,
      text: c.text,
      linkedTasks,
      matchedEvalCases,
      status: matchedEvalCases.length > 0 ? "covered" : "untested",
    };
  });

  const drift: SpecTraceabilityReport["drift"] = [];
  for (const rel of spec.linkedFiles) {
    const abs = path.join(project.rootDir, rel);
    if (!fs.existsSync(abs)) {
      drift.push({ kind: "missing_file", target: rel, detail: `Linked file "${rel}" does not exist` });
      continue;
    }
    const codeMtime = fs.statSync(abs).mtimeMs;
    if (latestSpecMtime > 0 && codeMtime > latestSpecMtime + 1000) {
      drift.push({
        kind: "code_newer_than_spec",
        target: rel,
        detail: `Code file "${rel}" was modified after spec documents; check for spec drift`,
      });
    }
  }

  for (const req of spec.requirements) {
    const hasTask = spec.tasks.some((t) => t.reqIds.includes(req.id));
    if (!hasTask) {
      drift.push({
        kind: "unlinked_requirement",
        target: req.id,
        detail: `Requirement "${req.id}" has no linked tasks in tasks.md`,
      });
    }
  }

  return {
    featureId,
    progress: spec.progress,
    criteria: criteriaTraces,
    drift,
    healthy: drift.length === 0 && criteriaTraces.every((c) => c.status === "covered"),
  };
}
