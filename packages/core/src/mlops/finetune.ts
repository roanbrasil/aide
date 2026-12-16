import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import YAML from "yaml";
import { inspectLocalHardware } from "../models/manager.js";

export type FineTuneMethod = "lora" | "qlora" | "dpo" | "distill";

export interface SftExample {
  instruction: string;
  input?: string;
  output: string;
}

export interface FineTuneDatasetAudit {
  totalRows: number;
  validRows: number;
  duplicateRows: number;
  emptyRows: number;
  piiFlaggedRows: number;
  avgOutputChars: number;
  readyForTraining: boolean;
  warnings: string[];
}

export interface FineTuneJobSpec {
  jobId: string;
  baseModel: string;
  method: FineTuneMethod;
  datasetPath: string;
  outDir: string;
  loraRank: number;
  loraAlpha: number;
  epochs: number;
  learningRate: number;
  batchSize: number;
  estimatedVramGb: number;
  fitsLocalGpu: boolean;
  files: {
    trainScriptPath: string;
    axolotlConfigPath: string;
    modelfilePath: string;
    datasetAuditPath: string;
  };
  audit: FineTuneDatasetAudit;
}

const PII_REGEX = /\b(?:\d{3}-\d{2}-\d{4}|4\d{15}|5[1-5]\d{14}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/;

export function parseSftJsonl(raw: string): SftExample[] {
  const rows: SftExample[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const obj = JSON.parse(trimmed) as Record<string, unknown>;
    if (Array.isArray(obj.messages)) {
      const msgs = obj.messages as Array<{ role: string; content: string }>;
      const user = msgs.find((m) => m.role === "user")?.content ?? "";
      const assistant = msgs.find((m) => m.role === "assistant")?.content ?? "";
      rows.push({ instruction: user, output: assistant });
    } else {
      rows.push({
        instruction: String(obj.instruction ?? obj.prompt ?? ""),
        input: obj.input ? String(obj.input) : undefined,
        output: String(obj.output ?? obj.completion ?? obj.response ?? ""),
      });
    }
  }
  return rows;
}

export function auditFineTuneDataset(examples: SftExample[]): FineTuneDatasetAudit {
  const seen = new Set<string>();
  let duplicateRows = 0;
  let emptyRows = 0;
  let piiFlaggedRows = 0;
  let validRows = 0;
  let totalOutChars = 0;

  for (const ex of examples) {
    const instr = ex.instruction.trim();
    const out = ex.output.trim();
    if (!instr || !out) {
      emptyRows += 1;
      continue;
    }
    const key = crypto.createHash("sha1").update(`${instr}\0${ex.input ?? ""}\0${out}`).digest("hex");
    if (seen.has(key)) {
      duplicateRows += 1;
      continue;
    }
    seen.add(key);
    if (PII_REGEX.test(instr) || PII_REGEX.test(out)) {
      piiFlaggedRows += 1;
    }
    validRows += 1;
    totalOutChars += out.length;
  }

  const warnings: string[] = [];
  if (validRows < 10) warnings.push(`Dataset has only ${validRows} unique valid rows; >=50 recommended for stable LoRA.`);
  if (duplicateRows > 0) warnings.push(`Found ${duplicateRows} duplicate examples.`);
  if (piiFlaggedRows > 0) warnings.push(`Detected potential PII in ${piiFlaggedRows} rows — redact before training.`);

  return {
    totalRows: examples.length,
    validRows,
    duplicateRows,
    emptyRows,
    piiFlaggedRows,
    avgOutputChars: validRows > 0 ? Math.round(totalOutChars / validRows) : 0,
    readyForTraining: validRows > 0 && piiFlaggedRows === 0,
    warnings,
  };
}

function estimateVramGb(baseModel: string, method: FineTuneMethod): number {
  const match = baseModel.toLowerCase().match(/(\d+(?:\.\d+)?)b\b/);
  const paramsB = match ? Number(match[1]) : 7;
  // QLoRA 4-bit ~0.9 GB/B params + 2GB activations; LoRA fp16 ~2.4 GB/B params
  const factor = method === "qlora" ? 0.9 : 2.2;
  return Number((paramsB * factor + 2.0).toFixed(1));
}

/**
 * Generates a reproducible LoRA / QLoRA fine-tuning workspace under `finetune/<jobId>/`
 * with dataset audit, PyTorch/PEFT/TRL training script, Axolotl YAML config, and Ollama Modelfile.
 */
export function scaffoldFineTuneJob(
  rootDir: string,
  opts: {
    jobId?: string;
    baseModel: string;
    datasetPath: string;
    method?: FineTuneMethod;
    loraRank?: number;
    loraAlpha?: number;
    epochs?: number;
    learningRate?: number;
    batchSize?: number;
  }
): FineTuneJobSpec {
  const absDataset = path.isAbsolute(opts.datasetPath)
    ? opts.datasetPath
    : path.resolve(rootDir, opts.datasetPath);
  if (!fs.existsSync(absDataset)) {
    throw new Error(`Fine-tuning dataset not found: ${absDataset}`);
  }

  const examples = parseSftJsonl(fs.readFileSync(absDataset, "utf8"));
  const audit = auditFineTuneDataset(examples);
  const method: FineTuneMethod = opts.method ?? "qlora";
  const loraRank = opts.loraRank ?? 16;
  const loraAlpha = opts.loraAlpha ?? 32;
  const epochs = opts.epochs ?? 3;
  const learningRate = opts.learningRate ?? 2e-4;
  const batchSize = opts.batchSize ?? 2;
  const jobId = (opts.jobId ?? `ft_${Date.now()}`).replace(/[^a-zA-Z0-9._-]/g, "-");

  const hw = inspectLocalHardware();
  const estimatedVramGb = estimateVramGb(opts.baseModel, method);
  const gpuVramGb = hw.gpu ? hw.gpu.vramMb / 1024 : 0;
  const fitsLocalGpu = gpuVramGb >= estimatedVramGb;

  const outDir = path.join(path.resolve(rootDir), "finetune", jobId);
  fs.mkdirSync(outDir, { recursive: true });

  const trainScriptPath = path.join(outDir, "train_lora.py");
  const axolotlConfigPath = path.join(outDir, "axolotl.yaml");
  const modelfilePath = path.join(outDir, "Modelfile");
  const datasetAuditPath = path.join(outDir, "dataset-audit.json");

  fs.writeFileSync(datasetAuditPath, JSON.stringify(audit, null, 2), "utf8");

  const trainScript = `#!/usr/bin/env python3
"""Generated by AIDE Fine-Tuning Pipeline (${jobId}) — ${method.toUpperCase()}"""
from datasets import load_dataset
from transformers import AutoModelForCausalLM, AutoTokenizer, TrainingArguments
from peft import LoraConfig, get_peft_model
from trl import SFTTrainer

BASE_MODEL = ${JSON.stringify(opts.baseModel)}
DATASET_PATH = ${JSON.stringify(absDataset)}
OUTPUT_DIR = ${JSON.stringify(path.join(outDir, "adapter"))}

def format_example(row):
    instr = row.get("instruction") or row.get("prompt") or ""
    inp = row.get("input") or ""
    out = row.get("output") or row.get("completion") or ""
    return f"### Instruction:\\n{instr}\\n{inp}\\n### Response:\\n{out}"

def main():
    ds = load_dataset("json", data_files=DATASET_PATH, split="train")
    tok = AutoTokenizer.from_pretrained(BASE_MODEL)
    model = AutoModelForCausalLM.from_pretrained(BASE_MODEL, device_map="auto"${method === "qlora" ? ", load_in_4bit=True" : ""})
    lora = LoraConfig(r=${loraRank}, lora_alpha=${loraAlpha}, lora_dropout=0.05, task_type="CAUSAL_LM")
    model = get_peft_model(model, lora)
    args = TrainingArguments(
        output_dir=OUTPUT_DIR,
        num_train_epochs=${epochs},
        per_device_train_batch_size=${batchSize},
        learning_rate=${learningRate},
        logging_steps=10,
        save_strategy="epoch",
    )
    trainer = SFTTrainer(model=model, tokenizer=tok, train_dataset=ds, formatting_func=format_example, args=args)
    trainer.train()
    model.save_pretrained(OUTPUT_DIR)
    tok.save_pretrained(OUTPUT_DIR)
    print(f"Saved adapter to {OUTPUT_DIR}")

if __name__ == "__main__":
    main()
`;
  fs.writeFileSync(trainScriptPath, trainScript, "utf8");

  const axolotlYaml = YAML.stringify({
    base_model: opts.baseModel,
    load_in_4bit: method === "qlora",
    adapter: method === "qlora" ? "qlora" : "lora",
    lora_r: loraRank,
    lora_alpha: loraAlpha,
    lora_dropout: 0.05,
    datasets: [{ path: absDataset, type: "alpaca" }],
    num_epochs: epochs,
    micro_batch_size: batchSize,
    learning_rate: learningRate,
    output_dir: path.join(outDir, "adapter"),
  });
  fs.writeFileSync(axolotlConfigPath, axolotlYaml, "utf8");

  const modelfile = [
    `# Ollama Modelfile for fine-tuned adapter (${jobId})`,
    `FROM ${opts.baseModel}`,
    `ADAPTER ./adapter`,
    `PARAMETER temperature 0.2`,
  ].join("\n");
  fs.writeFileSync(modelfilePath, modelfile, "utf8");

  return {
    jobId,
    baseModel: opts.baseModel,
    method,
    datasetPath: absDataset,
    outDir,
    loraRank,
    loraAlpha,
    epochs,
    learningRate,
    batchSize,
    estimatedVramGb,
    fitsLocalGpu,
    files: { trainScriptPath, axolotlConfigPath, modelfilePath, datasetAuditPath },
    audit,
  };
}
