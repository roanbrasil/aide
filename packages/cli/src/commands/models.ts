import fs from "node:fs";
import path from "node:path";
import {
  loadAideProject,
  resolveModelForAgent,
  completeCode,
  embedTexts,
  loadGatewayConfig,
  saveGatewayConfig,
  createDefaultGatewayConfig,
  resolveGatewayRoute,
  summarizeGatewayUsage,
  clearGatewayCache,
  getGatewayCacheStats,
  parseAutoMlCsv,
  runAutoMlSearch,
  exportWinningPipelineCode,
  saveAutoMlRun,
  inspectLocalHardware,
  probeLocalRuntimes,
  listOllamaModels,
  recommendLocalModels,
  benchmarkOllamaModel,
  listRegisteredModels,
  registerModelVersion,
  promoteModelVersion,
  compareModelVersions,
  generateServingManifest,
  scaffoldFineTuneJob,
  recordCostEntry,
  summarizeCostLedger,
  exportCostLedgerCsv,
  estimateModelCost,
  PORTABLE_SLM_CATALOG,
  inspectPortableSlmStatus,
  runPortableSlmChat,
  evaluateTestMockPrompt,
  saveMockCassetteEntry,
  replayMockCassette,
  captureDistillationExample,
  getDistillationStats,
  runModelArena,
  getArenaLeaderboard,
  routeModelRequest,
  estimateModelVram,
  runTabularAutoMl,
  listExperimentRuns,
  type FineTuneMethod,
  type ModelRegistryStage,
  type RegisteredModelVersion,
  type AutoMlTask,
  type GatewaySensitivity,
  testModel,
  listModels,
} from "@aide-ide/core";
import { NOT_HANDLED, type CommandContext } from "../context.js";

