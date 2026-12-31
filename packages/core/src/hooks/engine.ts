import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {
  HookEventName,
  HookExecutionResult,
  HookRule,
  LoadedAideProject,
} from "../types.js";
import { runEvalSuite } from "../evals/runner.js";
import { createDefaultPluginRegistry } from "../plugins/builtins.js";
import type { PluginRegistry } from "../plugins/registry.js";

const OUTBOX_REL = path.join(".aide", "hooks-outbox.jsonl");
const DEDUP_REL = path.join(".aide", "hooks-dedup.json");

export interface HookTriggerOptions {
  dryRun?: boolean;
  deduplicate?: boolean;
  outboxOnClosedNetwork?: boolean;
}

export interface HookOutboxEntry {
  id: string;
  hookId: string;
  event: HookEventName;
  actionType: string;
  dedupKey: string;
  payload: Record<string, unknown>;
  reason: string;
  queuedAt: string;
}

function getByPath(obj: Record<string, unknown>, dotPath: string): unknown {
  return dotPath.split(".").reduce<unknown>((acc, key) => {
    if (acc && typeof acc === "object" && key in (acc as Record<string, unknown>)) {
      return (acc as Record<string, unknown>)[key];
    }
    return undefined;
  }, obj);
}

/**
 * Evaluates a hook rule's `when:` filter against the event payload.
 * Supports exact values, dot-paths, and operator objects: `{ ">": 0 }`, `{ "==": "high" }`, `{ "in": ["a", "b"] }`.
 */
export function matchesHookWhen(
  when: Record<string, unknown> | undefined,
  payload: Record<string, unknown>
): boolean {
  if (!when || Object.keys(when).length === 0) return true;
  for (const [key, expected] of Object.entries(when)) {
    const actual = getByPath(payload, key);
    if (expected && typeof expected === "object" && !Array.isArray(expected)) {
      const ops = expected as Record<string, unknown>;
      for (const [op, rhs] of Object.entries(ops)) {
        if (op === "==" && String(actual) !== String(rhs)) return false;
        if (op === "!=" && String(actual) === String(rhs)) return false;
        if (op === ">" && !(Number(actual) > Number(rhs))) return false;
        if (op === ">=" && !(Number(actual) >= Number(rhs))) return false;
        if (op === "<" && !(Number(actual) < Number(rhs))) return false;
        if (op === "<=" && !(Number(actual) <= Number(rhs))) return false;
        if (op === "in" && (!Array.isArray(rhs) || !rhs.includes(actual))) return false;
      }
    } else if (actual !== expected) {
      return false;
    }
  }
  return true;
}

function computeDedupKey(rule: HookRule, event: HookEventName, payload: Record<string, unknown>): string {
  const material = JSON.stringify({
    hookId: rule.id,
    event,
    actionType: rule.action.type,
    suiteId: payload.suiteId ?? null,
    node: payload.node ?? null,
    ruleId: payload.ruleId ?? null,
    targetId: payload.targetId ?? null,
  });
  return crypto.createHash("sha256").update(material).digest("hex").slice(0, 16);
}

function loadDedupMap(rootDir: string): Record<string, { ticketId?: string; timestamp: string }> {
  const file = path.join(rootDir, DEDUP_REL);
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, { ticketId?: string; timestamp: string }>;
  } catch {
    return {};
  }
}

function saveDedupMap(rootDir: string, map: Record<string, { ticketId?: string; timestamp: string }>): void {
  const file = path.join(rootDir, DEDUP_REL);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(map, null, 2), "utf8");
}

function appendOutbox(rootDir: string, entry: HookOutboxEntry): void {
  const file = path.join(rootDir, OUTBOX_REL);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(entry)}\n`, "utf8");
}

export function loadHooksOutbox(rootDir: string): HookOutboxEntry[] {
  const file = path.join(rootDir, OUTBOX_REL);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l) as HookOutboxEntry);
}

/**
 * Dispatches a JSON webhook with optional HMAC-SHA256 signature (`X-AIDE-Signature`).
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export async function dispatchWebhookJson(
  url: string,
  payload: Record<string, unknown>,
  options: { secret?: string; timeoutMs?: number } = {}
): Promise<{ ok: boolean; status: number; body: string }> {
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (options.secret) {
    const sig = crypto.createHmac("sha256", options.secret).update(body).digest("hex");
    headers["X-AIDE-Signature"] = `sha256=${sig}`;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 8000);
  try {
    const res = await fetch(url, { method: "POST", headers, body, signal: controller.signal });
    const text = await res.text();
    return { ok: res.ok, status: res.status, body: text };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Installs an executable Git hook script (e.g. `pre-push` or `pre-commit`) inside `.git/hooks/`.
 */
export function installGitHook(
  rootDir: string,
  hookName: "pre-commit" | "pre-push" = "pre-push",
  command = "aide policy check && aide validate"
): string {
  const hooksDir = path.join(rootDir, ".git", "hooks");
  if (!fs.existsSync(path.join(rootDir, ".git"))) {
    throw new Error(`Not a Git repository: ${rootDir}`);
  }
  fs.mkdirSync(hooksDir, { recursive: true });
  const hookPath = path.join(hooksDir, hookName);
  const script = `#!/usr/bin/env bash\nset -euo pipefail\n# Managed by AIDE\n${command}\n`;
  fs.writeFileSync(hookPath, script, { encoding: "utf8", mode: 0o755 });
  return hookPath;
}

