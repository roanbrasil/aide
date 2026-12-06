import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv } from "ajv";
import YAML from "yaml";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMAS_DIR = path.resolve(__dirname, "../../schemas");

export interface ValidationIssue {
  file: string;
  schema: string;
  message: string;
  severity: "error" | "warning";
}

export interface ProjectValidationResult {
  valid: boolean;
  checkedFiles: number;
  issues: ValidationIssue[];
}

function loadSchema(name: string): Record<string, unknown> {
  const fullPath = path.join(SCHEMAS_DIR, `${name}.schema.json`);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as Record<string, unknown>;
}

export function validateAideProject(rootDir: string): ProjectValidationResult {
  const resolvedRoot = path.resolve(rootDir);
  const ajv = new Ajv({ allErrors: true, strict: false });
  const compiled = new Map<string, ReturnType<typeof ajv.compile>>();
  const issues: ValidationIssue[] = [];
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
    let parsed: unknown;
    try {
      parsed = YAML.parse(fs.readFileSync(abs, "utf8"));
    } catch (err) {
      issues.push({
        file: relPath,
        schema: schemaName,
        message: `YAML syntax error: ${(err as Error).message}`,
        severity: "error",
      });
      return;
    }

    // Compiling the same schema twice throws on its $id, which broke projects with more than one eval suite.
    let validate = compiled.get(schemaName);
    if (!validate) {
      validate = ajv.compile(loadSchema(schemaName));
      compiled.set(schemaName, validate);
    }
    const ok = validate(parsed);
    if (!ok && validate.errors) {
      for (const e of validate.errors) {
        issues.push({
          file: relPath,
          schema: schemaName,
          message: `${e.instancePath || "/"} ${e.message ?? "invalid"}`,
          severity: "error",
        });
      }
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

  return {
    valid: issues.filter((i) => i.severity === "error").length === 0,
    checkedFiles,
    issues,
  };
}
