import fs from "node:fs";
import path from "node:path";

export interface CostLedgerEntry {
  ts: string;
  agentId: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface CostLedgerSummary {
  totalCalls: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCostUsd: number;
  byModel: Record<string, { calls: number; tokens: number; costUsd: number }>;
  byAgent: Record<string, { calls: number; tokens: number; costUsd: number }>;
}

function getLedgerPath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "runs", "costs.jsonl");
}

export function recordCostEntry(
  rootDir: string,
  entry: Omit<CostLedgerEntry, "ts"> & { ts?: string }
): CostLedgerEntry {
  const full: CostLedgerEntry = {
    ts: entry.ts ?? new Date().toISOString(),
    agentId: entry.agentId,
    model: entry.model,
    inputTokens: Math.max(0, Math.round(entry.inputTokens)),
    outputTokens: Math.max(0, Math.round(entry.outputTokens)),
    costUsd: Number(Math.max(0, entry.costUsd).toFixed(6)),
  };
  const file = getLedgerPath(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(full) + "\n", "utf8");
  return full;
}

export function readCostLedger(rootDir: string): CostLedgerEntry[] {
  const file = getLedgerPath(rootDir);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as CostLedgerEntry);
}

export function summarizeCostLedger(rootDir: string): CostLedgerSummary {
  const entries = readCostLedger(rootDir);
  const byModel: CostLedgerSummary["byModel"] = {};
  const byAgent: CostLedgerSummary["byAgent"] = {};
  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  let totalCostUsd = 0;

  for (const e of entries) {
    const tokens = e.inputTokens + e.outputTokens;
    totalInputTokens += e.inputTokens;
    totalOutputTokens += e.outputTokens;
    totalCostUsd += e.costUsd;

    byModel[e.model] ??= { calls: 0, tokens: 0, costUsd: 0 };
    byModel[e.model].calls += 1;
    byModel[e.model].tokens += tokens;
    byModel[e.model].costUsd = Number((byModel[e.model].costUsd + e.costUsd).toFixed(6));

    byAgent[e.agentId] ??= { calls: 0, tokens: 0, costUsd: 0 };
    byAgent[e.agentId].calls += 1;
    byAgent[e.agentId].tokens += tokens;
    byAgent[e.agentId].costUsd = Number((byAgent[e.agentId].costUsd + e.costUsd).toFixed(6));
  }

  return {
    totalCalls: entries.length,
    totalInputTokens,
    totalOutputTokens,
    totalCostUsd: Number(totalCostUsd.toFixed(6)),
    byModel,
    byAgent,
  };
}

export function exportCostLedgerCsv(rootDir: string): string {
  const entries = readCostLedger(rootDir);
  const header = "timestamp,agent_id,model,input_tokens,output_tokens,cost_usd";
  const rows = entries.map((e) => `${e.ts},${e.agentId},${e.model},${e.inputTokens},${e.outputTokens},${e.costUsd}`);
  return [header, ...rows].join("\n") + "\n";
}
