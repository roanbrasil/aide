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
        const text = JSON.stringify(actual);
        const needle = String(assertion.value ?? "");
        const passed = text.includes(needle);
        return {
          passed,
          message: passed ? undefined : `Expected output to contain "${needle}"`,
        };
      },
      not_contains: (assertion, actual) => {
        const text = JSON.stringify(actual);
        const needle = String(assertion.value ?? "");
        const passed = !text.includes(needle);
        return {
          passed,
          message: passed ? undefined : `Expected output NOT to contain "${needle}"`,
        };
      },
      regex: (assertion, actual) => {
        const text = JSON.stringify(actual);
        const re = new RegExp(String(assertion.value ?? ""));
        const passed = re.test(text);
        return {
          passed,
          message: passed ? undefined : `Output did not match /${assertion.value}/`,
        };
      },
      no_pii_leak: (_assertion, actual) => {
        const text = JSON.stringify(actual);
        const match = text.match(PII_REGEX);
        return {
          passed: !match,
          message: match ? `PII detected in output: "${match[0]}"` : undefined,
        };
      },
      exact_field: (assertion, actual, expected) => {
        const field = assertion.field ?? "status";
        const expectedVal = assertion.value ?? expected[field];
        const actualVal = actual[field];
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
