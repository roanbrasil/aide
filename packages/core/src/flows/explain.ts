import fs from "node:fs";
import path from "node:path";
import { chat } from "../models/client.js";
import type { FlowRunResult, LoadedAideProject } from "../types.js";

const hints = {
  waiting: "Inspect the approval request. Decide it before resuming the flow.",
  review: "Review did not authorize continuation. Inspect the recorded decision.",
  executor: "Register a synchronous executor for the action or use explicit simulation.",
  action: "Inspect the failed step locally and check the executor before any retry.",
  limit: "Execution stopped without a recorded step error. Check the 50-step limit.",
  completed: "The run completed without a recorded failure.",
};

/** Only fixed diagnostic categories and numeric positions may leave the project. */
export async function explainFlow(project: LoadedAideProject, runId: string, modelId?: string) {
  if (!/^flow_\d+_[a-f0-9]+$/.test(runId)) throw new Error("Invalid flow run ID");
  const file = path.join(project.rootDir, ".aide", "runs", runId + ".json");
  const run: FlowRunResult = JSON.parse(fs.readFileSync(file, "utf8"));
  if (run.runId !== runId || !Array.isArray(run.steps)) throw new Error("Invalid flow trace");
  const index = run.steps.findIndex(s => s.status === "error");
  const step = run.steps[index];
  const cause = step?.type === "human_approval" ? "review"
    : step?.error === "No action executor configured" ? "executor"
    : step ? "action" : run.status === "waiting_approval" ? "waiting"
    : run.status === "completed" ? "completed" : "limit";
  const summary = { cause, step: index < 0 ? null : index + 1, steps: run.steps.length, hint: hints[cause] };
  if (!modelId) return { ...summary, advice: null };
  const model = project.manifest.models?.find(m => m.id === modelId);
  if (!model) throw new Error("Unknown diagnostic model");
  try {
    const result = await chat(project, model, [
      { role: "system", content: "Explain this flow diagnostic briefly. Suggest one safe verification. Never claim actions were executed or approvals granted." },
      { role: "user", content: JSON.stringify(summary) },
    ]);
    return { ...summary, advice: result.content.trim() || null };
  } catch {
    return { ...summary, advice: null, warning: "Model unavailable. Showing local diagnostics." };
  }
}
