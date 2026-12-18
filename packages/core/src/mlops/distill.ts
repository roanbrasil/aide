import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { sanitizeSupportText } from "../support/diagnostics.js";

export interface DistilledSftRecord {
  instruction: string;
  output: string;
  sourceDriver: string;
  capturedAt: string;
  sha1: string;
}

export interface DistillCaptureResult {
  captured: boolean;
  duplicate: boolean;
  redactionsApplied: number;
  datasetPath: string;
  totalExamples: number;
}

function getDistillPath(rootDir: string, targetPath?: string): string {
  if (targetPath) return path.isAbsolute(targetPath) ? targetPath : path.resolve(rootDir, targetPath);
  return path.join(path.resolve(rootDir), ".aide", "distill", "sft-captured.jsonl");
}

/**
 * Captures an approved high-quality (instruction -> output) pair from Claude/Codex/Gemini/local models,
 * redacts PII & secrets automatically, deduplicates by SHA-1, and appends to a JSONL file ready to
 * re-train `aide-slm`.
 */
export function captureDistillationExample(
  rootDir: string,
  input: {
    instruction: string;
    output: string;
    sourceDriver: string;
    targetDatasetPath?: string;
  }
): DistillCaptureResult {
  const sanInstr = sanitizeSupportText(input.instruction.trim());
  const sanOut = sanitizeSupportText(input.output.trim());
  const redactionsApplied = sanInstr.redactions + sanOut.redactions;
  const datasetPath = getDistillPath(rootDir, input.targetDatasetPath);

  fs.mkdirSync(path.dirname(datasetPath), { recursive: true });
  const existingLines = fs.existsSync(datasetPath)
    ? fs.readFileSync(datasetPath, "utf8").split(/\r?\n/).filter((l) => l.trim().length > 0)
    : [];

  const sha1 = crypto.createHash("sha1").update(`${sanInstr.text}\0${sanOut.text}`).digest("hex");
  const seen = new Set(
    existingLines.map((l) => {
      try {
        const obj = JSON.parse(l) as { instruction?: string; output?: string; sha1?: string };
        return obj.sha1 ?? crypto.createHash("sha1").update(`${obj.instruction ?? ""}\0${obj.output ?? ""}`).digest("hex");
      } catch {
        return "";
      }
    })
  );

  if (seen.has(sha1)) {
    return {
      captured: false,
      duplicate: true,
      redactionsApplied,
      datasetPath,
      totalExamples: existingLines.length,
    };
  }

  const record: DistilledSftRecord = {
    instruction: sanInstr.text,
    output: sanOut.text,
    sourceDriver: input.sourceDriver,
    capturedAt: new Date().toISOString(),
    sha1,
  };
  fs.appendFileSync(datasetPath, JSON.stringify(record) + "\n", "utf8");
  return {
    captured: true,
    duplicate: false,
    redactionsApplied,
    datasetPath,
    totalExamples: existingLines.length + 1,
  };
}

export function getDistillationStats(rootDir: string, targetDatasetPath?: string): {
  datasetPath: string;
  totalExamples: number;
  byDriver: Record<string, number>;
} {
  const datasetPath = getDistillPath(rootDir, targetDatasetPath);
  if (!fs.existsSync(datasetPath)) return { datasetPath, totalExamples: 0, byDriver: {} };
  const lines = fs.readFileSync(datasetPath, "utf8").split(/\r?\n/).filter((l) => l.trim().length > 0);
  const byDriver: Record<string, number> = {};
  for (const l of lines) {
    try {
      const d = (JSON.parse(l) as { sourceDriver?: string }).sourceDriver ?? "unknown";
      byDriver[d] = (byDriver[d] ?? 0) + 1;
    } catch {
      // ignore malformed line
    }
  }
  return { datasetPath, totalExamples: lines.length, byDriver };
}
