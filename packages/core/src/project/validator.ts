import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv, type ValidateFunction } from "ajv";
import YAML from "yaml";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMAS_DIR = path.resolve(__dirname, "../../schemas");

export interface ValidationIssue {
  file: string;
  schema: string;
  message: string;
  severity: "error" | "warning";
  line?: number;
}

export interface ProjectValidationResult {
  valid: boolean;
  checkedFiles: number;
  issues: ValidationIssue[];
}

const schemaCache = new Ajv({ allErrors: true, strict: false });
const compiledValidators = new Map<string, ValidateFunction>();

function getCompiledValidator(schemaName: string): ValidateFunction {
  let validate = compiledValidators.get(schemaName);
  if (!validate) {
    const fullPath = path.join(SCHEMAS_DIR, `${schemaName}.schema.json`);
    const schema = JSON.parse(fs.readFileSync(fullPath, "utf8")) as Record<string, unknown>;
    validate = schemaCache.compile(schema);
    compiledValidators.set(schemaName, validate);
  }
  return validate;
}

function findLineNumber(rawText: string, needle: string): number | undefined {
  if (!needle) return undefined;
  const lines = rawText.split(/\r?\n/);
  const idx = lines.findIndex((l) => l.includes(needle));
  return idx >= 0 ? idx + 1 : undefined;
}

export function formatValidationIssues(result: ProjectValidationResult): string {
  return result.issues
    .map((i) => {
      const loc = i.line ? `${i.file}:${i.line}` : i.file;
      return `[${i.severity}] ${loc} (${i.schema}): ${i.message}`;
    })
    .join("\n");
}

interface ParsedEntry {
  relPath: string;
  schemaName: string;
  rawText: string;
  data: Record<string, unknown>;
}

