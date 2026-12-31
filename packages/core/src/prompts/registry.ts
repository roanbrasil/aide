import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";

export interface PromptVersion {
  id: string;
  version: string;
  description?: string;
  template: string;
  variables: string[];
  sha256: string;
  updatedAt: string;
}

export interface PromptDiffResult {
  id: string;
  fromVersion: string;
  toVersion: string;
  addedVariables: string[];
  removedVariables: string[];
  changedLines: Array<{ kind: "added" | "removed"; line: string }>;
}

function getPromptsDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), "prompts");
}

export function extractTemplateVariables(template: string): string[] {
  const vars = new Set<string>();
  for (const m of template.matchAll(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g)) {
    vars.add(m[1]);
  }
  return [...vars].sort();
}

export function savePromptVersion(
  rootDir: string,
  input: { id: string; version: string; template: string; description?: string }
): PromptVersion {
  const safeId = input.id.replace(/[^a-zA-Z0-9._-]/g, "-");
  const safeVer = input.version.replace(/[^a-zA-Z0-9._-]/g, "-");
  const dir = getPromptsDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const record: PromptVersion = {
    id: safeId,
    version: safeVer,
    ...(input.description ? { description: input.description } : {}),
    template: input.template,
    variables: extractTemplateVariables(input.template),
    sha256: crypto.createHash("sha256").update(input.template).digest("hex"),
    updatedAt: new Date().toISOString(),
  };
  const file = path.join(dir, `${safeId}@${safeVer}.yaml`);
  fs.writeFileSync(file, YAML.stringify(record), "utf8");
  return record;
}

export function listPromptVersions(rootDir: string): PromptVersion[] {
  const dir = getPromptsDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /\.ya?ml$/i.test(f))
    .sort()
    .map((f) => YAML.parse(fs.readFileSync(path.join(dir, f), "utf8")) as PromptVersion)
    .filter((p) => Boolean(p && p.id && p.template));
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function renderPromptTemplate(
  prompt: PromptVersion,
  values: Record<string, string | number | boolean>
): string {
  const missing = prompt.variables.filter((v) => !(v in values));
  if (missing.length > 0) {
    throw new Error(`Missing required prompt variables for "${prompt.id}@${prompt.version}": ${missing.join(", ")}`);
  }
  return prompt.template.replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, k: string) => String(values[k]));
}

export function diffPromptVersions(
  rootDir: string,
  id: string,
  fromVersion: string,
  toVersion: string
): PromptDiffResult {
  const all = listPromptVersions(rootDir);
  const a = all.find((p) => p.id === id && p.version === fromVersion);
  const b = all.find((p) => p.id === id && p.version === toVersion);
  if (!a || !b) throw new Error(`Prompt versions "${id}@${fromVersion}" and "${id}@${toVersion}" must both exist.`);

  const setA = new Set(a.variables);
  const setB = new Set(b.variables);
  const addedVariables = [...setB].filter((v) => !setA.has(v));
  const removedVariables = [...setA].filter((v) => !setB.has(v));

  const linesA = a.template.split(/\r?\n/);
  const linesB = b.template.split(/\r?\n/);
  const setLinesA = new Set(linesA);
  const setLinesB = new Set(linesB);
  const changedLines: PromptDiffResult["changedLines"] = [
    ...linesA.filter((l) => !setLinesB.has(l)).map((line) => ({ kind: "removed" as const, line })),
    ...linesB.filter((l) => !setLinesA.has(l)).map((line) => ({ kind: "added" as const, line })),
  ];

  return { id, fromVersion, toVersion, addedVariables, removedVariables, changedLines };
}
