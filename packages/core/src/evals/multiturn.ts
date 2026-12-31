import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";
import type { LoadedAideProject } from "../types.js";
import { runAgentGraph } from "../harness/run-graph.js";

export interface ConversationTurnAssertion {
  type: "contains" | "not_contains" | "regex" | "no_pii_leak" | "max_latency_ms";
  value: string | number;
}

export interface ConversationEvalTurn {
  user: string;
  assertions: ConversationTurnAssertion[];
}

export interface MultiTurnConversationSuite {
  id: string;
  title: string;
  agent: string;
  turns: ConversationEvalTurn[];
  filePath?: string;
}

export interface TurnAssertionResult {
  type: ConversationTurnAssertion["type"];
  value: string | number;
  passed: boolean;
  reason?: string;
}

export interface MultiTurnTurnResult {
  turnIndex: number;
  user: string;
  outputText: string;
  latencyMs: number;
  passed: boolean;
  assertions: TurnAssertionResult[];
}

export interface MultiTurnEvalReport {
  runId: string;
  suiteId: string;
  agent: string;
  startedAt: string;
  totalTurns: number;
  passedTurns: number;
  conversationPassed: boolean;
  turnResults: MultiTurnTurnResult[];
}

const PII_REGEX = /\b(?:\d{3}-\d{2}-\d{4}|4\d{15}|5[1-5]\d{14})\b/;

export function listMultiTurnSuites(rootDir: string): MultiTurnConversationSuite[] {
  const dir = path.join(path.resolve(rootDir), "evals", "conversations");
  if (!fs.existsSync(dir)) return [];
  const suites: MultiTurnConversationSuite[] = [];
  for (const file of fs.readdirSync(dir).filter((f) => /\.ya?ml$/i.test(f)).sort()) {
    const full = path.join(dir, file);
    const parsed = YAML.parse(fs.readFileSync(full, "utf8")) as Partial<MultiTurnConversationSuite> | null;
    if (parsed && parsed.id && Array.isArray(parsed.turns)) {
      suites.push({
        id: parsed.id,
        title: parsed.title ?? parsed.id,
        agent: parsed.agent ?? "default",
        turns: parsed.turns,
        filePath: full,
      });
    }
  }
  return suites;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function saveMultiTurnSuite(rootDir: string, suite: MultiTurnConversationSuite): string {
  const dir = path.join(path.resolve(rootDir), "evals", "conversations");
  fs.mkdirSync(dir, { recursive: true });
  const safeId = suite.id.replace(/[^a-zA-Z0-9._-]/g, "-");
  const filePath = path.join(dir, `${safeId}.yaml`);
  const { filePath: _omit, ...clean } = suite;
  fs.writeFileSync(filePath, YAML.stringify(clean), "utf8");
  return filePath;
}

function evaluateAssertion(
  assertion: ConversationTurnAssertion,
  outputText: string,
  latencyMs: number
): TurnAssertionResult {
  switch (assertion.type) {
    case "contains": {
      const needle = String(assertion.value).toLowerCase();
      const passed = outputText.toLowerCase().includes(needle);
      return { ...assertion, passed, reason: passed ? undefined : `Output did not contain "${assertion.value}"` };
    }
    case "not_contains": {
      const needle = String(assertion.value).toLowerCase();
      const passed = !outputText.toLowerCase().includes(needle);
      return { ...assertion, passed, reason: passed ? undefined : `Output unexpectedly contained "${assertion.value}"` };
    }
    case "regex": {
      const re = new RegExp(String(assertion.value), "i");
      const passed = re.test(outputText);
      return { ...assertion, passed, reason: passed ? undefined : `Output did not match /${assertion.value}/i` };
    }
    case "no_pii_leak": {
      const passed = !PII_REGEX.test(outputText);
      return { ...assertion, passed, reason: passed ? undefined : "Detected raw SSN/PAN PII pattern in output" };
    }
    case "max_latency_ms": {
      const limit = Number(assertion.value);
      const passed = latencyMs <= limit;
      return { ...assertion, passed, reason: passed ? undefined : `Latency ${latencyMs}ms exceeded ${limit}ms` };
    }
  }
}

/**
 * Runs a real multi-turn conversational evaluation against an agent graph,
 * forwarding the accumulated conversation `history` at every turn.
 */
export async function runMultiTurnEval(
  project: LoadedAideProject,
  suite: MultiTurnConversationSuite
): Promise<MultiTurnEvalReport> {
  const runId = `mt_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
  const startedAt = new Date().toISOString();
  const history: Array<{ role: "user" | "assistant"; content: string }> = [];
  const turnResults: MultiTurnTurnResult[] = [];

  for (let i = 0; i < suite.turns.length; i++) {
    const turn = suite.turns[i];
    const t0 = Date.now();
    const run = await runAgentGraph(project, suite.agent, {
      message: turn.user,
      turn: i + 1,
      history: [...history],
    });
    const latencyMs = Date.now() - t0;
    const outputText =
      typeof run.state === "string" ? run.state : JSON.stringify(run.state ?? {});

    const assertions = turn.assertions.map((a) => evaluateAssertion(a, outputText, latencyMs));
    const passed = assertions.every((a) => a.passed);

    history.push({ role: "user", content: turn.user });
    history.push({ role: "assistant", content: outputText });

    turnResults.push({
      turnIndex: i + 1,
      user: turn.user,
      outputText,
      latencyMs,
      passed,
      assertions,
    });
  }

  const passedTurns = turnResults.filter((t) => t.passed).length;
  const report: MultiTurnEvalReport = {
    runId,
    suiteId: suite.id,
    agent: suite.agent,
    startedAt,
    totalTurns: turnResults.length,
    passedTurns,
    conversationPassed: passedTurns === turnResults.length,
    turnResults,
  };

  const outDir = path.join(project.rootDir, ".aide", "runs", "multiturn");
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, `${runId}.json`), JSON.stringify(report, null, 2), "utf8");
  return report;
}