export function validateAideProject(rootDir: string): ProjectValidationResult {
  const resolvedRoot = path.resolve(rootDir);
  const issues: ValidationIssue[] = [];
  const parsedEntries: ParsedEntry[] = [];
  let checkedFiles = 0;

  const validateFile = (relPath: string, schemaName: string): void => {
    const abs = path.join(resolvedRoot, relPath);
    if (!fs.existsSync(abs)) {
      issues.push({
        file: relPath,
        schema: schemaName,
        message: `Required file not found: ${relPath}`,
        severity: "error",
      });
      return;
    }

    checkedFiles++;
    const rawText = fs.readFileSync(abs, "utf8");
    let parsed: unknown;
    try {
      parsed = YAML.parse(rawText);
    } catch (err) {
      issues.push({
        file: relPath,
        schema: schemaName,
        message: `YAML syntax error: ${(err as Error).message}`,
        severity: "error",
      });
      return;
    }

    const validate = getCompiledValidator(schemaName);
    const ok = validate(parsed);
    if (!ok && validate.errors) {
      for (const e of validate.errors) {
        const keyHint = e.instancePath.split("/").filter(Boolean).pop();
        issues.push({
          file: relPath,
          schema: schemaName,
          message: `${e.instancePath || "/"} ${e.message ?? "invalid"}`,
          severity: "error",
          line: keyHint ? findLineNumber(rawText, keyHint) : undefined,
        });
      }
    }

    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      parsedEntries.push({
        relPath,
        schemaName,
        rawText,
        data: parsed as Record<string, unknown>,
      });
    }
  };

  // 1. Validate root manifest
  validateFile("aide.yaml", "aide");

  // 2. Validate typed directories
  const dirMappings: Array<[string, string]> = [
    ["discovery", "discovery"],
    ["contracts", "contract"],
    ["evals", "eval"],
    ["policies", "policy"],
    ["flows", "flow"],
    ["hooks", "hook"],
    ["deploy", "deploy"],
  ];

  for (const [dir, schemaName] of dirMappings) {
    const fullDir = path.join(resolvedRoot, dir);
    if (!fs.existsSync(fullDir)) continue;
    const files = fs
      .readdirSync(fullDir)
      .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
      .sort();
    for (const file of files) {
      validateFile(path.join(dir, file), schemaName);
    }
  }

  // 3. Cross-reference checks across manifest, agents, evals, policies, contracts, and flows
  const manifestEntry = parsedEntries.find((e) => e.relPath === "aide.yaml");
  const agentIds = new Set<string>();
  const contractIds = new Set<string>();

  for (const entry of parsedEntries) {
    if (entry.schemaName === "contract" && typeof entry.data.id === "string") {
      contractIds.add(entry.data.id);
    }
  }

  if (manifestEntry && Array.isArray(manifestEntry.data.agents)) {
    for (const rawAgent of manifestEntry.data.agents) {
      if (!rawAgent || typeof rawAgent !== "object") continue;
      const agent = rawAgent as Record<string, unknown>;
      if (typeof agent.id === "string") agentIds.add(agent.id);
      if (typeof agent.entry === "string") {
        const entryAbs = path.resolve(resolvedRoot, agent.entry);
        if (!fs.existsSync(entryAbs)) {
          issues.push({
            file: "aide.yaml",
            schema: "cross-ref",
            message: `/agents/${String(agent.id ?? "?")} entry file "${agent.entry}" not found`,
            severity: "error",
            line: findLineNumber(manifestEntry.rawText, agent.entry),
          });
        }
      }
    }
  }

  for (const entry of parsedEntries) {
    if (entry.schemaName === "eval") {
      if (typeof entry.data.agent === "string" && agentIds.size > 0 && !agentIds.has(entry.data.agent)) {
        issues.push({
          file: entry.relPath,
          schema: "cross-ref",
          message: `/agent references unknown agent "${entry.data.agent}" (known: ${Array.from(agentIds).join(", ")})`,
          severity: "error",
          line: findLineNumber(entry.rawText, entry.data.agent),
        });
      }
      if (typeof entry.data.dataset === "string") {
        const dsAbs = path.resolve(resolvedRoot, entry.data.dataset);
        if (!fs.existsSync(dsAbs)) {
          issues.push({
            file: entry.relPath,
            schema: "cross-ref",
            message: `/dataset file "${entry.data.dataset}" not found`,
            severity: "error",
            line: findLineNumber(entry.rawText, entry.data.dataset),
          });
        }
      }
    }

    if (entry.schemaName === "policy" && Array.isArray(entry.data.rules)) {
      for (const rawRule of entry.data.rules) {
        if (!rawRule || typeof rawRule !== "object") continue;
        const rule = rawRule as Record<string, unknown>;
        if (typeof rule.contract === "string" && !contractIds.has(rule.contract)) {
          issues.push({
            file: entry.relPath,
            schema: "cross-ref",
            message: `/rules/${String(rule.id ?? "?")} references unknown contract "${rule.contract}"`,
            severity: "error",
            line: findLineNumber(entry.rawText, rule.contract),
          });
        }
      }
    }

    if (entry.schemaName === "flow" && Array.isArray(entry.data.nodes) && agentIds.size > 0) {
      for (const rawNode of entry.data.nodes) {
        if (!rawNode || typeof rawNode !== "object") continue;
        const node = rawNode as Record<string, unknown>;
        const cfg = node.config && typeof node.config === "object" ? (node.config as Record<string, unknown>) : undefined;
        const refAgent =
          typeof node.agentId === "string"
            ? node.agentId
            : typeof cfg?.agent === "string"
            ? cfg.agent
            : undefined;
        if (refAgent && !agentIds.has(refAgent)) {
          issues.push({
            file: entry.relPath,
            schema: "cross-ref",
            message: `/nodes/${String(node.id ?? "?")} references unknown agent "${refAgent}"`,
            severity: "error",
            line: findLineNumber(entry.rawText, refAgent),
          });
        }
      }
    }
  }

  return {
    valid: issues.filter((i) => i.severity === "error").length === 0,
    checkedFiles,
    issues,
  };
}
