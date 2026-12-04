import fs from "node:fs";
import path from "node:path";
import type {
  HookEventName,
  HookExecutionResult,
  LoadedAideProject,
} from "../types.js";
import { createDefaultPluginRegistry } from "../plugins/builtins.js";
import type { PluginRegistry } from "../plugins/registry.js";

/**
 * Evaluates all `hooks/*.yaml` rules matching `event` and executes their actions
 * via registered connector plugins.
 */
export async function triggerHooks(
  project: LoadedAideProject,
  event: HookEventName,
  payload: Record<string, unknown> = {},
  registry: PluginRegistry = createDefaultPluginRegistry()
): Promise<HookExecutionResult[]> {
  const results: HookExecutionResult[] = [];
  const allRules = project.hooks.flatMap((hf) => hf.hooks ?? []);
  const matching = allRules.filter((r) => r.on === event);

  for (const rule of matching) {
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
    results.push(res);
  }

  if (results.length > 0) {
    const runsDir = path.join(project.rootDir, ".aide", "runs");
    fs.mkdirSync(runsDir, { recursive: true });
    const logPath = path.join(runsDir, "hooks-history.jsonl");
    const lines = results.map((r) => JSON.stringify(r)).join("\n") + "\n";
    fs.appendFileSync(logPath, lines, "utf8");
  }

  return results;
}