export async function runModelsCommand(ctx: CommandContext): Promise<unknown> {
  const { cmd, sub, arg3, positionals, flags, projectDir, asJson } = ctx;

  if (cmd === "models") {
    const project = loadAideProject(projectDir);
    if (sub === "list") {
      const models = project.manifest.models ?? [];
      if (asJson) {
        console.log(JSON.stringify(models, null, 2));
      } else {
        console.log(`Configured models (${models.length}):`);
        for (const m of models) {
          const caps = (m.capabilities ?? ["chat"]).join(",");
          console.log(`  - ${m.id} [${m.provider}] ${m.model} (role=${m.role ?? "default"}, caps=${caps})`);
        }
      }
      return;
    }
    if (sub === "test") {
      const model = resolveModelForAgent(project, { modelId: arg3 });
      const res = await testModel(project, model);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Model ${res.id}: ${res.ok ? "OK" : "FAILED"} — ${res.detail}`);
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (sub === "complete") {
      const prefix = typeof flags.prefix === "string" ? flags.prefix : arg3 ?? "";
      const suffix = typeof flags.suffix === "string" ? flags.suffix : undefined;
      const modelId = typeof flags.model === "string" ? flags.model : undefined;
      const res = await completeCode(project, { prefix, suffix }, { modelId });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.text);
      return;
    }
    if (sub === "embed") {
      const text = arg3 ?? "";
      if (!text) throw new Error("Usage: aide models embed <text> [--model <id>]");
      const modelId = typeof flags.model === "string" ? flags.model : undefined;
      const res = await embedTexts(project, [text], { modelId });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Embeddings (${res.model}): ${res.vectors.length} vector(s), ${res.dimensions} dims (${res.latencyMs}ms)`);
      return;
    }
    throw new Error("Usage: aide models list | test [id] | complete --prefix <p> | embed <text>");
  }

  if (cmd === "models" && (sub === "test" || sub === "list")) {
    const project = loadAideProject(projectDir);
    for (const model of project.manifest.models ?? []) {
      if (arg3 && model.id !== arg3) continue;
      if (sub === "list") {
        console.log(`${model.id}  ${model.provider}  ${model.model}`);
        const available = await listModels(project, model).catch((e: Error) => [`(unavailable: ${e.message})`]);
        for (const name of available) console.log(`    ${name}`);
        continue;
      }
      const res = await testModel(project, model);
      console.log(`[${res.ok ? "OK" : "FAIL"}] ${res.id} ${res.latencyMs ?? "-"}ms ${res.detail}`);
      if (!res.ok) process.exitCode = 1;
    }
    return;
  }

  if (cmd === "gateway") {
    const sub = positionals[1] ?? "config";
    const project = loadAideProject(projectDir);
    if (sub === "init") {
      const cfg = createDefaultGatewayConfig(project);
      const savedPath = saveGatewayConfig(project.rootDir, cfg);
      if (asJson) console.log(JSON.stringify({ savedPath, config: cfg }, null, 2));
      else console.log(`Initialized gateway config at ${savedPath} (${cfg.routes.length} routes).`);
      return;
    }
    if (sub === "config") {
      const cfg = loadGatewayConfig(project);
      if (asJson) console.log(JSON.stringify(cfg, null, 2));
      else {
        console.log(`Gateway routes (${cfg.routes.length}):`);
        for (const r of cfg.routes) {
          console.log(
            `  - ${r.id} (task=${r.taskType ?? "*"}, sensitivity=${r.sensitivity ?? "any"}): ${r.primary} -> [${(r.fallbacks ?? []).join(", ")}]`
          );
        }
        if (cfg.budgets) {
          console.log(
            `Budgets: run=$${cfg.budgets.perRunUsd ?? "-"} day=$${cfg.budgets.perDayUsd ?? "-"} project=$${cfg.budgets.perProjectUsd ?? "-"}`
          );
        }
      }
      return;
    }
    if (sub === "route") {
      const cfg = loadGatewayConfig(project);
      const taskType = typeof flags.task === "string" ? flags.task : "chat";
      const sensitivity = (typeof flags.sensitivity === "string" ? flags.sensitivity : "internal") as GatewaySensitivity;
      const inputChars = typeof flags.chars === "string" ? Number(flags.chars) : 0;
      const resolved = resolveGatewayRoute(project, cfg, { taskType, sensitivity, inputChars });
      if (asJson) console.log(JSON.stringify(resolved, null, 2));
      else {
        console.log(`Matched route: ${resolved.rule.id}`);
        console.log(`Candidates: ${resolved.candidates.map((m) => `${m.id} (${m.provider})`).join(" -> ") || "(none)"}`);
      }
      return;
    }
    if (sub === "usage") {
      const days = typeof flags.days === "string" ? Number(flags.days) : undefined;
      const summary = summarizeGatewayUsage(project.rootDir, days);
      if (asJson) console.log(JSON.stringify(summary, null, 2));
      else {
        console.log(
          `Gateway Usage: ${summary.totalCalls} calls | $${summary.totalCostUsd.toFixed(4)} | cacheHits=${summary.cacheHits} | fallbacks=${summary.fallbackCalls}`
        );
        for (const [modelId, m] of Object.entries(summary.byModel)) {
          console.log(`  model ${modelId}: ${m.calls} calls, $${m.costUsd.toFixed(4)} (${m.promptTokens}in/${m.completionTokens}out)`);
        }
      }
      return;
    }
    if (sub === "cache") {
      if (flags.clear) {
        const removed = clearGatewayCache(project.rootDir);
        if (asJson) console.log(JSON.stringify({ cleared: removed }, null, 2));
        else console.log(`Cleared ${removed} gateway cache entries.`);
      } else {
        const stats = getGatewayCacheStats(project.rootDir);
        if (asJson) console.log(JSON.stringify(stats, null, 2));
        else console.log(`Gateway cache: ${stats.entries} entries (${stats.bytes} bytes).`);
      }
      return;
    }
    throw new Error("Usage: aide gateway <config|init|route|usage|cache>");
  }

  if (cmd === "automl") {
    const sub = positionals[1] ?? "run";
    if (sub === "run") {
      const csvFile = positionals[2];
      const targetColumn = typeof flags.target === "string" ? flags.target : "";
      if (!csvFile || !targetColumn) {
        throw new Error("Usage: aide automl run <dataset.csv> --target <col> [--task classification|regression] [--group <col>] [--seed 42] [--export out.py]");
      }
      const absCsv = path.resolve(csvFile);
      const rows = parseAutoMlCsv(fs.readFileSync(absCsv, "utf8"));
      const task = (flags.task === "regression" ? "regression" : "classification") as AutoMlTask;
      const seed = typeof flags.seed === "string" ? Number(flags.seed) : 42;
      const timeBudgetMs = typeof flags.budget === "string" ? Number(flags.budget) : 5000;
      const groupColumn = typeof flags.group === "string" ? flags.group : undefined;
      const result = runAutoMlSearch({ rows, targetColumn, task, seed, timeBudgetMs, groupColumn });

      let exportedPath: string | undefined;
      if (typeof flags.export === "string") {
        const lang = flags.export.endsWith(".ts") ? "typescript" : "python";
        const code = exportWinningPipelineCode(result, lang);
        exportedPath = path.resolve(flags.export);
        fs.mkdirSync(path.dirname(exportedPath), { recursive: true });
        fs.writeFileSync(exportedPath, code, "utf8");
      }
      try {
        saveAutoMlRun(projectDir, result);
      } catch {
        // Optional when invoked outside an AIDE project
      }

      if (asJson) console.log(JSON.stringify({ result, exportedPath }, null, 2));
      else {
        console.log(`AutoML ${result.runId} (${result.task}, seed=${result.seed}, ${result.rowCount} rows):`);
        console.log(`  Winner: ${result.winner.algorithm} (score=${result.winner.primaryScore}, ${result.winner.trainingTimeMs}ms, ${result.winner.modelSizeBytes}B)`);
        console.log(`  Top features: ${result.featureImportance.slice(0, 3).map((f) => `${f.feature}=${(f.importance * 100).toFixed(1)}%`).join(", ")}`);
        if (result.fairness) {
          console.log(`  Fairness (${result.fairness.groupColumn}): DP gap=${result.fairness.demographicParityGap}, EO gap=${result.fairness.equalOpportunityGap}`);
        }
        if (exportedPath) console.log(`  Exported pipeline: ${exportedPath}`);
      }
      return;
    }
    throw new Error("Usage: aide automl run <dataset.csv> --target <col>");
  }

  if (cmd === "local-models") {
    const sub = positionals[1] ?? "status";
    const baseUrl = typeof flags.endpoint === "string" ? flags.endpoint : "http://127.0.0.1:11434";
    if (sub === "status") {
      const hw = inspectLocalHardware();
      const runtimes = await probeLocalRuntimes(baseUrl);
      let models: Awaited<ReturnType<typeof listOllamaModels>> = [];
      if (runtimes.find((r) => r.id === "ollama")?.running) {
        models = await listOllamaModels(baseUrl);
      }
      if (asJson) console.log(JSON.stringify({ hardware: hw, runtimes, models }, null, 2));
      else {
        console.log(`Hardware: ${hw.cpus} CPUs, ${hw.totalRamGb}GB RAM (${hw.freeRamGb}GB free)${hw.gpu ? `, GPU: ${hw.gpu.name} (${hw.gpu.vramMb}MB)` : ""}`);
        for (const r of runtimes) console.log(`  Runtime ${r.name}: installed=${r.installed} running=${r.running}`);
        console.log(`Installed Ollama models (${models.length}):`);
        for (const m of models) console.log(`  - ${m.name} (${m.sizeGb}GB${m.quantization ? ` · ${m.quantization}` : ""})`);
      }
      return;
    }
    if (sub === "recommend") {
      const recs = recommendLocalModels();
      if (asJson) console.log(JSON.stringify(recs, null, 2));
      else {
        for (const r of recs) console.log(`  [${r.fitsHardware ? "FITS" : "TIGHT"}] ${r.id} (${r.role}, >=${r.minRamGb}GB): ${r.pullCommand}`);
      }
      return;
    }
    if (sub === "benchmark") {
      const model = positionals[2];
      if (!model) throw new Error("Usage: aide local-models benchmark <modelName>");
      const res = await benchmarkOllamaModel(model, baseUrl);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Benchmark ${res.model}: ok=${res.ok} latency=${res.latencyMs}ms speed=${res.tokensPerSec} tok/s (${res.evalTokens} tokens)${res.error ? ` err=${res.error}` : ""}`);
      return;
    }
    throw new Error("Usage: aide local-models <status|recommend|benchmark <model>>");
  }

  if (cmd === "registry") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const items = listRegisteredModels(projectDir);
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`Registered Models (${items.length}):`);
        for (const m of items) console.log(`  - ${m.name}@${m.version} [${m.stage}] (${m.framework})${m.sha256 ? ` sha256=${m.sha256.slice(0, 12)}` : ""}`);
      }
      return;
    }
    if (sub === "register") {
      const name = positionals[2];
      const version = positionals[3];
      const framework = (typeof flags.framework === "string" ? flags.framework : "ollama") as RegisteredModelVersion["framework"];
      if (!name || !version) throw new Error("Usage: aide registry register <name> <version> [--framework ollama|onnx|pytorch|sklearn|vllm|gguf] [--artifact <path>]");
      const entry = registerModelVersion(projectDir, {
        name,
        version,
        framework,
        artifactPath: typeof flags.artifact === "string" ? flags.artifact : undefined,
      });
      console.log(asJson ? JSON.stringify(entry, null, 2) : `Registered ${entry.name}@${entry.version} [${entry.stage}]`);
      return;
    }
    if (sub === "promote") {
      const name = positionals[2];
      const version = positionals[3];
      const stage = (typeof flags.stage === "string" ? flags.stage : "staging") as ModelRegistryStage;
      const approver = typeof flags.approver === "string" ? flags.approver : "cli-user";
      if (!name || !version) throw new Error("Usage: aide registry promote <name> <version> --stage staging|production --approver <name>");
      const updated = promoteModelVersion(projectDir, name, version, stage, approver);
      console.log(asJson ? JSON.stringify(updated, null, 2) : `Promoted ${updated.name}@${updated.version} -> ${updated.stage} (by ${updated.promotedBy})`);
      return;
    }
    if (sub === "compare") {
      const name = positionals[2];
      const base = positionals[3];
      const cand = positionals[4];
      if (!name || !base || !cand) throw new Error("Usage: aide registry compare <name> <baseVersion> <candVersion>");
      const cmp = compareModelVersions(projectDir, name, base, cand);
      console.log(JSON.stringify(cmp, null, 2));
      return;
    }
    if (sub === "serve-config") {
      const name = positionals[2];
      const version = positionals[3];
      const found = listRegisteredModels(projectDir).find((m) => m.name === name && m.version === version);
      if (!found) throw new Error(`Model "${name}@${version}" not found.`);
      const cfg = generateServingManifest(found);
      console.log(asJson ? JSON.stringify(cfg, null, 2) : cfg.content);
      return;
    }
    throw new Error("Usage: aide registry <list|register|promote|compare|serve-config>");
  }

  if (cmd === "finetune") {
    const sub = positionals[1] ?? "scaffold";
    if (sub === "scaffold") {
      const baseModel = typeof flags.model === "string" ? flags.model : positionals[2];
      const datasetPath = typeof flags.dataset === "string" ? flags.dataset : positionals[3];
      if (!baseModel || !datasetPath) {
        throw new Error("Usage: aide finetune scaffold --model <baseModel> --dataset <sft.jsonl> [--method qlora|lora]");
      }
      const res = scaffoldFineTuneJob(projectDir, {
        jobId: typeof flags.id === "string" ? flags.id : undefined,
        baseModel,
        datasetPath,
        method: (typeof flags.method === "string" ? flags.method : "qlora") as FineTuneMethod,
        epochs: typeof flags.epochs === "string" ? Number(flags.epochs) : undefined,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else {
        console.log(`Fine-tuning job scaffolded (${res.jobId}, ${res.method.toUpperCase()}) -> ${res.outDir}`);
        console.log(`  Dataset audit: ${res.audit.validRows}/${res.audit.totalRows} valid rows, PII flagged=${res.audit.piiFlaggedRows}, ready=${res.audit.readyForTraining}`);
        console.log(`  Estimated VRAM: ${res.estimatedVramGb}GB (fits local GPU: ${res.fitsLocalGpu})`);
        console.log(`  Scripts: ${res.files.trainScriptPath}, ${res.files.axolotlConfigPath}, ${res.files.modelfilePath}`);
      }
      return;
    }
    throw new Error("Usage: aide finetune scaffold --model <baseModel> --dataset <sft.jsonl>");
  }

  if (cmd === "cost") {
    const sub = positionals[1] ?? "summary";
    if (sub === "summary") {
      const sum = summarizeCostLedger(projectDir);
      console.log(asJson ? JSON.stringify(sum, null, 2) : `Cost Ledger: ${sum.totalCalls} calls, ${sum.totalInputTokens + sum.totalOutputTokens} tokens, $${sum.totalCostUsd}`);
      return;
    }
    if (sub === "record") {
      const entry = recordCostEntry(projectDir, {
        agentId: typeof flags.agent === "string" ? flags.agent : "default",
        model: typeof flags.model === "string" ? flags.model : "local",
        inputTokens: Number(flags.in ?? 0),
        outputTokens: Number(flags.out ?? 0),
        costUsd: Number(flags.usd ?? 0),
      });
      console.log(JSON.stringify(entry, null, 2));
      return;
    }
    if (sub === "export-csv") {
      console.log(exportCostLedgerCsv(projectDir));
      return;
    }
    throw new Error("Usage: aide cost <summary|record|export-csv>");
  }

  if (cmd === "price") {
    const model = positionals[1] ?? "gpt-4o-mini";
    const inTok = Number(flags.in ?? 10000);
    const outTok = Number(flags.out ?? 2000);
    console.log(JSON.stringify(estimateModelCost(model, inTok, outTok), null, 2));
    return;
  }

  if (cmd === "slm") {
    const sub = positionals[1] ?? "status";
    if (sub === "catalog") {
      console.log(JSON.stringify(PORTABLE_SLM_CATALOG, null, 2));
      return;
    }
    if (sub === "status") {
      console.log(JSON.stringify(await inspectPortableSlmStatus(), null, 2));
      return;
    }
    if (sub === "chat") {
      const prompt = positionals.slice(2).join(" ");
      if (!prompt) throw new Error('Usage: aide slm chat "<prompt>" [--model qwen2.5-coder:0.5b]');
      const res = await runPortableSlmChat(prompt, {
        model: typeof flags.model === "string" ? flags.model : undefined,
      });
      console.log(asJson ? JSON.stringify(res, null, 2) : `[${res.model} · ${res.latencyMs}ms]\n${res.content}`);
      return;
    }
    throw new Error("Usage: aide slm <catalog|status|chat>");
  }

  if (cmd === "mock-plugin") {
    const sub = positionals[1] ?? "respond";
    if (sub === "respond") {
      const prompt = positionals.slice(2).join(" ");
      if (!prompt) throw new Error('Usage: aide mock-plugin respond "<prompt>" [--rule "pattern=>reply"]');
      const ruleRaw = typeof flags.rule === "string" ? flags.rule : "";
      const rules = ruleRaw.includes("=>")
        ? [{ id: "cli-rule", match: ruleRaw.split("=>")[0].trim(), response: ruleRaw.split("=>").slice(1).join("=>").trim() }]
        : [];
      console.log(JSON.stringify(evaluateTestMockPrompt(prompt, rules), null, 2));
      return;
    }
    if (sub === "record") {
      const cassette = positionals[2] ?? "default";
      const prompt = typeof flags.prompt === "string" ? flags.prompt : "";
      const response = typeof flags.response === "string" ? flags.response : "";
      if (!prompt || !response) throw new Error('Usage: aide mock-plugin record <name> --prompt "..." --response "..."');
      console.log(JSON.stringify(saveMockCassetteEntry(projectDir, cassette, prompt, response), null, 2));
      return;
    }
    if (sub === "replay") {
      const cassette = positionals[2] ?? "default";
      const prompt = positionals.slice(3).join(" ");
      console.log(JSON.stringify(replayMockCassette(projectDir, cassette, prompt), null, 2));
      return;
    }
    throw new Error("Usage: aide mock-plugin <respond|record|replay>");
  }

  if (cmd === "distill") {
    const sub = positionals[1] ?? "stats";
    if (sub === "stats") {
      console.log(JSON.stringify(getDistillationStats(projectDir), null, 2));
      return;
    }
    if (sub === "capture") {
      const instruction = typeof flags.instruction === "string" ? flags.instruction : "";
      const output = typeof flags.output === "string" ? flags.output : "";
      const sourceDriver = typeof flags.driver === "string" ? flags.driver : "claude";
      if (!instruction || !output) throw new Error('Usage: aide distill capture --instruction "..." --output "..." [--driver claude]');
      console.log(JSON.stringify(captureDistillationExample(projectDir, { instruction, output, sourceDriver }), null, 2));
      return;
    }
    throw new Error("Usage: aide distill <stats|capture>");
  }

  if (cmd === "arena") {
    const sub = positionals[1] ?? "leaderboard";
    if (sub === "leaderboard") {
      console.log(JSON.stringify(getArenaLeaderboard(projectDir), null, 2));
      return;
    }
    if (sub === "run") {
      const prompt = positionals.slice(2).join(" ").trim();
      const models = typeof flags.models === "string" ? flags.models.split(",").map((s) => s.trim()).filter(Boolean) : ["aide-slm:latest"];
      if (!prompt) throw new Error('Usage: aide arena run "<prompt>" [--models aide-slm:latest,qwen2.5-coder:7b]');
      console.log(JSON.stringify(await runModelArena(projectDir, { prompt, models }), null, 2));
      return;
    }
    throw new Error("Usage: aide arena <leaderboard | run \"<prompt>\" [--models m1,m2]>");
  }

  if (cmd === "route") {
    const prompt = positionals.slice(1).join(" ").trim();
    if (!prompt) throw new Error('Usage: aide route "<prompt>" [--local] [--complexity trivial|standard|deep]');
    console.log(
      JSON.stringify(
        routeModelRequest({
          prompt,
          requireLocal: Boolean(flags.local),
          complexity: flags.complexity as "trivial" | "standard" | "deep" | undefined,
        }),
        null,
        2
      )
    );
    return;
  }

  if (cmd === "vram") {
    const paramsBillions = Number(positionals[1] ?? 7);
    const quant = (typeof flags.quant === "string" ? flags.quant : "Q4_K_M") as "FP16" | "Q8_0" | "Q4_K_M" | "Q4_0";
    const gpuVramGb = typeof flags.gpu === "string" ? Number(flags.gpu) : 10;
    const contextLength = typeof flags.ctx === "string" ? Number(flags.ctx) : 8192;
    console.log(JSON.stringify(estimateModelVram({ paramsBillions, quantization: quant, gpuVramGb, contextLength }), null, 2));
    return;
  }

  if (cmd === "experiments") {
    console.log(JSON.stringify(listExperimentRuns(projectDir), null, 2));
    return;
  }

  if (cmd === "automl" && positionals[1]) {
    const labelColumn = typeof flags.label === "string" ? flags.label : undefined;
    console.log(JSON.stringify(runTabularAutoMl({ csvPath: path.resolve(positionals[1]), labelColumn }), null, 2));
    return;
  }

  return NOT_HANDLED;
}
