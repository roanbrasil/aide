import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv } from "ajv";
import fs from "node:fs";
import YAML, { isNode, LineCounter } from "yaml";
import { findTool, pythonFor } from "../toolchain/index.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCHEMAS: Record<string, string> = {
  discovery: "discovery",
  contracts: "contract",
  evals: "eval",
  policies: "policy",
  flows: "flow",
  hooks: "hook",
  deploy: "deploy",
};

export interface LintIssue {
  line: number;
  column: number;
  severity: "error" | "warning";
  message: string;
}

const issue = (line: number, column: number, message: string, severity: LintIssue["severity"] = "error"): LintIssue => ({
  line,
  column,
  severity,
  message,
});

function schemaFor(relPath: string): string | undefined {
  if (relPath === "aide.yaml") return "aide";
  const parts = relPath.split("/");
  return parts.length === 2 ? SCHEMAS[parts[0]] : undefined;
}

function lintYaml(relPath: string, content: string): LintIssue[] {
  const lineCounter = new LineCounter();
  const doc = YAML.parseDocument(content, { lineCounter, prettyErrors: false });
  const at = (offset: number) => lineCounter.linePos(offset);
  const issues = [...doc.errors, ...doc.warnings].map((e) => {
    const pos = at(e.pos[0]);
    return issue(pos.line, pos.col, e.message, e.name === "YAMLWarning" ? "warning" : "error");
  });
  content.split("\n").forEach((line, i) => {
    if (line !== line.trimEnd()) issues.push(issue(i + 1, line.trimEnd().length + 1, "Trailing whitespace", "warning"));
  });

  const schema = schemaFor(relPath);
  if (doc.errors.length || !schema) return issues;
  const file = path.resolve(HERE, "../../schemas", `${schema}.schema.json`);
  const validate = new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(fs.readFileSync(file, "utf8")));
  if (!validate(doc.toJS())) {
    for (const error of validate.errors ?? []) {
      const keys = error.instancePath.split("/").filter(Boolean);
      const node = keys.length ? doc.getIn(keys, true) : doc.contents;
      const pos = isNode(node) && node.range ? at(node.range[0]) : { line: 1, col: 1 };
      const detail = error.params && "allowedValues" in error.params ? `: ${(error.params.allowedValues as string[]).join(", ")}` : "";
      issues.push(issue(pos.line, pos.col, `${error.instancePath || "/"} ${error.message}${detail}`));
    }
  }
  return issues;
}

function lintJson(content: string, lines: boolean): LintIssue[] {
  const check = (text: string, line: number): LintIssue[] => {
    try {
      if (text.trim()) JSON.parse(text);
      return [];
    } catch (err) {
      return [issue(line, 1, (err as Error).message)];
    }
  };
  return lines ? content.split("\n").flatMap((l, i) => check(l, i + 1)) : check(content, 1);
}

function rustfmt(content: string) {
  const tool = findTool("rustfmt");
  return tool ? spawnSync(tool, ["--edition", "2021", "--emit", "stdout", "-q"], { input: content, encoding: "utf8", timeout: 10_000 }) : undefined;
}

/** Syntax errors and formatting only; type errors need a compile (run or check the crate). */
function lintRust(content: string): LintIssue[] {
  const run = rustfmt(content);
  if (!run) return [issue(1, 1, "rustfmt not found: Rust checks are unavailable", "warning")];
  if (run.status !== 0) {
    const found = [...run.stderr.matchAll(/^error[^\n]*?: (.+)\n(?:.*\n)*?\s*--> <stdin>:(\d+):(\d+)/gm)];
    return found.length
      ? found.map((m) => issue(Number(m[2]), Number(m[3]), m[1]))
      : [issue(1, 1, run.stderr.trim().split("\n")[0] || "Syntax error")];
  }
  return run.stdout.trimEnd() === content.trimEnd() ? [] : [issue(1, 1, "Not formatted (use Format)", "warning")];
}

/** Diagnostics for one file, based on its path and (possibly unsaved) content. */
export function lintFile(relPath: string, content: string, projectDir?: string): LintIssue[] {
  if (relPath.endsWith(".rs")) return lintRust(content);
  if (/\.ya?ml$/.test(relPath)) return lintYaml(relPath, content);
  if (relPath.endsWith(".json")) return lintJson(content, false);
  if (relPath.endsWith(".jsonl")) return lintJson(content, true);
  if (relPath.endsWith(".py")) {
    const run = spawnSync(pythonFor(projectDir), [path.resolve(HERE, "../../runtime/aide_lint.py")], {
      input: content,
      encoding: "utf8",
      timeout: 5000,
    });
    if (run.status !== 0) return [issue(1, 1, "Python checks are unavailable (is python3 installed?)", "warning")];
    return JSON.parse(run.stdout) as LintIssue[];
  }
  return [];
}

/** Returns reformatted content, or throws when the file cannot be safely formatted. */
export function formatFile(relPath: string, content: string, projectDir?: string): string {
  const tidy = (text: string) => `${text.split("\n").map((l) => l.trimEnd()).join("\n").replace(/\n+$/, "")}\n`;
  if (/\.ya?ml$/.test(relPath)) {
    const doc = YAML.parseDocument(content);
    if (doc.errors.length) throw new Error("Fix the YAML errors before formatting");
    return doc.toString({ lineWidth: 0 });
  }
  if (relPath.endsWith(".rs")) {
    const run = rustfmt(content);
    if (!run) throw new Error("rustfmt not found (rustup component add rustfmt)");
    if (run.status !== 0) throw new Error("Fix the syntax errors before formatting");
    return run.stdout;
  }
  if (relPath.endsWith(".json")) return `${JSON.stringify(JSON.parse(content), null, 2)}\n`;
  if (relPath.endsWith(".py")) {
    // Prefer a real formatter when the machine has one.
    const run = spawnSync(findTool("ruff", projectDir) ?? "ruff", ["format", "--stdin-filename", path.basename(relPath), "-"], {
      input: content,
      encoding: "utf8",
      timeout: 10_000,
    });
    if (run.status === 0) return run.stdout;
    return tidy(content.replace(/^\t+/gm, (tabs) => "    ".repeat(tabs.length)));
  }
  return tidy(content);
}