/**
 * Evaluates all `hooks/*.yaml` rules matching `event` and `when:` filters, deduplicates
 * ticket-creating hooks, executes `aide.run_evals` for real, and queues external connectors
 * into `.aide/hooks-outbox.jsonl` when `network.mode === "closed"` or `dryRun: true`.
 */
export async function triggerHooks(
  project: LoadedAideProject,
  event: HookEventName,
  payload: Record<string, unknown> = {},
  registry: PluginRegistry = createDefaultPluginRegistry(),
  options: HookTriggerOptions = {}
): Promise<HookExecutionResult[]> {
  const results: HookExecutionResult[] = [];
  const allRules = project.hooks.flatMap((hf) => hf.hooks ?? []);
  const matching = allRules.filter((r) => r.on === event && matchesHookWhen(r.when, payload));
  const isNetworkClosed = (project.manifest.network?.mode ?? "closed") === "closed";
  const dedupEnabled = options.deduplicate !== false;
  const dedupMap = dedupEnabled ? loadDedupMap(project.rootDir) : {};
  let dedupDirty = false;

  for (const rule of matching) {
    const dedupKey = computeDedupKey(rule, event, payload);
    const isTicketAction = rule.action.type === "jira.create_ticket";

    if (dedupEnabled && isTicketAction && dedupMap[dedupKey]) {
      results.push({
        hookId: rule.id,
        event,
        actionType: rule.action.type,
        status: "executed",
        message: `Skipped duplicate ticket (dedupKey=${dedupKey}, existing=${dedupMap[dedupKey].ticketId ?? "queued"})`,
        artifact: { deduplicated: true, dedupKey, existing: dedupMap[dedupKey] },
        timestamp: new Date().toISOString(),
      });
      continue;
    }

    // Real execution for aide.run_evals
    if (rule.action.type === "aide.run_evals" && project.evals.length > 0 && !options.dryRun) {
      const suiteId = typeof rule.action.params?.suiteId === "string" ? rule.action.params.suiteId : undefined;
      const evalRes = await runEvalSuite(project, suiteId, registry);
      results.push({
        hookId: rule.id,
        event,
        actionType: rule.action.type,
        status: evalRes.status === "passed" ? "executed" : "failed",
        message: `Executed eval suite "${evalRes.suiteId}": ${evalRes.passed}/${evalRes.total} passed`,
        artifact: { runId: evalRes.runId, suiteId: evalRes.suiteId, passRate: evalRes.passRate },
        timestamp: new Date().toISOString(),
      });
      continue;
    }

    // Offline outbox for external connectors when dryRun or network.mode === "closed"
    const isExternal =
      rule.action.type === "webhook.post" ||
      rule.action.type === "slack.notify" ||
      rule.action.type === "jira.create_ticket" ||
      rule.action.type === "jira.close_ticket";

    if (isExternal && (options.dryRun || (isNetworkClosed && options.outboxOnClosedNetwork !== false))) {
      const entryId = `out_${dedupKey.slice(0, 8)}_${Date.now()}`;
      const reason = options.dryRun ? "dry-run" : "network-closed";
      appendOutbox(project.rootDir, {
        id: entryId,
        hookId: rule.id,
        event,
        actionType: rule.action.type,
        dedupKey,
        payload,
        reason,
        queuedAt: new Date().toISOString(),
      });
      if (isTicketAction && dedupEnabled) {
        dedupMap[dedupKey] = { ticketId: entryId, timestamp: new Date().toISOString() };
        dedupDirty = true;
      }
      results.push({
        hookId: rule.id,
        event,
        actionType: rule.action.type,
        status: "simulated",
        message: `Queued "${rule.action.type}" in offline outbox (${entryId}, reason=${reason})`,
        artifact: { outboxId: entryId, dedupKey, reason },
        timestamp: new Date().toISOString(),
      });
      continue;
    }

    const handler = registry.getHookAction(rule.action.type);
    if (!handler) {
      results.push({
        hookId: rule.id,
        event,
        actionType: rule.action.type,
        status: "failed",
        message: `No plugin registered for hook action "${rule.action.type}"`,
        timestamp: new Date().toISOString(),
      });
      continue;
    }

    const res = await handler(rule, payload, { project });
    if (isTicketAction && dedupEnabled && res.status !== "failed") {
      const ticketId =
        res.artifact && typeof res.artifact.ticketId === "string"
          ? res.artifact.ticketId
          : dedupKey;
      dedupMap[dedupKey] = { ticketId, timestamp: new Date().toISOString() };
      dedupDirty = true;
    }
    results.push(res);
  }

  if (dedupDirty) saveDedupMap(project.rootDir, dedupMap);

  if (results.length > 0) {
    const runsDir = path.join(project.rootDir, ".aide", "runs");
    fs.mkdirSync(runsDir, { recursive: true });
    const logPath = path.join(runsDir, "hooks-history.jsonl");
    const lines = results.map((r) => JSON.stringify(r)).join("\n") + "\n";
    fs.appendFileSync(logPath, lines, "utf8");
  }

  return results;
}
