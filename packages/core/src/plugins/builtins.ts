import { Ajv } from "ajv";
import { productPlugins } from "./products.js";
import { pluginPackPlugins } from "./plugin-pack.js";
import type { AidePlugin, HookExecutionResult } from "../types.js";
import { PluginRegistry } from "./registry.js";
import { localModelProviderPlugin, cloudModelProviderPlugin } from "../models/providers.js";
import { coreContextPlugin } from "../context/index.js";
import { lifecycleToolsPlugin } from "../assistant/lifecycle-tools.js";
import { boardToolsPlugin } from "../assistant/board.js";
import { coreMcpPlugin } from "../mcp/client.js";
import { coreCompletionPlugin } from "../completion/engine.js";
import { coreEventBusPlugin } from "../events/bus.js";

const PII_REGEX =
  /\b(?:\d{3}-\d{2}-\d{4}|\d{3}\.\d{3}\.\d{3}-\d{2}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/;

const evalAjv = new Ajv({ allErrors: true, strict: false });

function extractValuesText(val: unknown): string {
  if (val === null || val === undefined) return "";
  if (typeof val === "string") return val;
  if (typeof val === "number" || typeof val === "boolean") return String(val);
  if (Array.isArray(val)) return val.map(extractValuesText).join(" ");
  if (typeof val === "object") {
    return Object.entries(val as Record<string, unknown>)
      .filter(([k]) => !k.startsWith("_"))
      .map(([, v]) => extractValuesText(v))
      .join(" ");
  }
  return "";
}

function getScopedValue(actual: Record<string, unknown>, field?: string): unknown {
  if (!field) return actual;
  const parts = field.split(".");
  let cur: unknown = actual;
  for (const part of parts) {
    if (cur && typeof cur === "object" && part in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

function tokenize(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9áéíóúâêôãõç\s]/gi, " ")
      .split(/\s+/)
      .filter((t) => t.length > 1)
  );
}

function tokenJaccard(a: string, b: string): number {
  const sa = tokenize(a);
  const sb = tokenize(b);
  if (sa.size === 0 && sb.size === 0) return 1;
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

export const builtinPlugins: AidePlugin[] = [
  {
    id: "@aide-ide/plugin-discover",
    name: "AIDE Discover",
    version: "0.1.0",
    description: "Living map of client systems, datasets, and IAM permissions",
    lifecyclePhase: "discover",
  },
  {
    id: "@aide-ide/plugin-build",
    name: "AIDE Build",
    version: "0.1.0",
    description: "Bidirectional Agent Graph canvas <-> code sync & n8n-style flows",
    lifecyclePhase: "build",
  },
  {
    id: "@aide-ide/plugin-evaluate",
    name: "AIDE Evaluate",
    version: "0.1.0",
    description: "Built-in eval assertions and dataset regression runner",
    lifecyclePhase: "evaluate",
    evaluators: {
      contains: (assertion, actual) => {
        const target = getScopedValue(actual, assertion.field);
        const text = extractValuesText(target);
        const needle = String(assertion.value ?? "");
        const passed = text.includes(needle);
        return {
          passed,
          message: passed ? undefined : `Expected ${assertion.field ?? "output"} values to contain "${needle}"`,
        };
      },
      not_contains: (assertion, actual) => {
        const target = getScopedValue(actual, assertion.field);
        const text = extractValuesText(target);
        const needle = String(assertion.value ?? "");
        const passed = !text.includes(needle);
        return {
          passed,
          message: passed ? undefined : `Expected ${assertion.field ?? "output"} values NOT to contain "${needle}"`,
        };
      },
      regex: (assertion, actual) => {
        const target = getScopedValue(actual, assertion.field);
        const text = extractValuesText(target);
        let re: RegExp;
        try {
          re = new RegExp(String(assertion.value ?? ""));
        } catch (err) {
          return {
            passed: false,
            message: `Invalid regex /${assertion.value}/: ${(err as Error).message}`,
          };
        }
        const passed = re.test(text);
        return {
          passed,
          message: passed ? undefined : `${assertion.field ?? "Output"} did not match /${assertion.value}/`,
        };
      },
      json_contract: (assertion, actual) => {
        const contracts = (actual._contracts ?? {}) as Record<string, Record<string, unknown>>;
        const contractId = assertion.contract;
        if (!contractId) {
          return { passed: false, message: `json_contract assertion "${assertion.id}" is missing "contract" id` };
        }
        const schema = contracts[contractId];
        if (!schema) {
          return { passed: false, message: `Data contract "${contractId}" not found in contracts/` };
        }
        const subject = getScopedValue(actual, assertion.field);
        const cleanSubject =
          subject && typeof subject === "object" && !Array.isArray(subject) && !assertion.field
            ? Object.fromEntries(
                Object.entries(subject as Record<string, unknown>).filter(
                  ([k]) => !k.startsWith("_") && k !== "tools_called"
                )
              )
            : subject;
        try {
          const validate = evalAjv.compile(schema);
          const passed = Boolean(validate(cleanSubject));
          return {
            passed,
            message: passed
              ? undefined
              : `Contract "${contractId}" failed: ${(validate.errors ?? [])
                  .map((e) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`)
                  .join("; ")}`,
          };
        } catch (err) {
          return {
            passed: false,
            message: `Failed to compile contract "${contractId}": ${(err as Error).message}`,
          };
        }
      },
      no_pii_leak: (assertion, actual) => {
        const text = extractValuesText(getScopedValue(actual, assertion.field));
        const match = text.match(PII_REGEX);
        return {
          passed: !match,
          message: match ? `PII detected in output: "${match[0]}"` : undefined,
        };
      },
      exact_field: (assertion, actual, expected) => {
        const field = assertion.field ?? "status";
        const expectedVal = assertion.value ?? expected[field];
        const actualVal = getScopedValue(actual, field);
        const passed = actualVal === expectedVal;
        return {
          passed,
          message: passed
            ? undefined
            : `Field "${field}" expected ${JSON.stringify(expectedVal)}, got ${JSON.stringify(actualVal)}`,
        };
      },
      tool_called: (assertion, actual) => {
        const tools = Array.isArray(actual.tools_called) ? actual.tools_called : [];
        const target = String(assertion.value ?? "");
        const passed = tools.includes(target);
        return {
          passed,
          message: passed ? undefined : `Expected tool "${target}" to be called`,
        };
      },
      tool_args: (assertion, actual) => {
        const toolName = String(assertion.value ?? "");
        const expectedArgs = assertion.args ?? {};
        const calls = Array.isArray(actual._tool_calls)
          ? (actual._tool_calls as Array<{ name: string; args?: Record<string, unknown> }>)
          : [];
        const matched = calls.find(
          (c) =>
            c.name === toolName &&
            Object.entries(expectedArgs).every(([k, v]) => c.args?.[k] === v)
        );
        return {
          passed: Boolean(matched),
          message: matched
            ? undefined
            : `Tool "${toolName}" was not called with args matching ${JSON.stringify(expectedArgs)}`,
        };
      },
      trajectory: (assertion, actual) => {
        const expectedSeq = Array.isArray(assertion.value) ? assertion.value.map(String) : [];
        const actualSeq = Array.isArray(actual._trajectory)
          ? (actual._trajectory as unknown[]).map(String)
          : [];
        // Subsequence match in order
        let cursor = 0;
        for (const step of actualSeq) {
          if (cursor < expectedSeq.length && step === expectedSeq[cursor]) cursor++;
        }
        const passed = cursor === expectedSeq.length;
        return {
          passed,
          message: passed
            ? undefined
            : `Trajectory [${actualSeq.join(" -> ")}] did not follow expected sequence [${expectedSeq.join(" -> ")}]`,
        };
      },
      semantic_similarity: (assertion, actual, expected) => {
        const field = assertion.field;
        const actualText = extractValuesText(getScopedValue(actual, field));
        const expectedText =
          assertion.value !== undefined
            ? String(assertion.value)
            : extractValuesText(field ? expected[field] : expected);
        const minScore = assertion.minScore ?? 0.5;
        const score = tokenJaccard(actualText, expectedText);
        const passed = score >= minScore;
        return {
          passed,
          message: passed
            ? undefined
            : `Semantic similarity ${score.toFixed(2)} below threshold ${minScore.toFixed(2)}`,
        };
      },
      latency_ms: (assertion, actual) => {
        const maxMs = assertion.maxMs ?? 2000;
        const actualMs = Number(actual._latencyMs ?? 0);
        const passed = actualMs <= maxMs;
        return {
          passed,
          message: passed ? undefined : `Latency ${actualMs}ms exceeded max ${maxMs}ms`,
        };
      },
    },
  },
  {
    id: "@aide-ide/plugin-harden",
    name: "AIDE Harden",
    version: "0.1.0",
    description: "Testable guardrails, PII policies, and data contract enforcement",
    lifecyclePhase: "harden",
  },
  {
    id: "@aide-ide/plugin-deploy",
    name: "AIDE Deploy",
    version: "0.1.0",
    description: "Air-gapped VPC and Kubernetes release packager with quality gates",
    lifecyclePhase: "deploy",
  },
  {
    id: "@aide-ide/plugin-operate",
    name: "AIDE Operate",
    version: "0.1.0",
    description: "Traces, cost telemetry, and incident feedback loops inside the IDE",
    lifecyclePhase: "operate",
  },
  {
    id: "@aide-ide/plugin-connectors",
    name: "AIDE Core Connectors (Jira, Slack, Git, Webhook)",
    version: "0.1.0",
    description: "Event -> Action hook connectors with offline/air-gap simulation fallback",
    hookActions: {
      "jira.create_ticket": (rule, payload, ctx): HookExecutionResult => {
        const prefix = ctx.project.manifest.client?.ticketPrefix ?? "FDE";
        const ticketId = `${prefix}-${Math.floor(100 + Math.random() * 900)}`;
        const summary = String(
          rule.action.params?.summary ??
            payload.summary ??
            `AIDE Alert: ${rule.on} (${payload.suiteId ?? payload.node ?? "agent"})`
        );
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "simulated",
          message: `Created Jira ticket ${ticketId}: ${summary}`,
          artifact: {
            ticketId,
            summary,
            project: prefix,
            node: payload.node ?? null,
            failedCount: payload.failed ?? null,
          },
          timestamp: new Date().toISOString(),
        };
      },
      "jira.close_ticket": (rule, payload): HookExecutionResult => {
        const ticketId = String(payload.ticketId ?? rule.action.params?.ticketId ?? "FDE-142");
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "simulated",
          message: `Closed Jira ticket ${ticketId} after deployment approval`,
          artifact: { ticketId, status: "Done" },
          timestamp: new Date().toISOString(),
        };
      },
      "slack.notify": (rule, payload): HookExecutionResult => {
        const channel = String(rule.action.params?.channel ?? "#fde-alerts");
        return {
          hookId: rule.id,
          event: rule.on,
          actionType: rule.action.type,
          status: "simulated",
          message: `Posted notification to Slack ${channel} for ${rule.on}`,
          artifact: { channel, payload },
          timestamp: new Date().toISOString(),
        };
      },
      "aide.run_evals": (rule): HookExecutionResult => ({
        hookId: rule.id,
        event: rule.on,
        actionType: rule.action.type,
        status: "executed",
        message: `Triggered AIDE eval suite run via hook "${rule.id}"`,
        timestamp: new Date().toISOString(),
      }),
      "webhook.post": (rule, payload): HookExecutionResult => ({
        hookId: rule.id,
        event: rule.on,
        actionType: rule.action.type,
        status: "simulated",
        message: `Dispatched webhook for ${rule.on} (air-gap safe local mode)`,
        artifact: { payload },
        timestamp: new Date().toISOString(),
      }),
      log: (rule, payload): HookExecutionResult => ({
        hookId: rule.id,
        event: rule.on,
        actionType: rule.action.type,
        status: "executed",
        message: `Logged event ${rule.on}: ${JSON.stringify(payload)}`,
        timestamp: new Date().toISOString(),
      }),
    },
  },
];

export function createDefaultPluginRegistry(): PluginRegistry {
  const registry = new PluginRegistry();
  for (const plugin of builtinPlugins) {
    registry.register(plugin);
  }
  registry.register(localModelProviderPlugin);
  registry.register(cloudModelProviderPlugin);
  registry.register(coreContextPlugin);
  registry.register(lifecycleToolsPlugin);
  registry.register(boardToolsPlugin);
  registry.register(coreMcpPlugin);
  registry.register(coreCompletionPlugin);
  registry.register(coreEventBusPlugin);
  for (const plugin of productPlugins()) registry.register(plugin);
  for (const plugin of pluginPackPlugins()) registry.register(plugin);
  return registry;
}
