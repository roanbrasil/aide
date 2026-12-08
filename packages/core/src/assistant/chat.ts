import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { LoadedAideProject, ModelConfig } from "../types.js";
import type { ChatMessage } from "../models/client.js";
import { streamChat, resolveModelForAgent } from "../models/providers.js";
import { listProjectTree, type FileNode } from "../harness/files.js";
import { runHarness } from "../harness/agent.js";
import { loadProjectRules, resolveContextMentions } from "../context/engine.js";
import { resolveHashContext } from "../context/index.js";
import { defaultSecretStore, redactSecrets } from "../secrets/store.js";
import type { PluginRegistry } from "../plugins/registry.js";

export interface ChatImageAttachment {
  mimeType: string;
  dataBase64: string;
  name?: string;
}

export interface ChatTranscriptEntry {
  ts: string;
  role: "user" | "assistant" | "tool" | "system";
  content: string;
  model?: string;
  context?: string[];
  images?: Array<{ name?: string; mimeType: string; bytes: number }>;
  toolName?: string;
  toolArgs?: Record<string, unknown>;
  tokens?: { in: number; out: number };
}

export interface ChatSessionSummary {
  sessionId: string;
  path: string;
  startedAt: string;
  updatedAt: string;
  messageCount: number;
  preview: string;
}

export type ChatStreamEvent =
  | { type: "session"; sessionId: string; model: string; context: string[] }
  | { type: "delta"; text: string }
  | { type: "tool"; name: string; input: Record<string, unknown>; output: string; ok: boolean; durationMs: number }
  | {
      type: "done";
      sessionId: string;
      model: string;
      answer: string;
      inputTokens: number;
      outputTokens: number;
      transcriptPath: string;
    }
  | { type: "error"; message: string };

export interface AssistantChatOptions {
  message: string;
  sessionId?: string;
  modelId?: string;
  agentId?: string;
  useTools?: boolean;
  maxSteps?: number;
  images?: ChatImageAttachment[];
  activeFiles?: string[];
  signal?: AbortSignal;
  registry?: PluginRegistry;
}

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export function createSessionId(): string {
  const now = new Date();
  const stamp = now.toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  const rand = crypto.randomBytes(3).toString("hex");
  return `chat-${stamp}-${rand}`;
}

export function sanitizeSessionId(sessionId: string): string {
  const cleaned = sessionId.replace(/[^a-zA-Z0-9._-]/g, "");
  if (!cleaned || cleaned.includes("..")) {
    throw new Error(`Invalid chat session ID "${sessionId}"`);
  }
  return cleaned;
}

export function getChatDir(rootDir: string): string {
  return path.join(rootDir, ".aide", "runs", "chat");
}

export function getChatTranscriptPath(rootDir: string, sessionId: string): string {
  return path.join(getChatDir(rootDir), `${sanitizeSessionId(sessionId)}.jsonl`);
}

function collectKnownSecrets(project?: LoadedAideProject): string[] {
  const values: string[] = [];
  const models = project?.manifest.models ?? [];
  for (const m of models) {
    if (m.apiKeyEnv) {
      const val = defaultSecretStore.resolveSecret(m.apiKeyEnv);
      if (val) values.push(val);
    }
  }
  for (const envName of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "AZURE_OPENAI_API_KEY", "GOOGLE_API_KEY"]) {
    const val = defaultSecretStore.resolveSecret(envName);
    if (val) values.push(val);
  }
  return values;
}

export function sanitizeTranscriptText(text: string, project?: LoadedAideProject): string {
  let out = redactSecrets(text, collectKnownSecrets(project));
  // Belt-and-suspenders pattern redaction for inline API keys / bearer tokens
  out = out.replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED:SECRET]");
  out = out.replace(/\b(Bearer\s+)[A-Za-z0-9._-]{20,}\b/g, "$1[REDACTED:SECRET]");
  return out;
}

export function appendChatTranscript(
  rootDir: string,
  sessionId: string,
  entry: ChatTranscriptEntry,
  project?: LoadedAideProject
): string {
  const filePath = getChatTranscriptPath(rootDir, sessionId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const safeEntry: ChatTranscriptEntry = {
    ...entry,
    content: sanitizeTranscriptText(entry.content, project),
  };
  fs.appendFileSync(filePath, `${JSON.stringify(safeEntry)}\n`, "utf8");
  return filePath;
}

export function loadChatSession(rootDir: string, sessionId: string): ChatTranscriptEntry[] {
  const filePath = getChatTranscriptPath(rootDir, sessionId);
  if (!fs.existsSync(filePath)) return [];
  const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
  const entries: ChatTranscriptEntry[] = [];
  for (const line of lines) {
    try {
      entries.push(JSON.parse(line) as ChatTranscriptEntry);
    } catch {
      // Skip malformed line in append-only log
    }
  }
  return entries;
}

export function listChatSessions(rootDir: string): ChatSessionSummary[] {
  const dir = getChatDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".jsonl"));
  const summaries: ChatSessionSummary[] = [];

  for (const file of files) {
    const sessionId = file.slice(0, -".jsonl".length);
    const entries = loadChatSession(rootDir, sessionId);
    if (entries.length === 0) continue;
    const firstUser = entries.find((e) => e.role === "user");
    const startedAt = entries[0].ts;
    const updatedAt = entries[entries.length - 1].ts;
    summaries.push({
      sessionId,
      path: path.relative(rootDir, path.join(dir, file)).replace(/\\/g, "/"),
      startedAt,
      updatedAt,
      messageCount: entries.length,
      preview: (firstUser?.content ?? entries[0].content).slice(0, 120),
    });
  }

  return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function loadImageAttachment(filePath: string): ChatImageAttachment {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`Image file not found: ${filePath}`);
  }
  const stat = fs.statSync(abs);
  if (stat.size > MAX_IMAGE_BYTES) {
    throw new Error(`Image "${filePath}" exceeds ${MAX_IMAGE_BYTES / (1024 * 1024)} MB limit`);
  }
  const ext = path.extname(abs).toLowerCase();
  const mimeType = MIME_BY_EXT[ext] ?? "image/png";
  const dataBase64 = fs.readFileSync(abs).toString("base64");
  return { mimeType, dataBase64, name: path.basename(abs) };
}

function flattenFiles(nodes: FileNode[]): string[] {
  return nodes.flatMap((n) => (n.type === "dir" ? flattenFiles(n.children ?? []) : [n.path]));
}

function resolveChatModel(project: LoadedAideProject, modelId?: string, agentId?: string): ModelConfig {
  return resolveModelForAgent(project, { modelId, agentId, role: "chat" });
}

function formatUserContent(text: string, images?: ChatImageAttachment[]): string | Array<Record<string, unknown>> {
  if (!images || images.length === 0) return text;
  return [
    { type: "text", text },
    ...images.map((img) => ({
      type: "image_url",
      image_url: {
        url: img.dataBase64.startsWith("data:")
          ? img.dataBase64
          : `data:${img.mimeType};base64,${img.dataBase64}`,
      },
    })),
  ];
}

/**
 * Streams an AI assistant chat turn with #context, @mentions, project/user rules,
 * optional multimodal images, and append-only JSONL persistence under `.aide/runs/chat/`.
 */
export async function* streamAssistantChat(
  project: LoadedAideProject,
  options: AssistantChatOptions
): AsyncGenerator<ChatStreamEvent> {
  const sessionId = options.sessionId ? sanitizeSessionId(options.sessionId) : createSessionId();
  const model = resolveChatModel(project, options.modelId, options.agentId);
  const message = options.message.trim();
  if (!message && (!options.images || options.images.length === 0)) {
    yield { type: "error", message: "Message cannot be empty." };
    return;
  }

  const prior = loadChatSession(project.rootDir, sessionId);
  const mentions = resolveContextMentions(project, message);
  const hashCtx = await resolveHashContext(project, message, {
    activeFile: options.activeFiles?.[0],
    registry: options.registry,
  });
  const contextRefs = [
    ...mentions.items.map((i) => i.mention),
    ...hashCtx.items.map((i) => i.token),
  ];

  const imageMeta = (options.images ?? []).map((img) => ({
    name: img.name,
    mimeType: img.mimeType,
    bytes: Math.floor((img.dataBase64.length * 3) / 4),
  }));

  const transcriptPath = appendChatTranscript(
    project.rootDir,
    sessionId,
    {
      ts: new Date().toISOString(),
      role: "user",
      content: message,
      context: contextRefs,
      images: imageMeta,
    },
    project
  );

  yield { type: "session", sessionId, model: model.model, context: contextRefs };

  try {
    if (options.useTools === true) {
      const history: ChatMessage[] = [
        ...prior
          .filter((e) => e.role === "user" || e.role === "assistant")
          .map((e) => ({ role: e.role as "user" | "assistant", content: e.content })),
        { role: "user", content: message },
      ];
      const res = await runHarness(project, history, {
        modelId: model.id,
        maxSteps: options.maxSteps,
        useTools: true,
      });

      for (const step of res.steps) {
        if (step.type === "tool") {
          const toolArgs = (step.input && typeof step.input === "object" ? step.input : {}) as Record<string, unknown>;
          appendChatTranscript(
            project.rootDir,
            sessionId,
            {
              ts: new Date().toISOString(),
              role: "tool",
              toolName: step.name,
              toolArgs,
              content: step.output,
            },
            project
          );
          yield {
            type: "tool",
            name: step.name,
            input: toolArgs,
            output: step.output,
            ok: step.ok,
            durationMs: step.durationMs,
          };
        }
      }

      if (res.answer) {
        yield { type: "delta", text: res.answer };
      }

      appendChatTranscript(
        project.rootDir,
        sessionId,
        {
          ts: new Date().toISOString(),
          role: "assistant",
          model: res.model,
          content: res.answer,
          tokens: { in: res.inputTokens, out: res.outputTokens },
        },
        project
      );

      yield {
        type: "done",
        sessionId,
        model: res.model,
        answer: res.answer,
        inputTokens: res.inputTokens,
        outputTokens: res.outputTokens,
        transcriptPath: path.relative(project.rootDir, transcriptPath).replace(/\\/g, "/"),
      };
      return;
    }

    // Direct streaming path (supports multimodal image attachments & AbortSignal)
    const rules = loadProjectRules(project.rootDir, {
      agentId: options.agentId,
      activeFile: options.activeFiles?.[0],
    });
    const rulesBlock = rules.length
      ? `\nProject behavioral rules:\n${rules.map((r) => `[${r.file}]\n${r.content}`).join("\n\n")}`
      : "";
    const allCtx = [
      ...mentions.items.map((i) => `--- ${i.mention} (${i.ref}) ---\n${i.content}`),
      ...hashCtx.items.map((i) => `--- ${i.token} (${i.ref}) ---\n${i.content}`),
    ];
    const contextBlock = allCtx.length ? `\nAttached context:\n${allCtx.join("\n\n")}` : "";

    const systemPrompt = `You are the AIDE assistant for the project "${project.manifest.name}". Answer in the user's language.\nProject files:\n${flattenFiles(listProjectTree(project.rootDir)).slice(0, 200).join("\n")}${rulesBlock}${contextBlock}`;

    const wireMessages: Array<{
      role: "system" | "user" | "assistant" | "tool";
      content: string | Array<Record<string, unknown>>;
    }> = [
      { role: "system", content: systemPrompt },
      ...prior
        .filter((e) => e.role === "user" || e.role === "assistant")
        .map((e) => ({ role: e.role as "user" | "assistant", content: e.content })),
      { role: "user", content: formatUserContent(message, options.images) },
    ];

    let fullAnswer = "";
    let inputTokens = 0;
    let outputTokens = 0;

    for await (const chunk of streamChat(project, wireMessages, {
      modelId: model.id,
      agentId: options.agentId,
      signal: options.signal,
      registry: options.registry,
    })) {
      if (chunk.delta) {
        fullAnswer += chunk.delta;
        yield { type: "delta", text: chunk.delta };
      }
      if (chunk.inputTokens) inputTokens = chunk.inputTokens;
      if (chunk.outputTokens) outputTokens = chunk.outputTokens;
    }

    appendChatTranscript(
      project.rootDir,
      sessionId,
      {
        ts: new Date().toISOString(),
        role: "assistant",
        model: model.model,
        content: fullAnswer,
        tokens: { in: inputTokens, out: outputTokens },
      },
      project
    );

    yield {
      type: "done",
      sessionId,
      model: model.model,
      answer: fullAnswer,
      inputTokens,
      outputTokens,
      transcriptPath: path.relative(project.rootDir, transcriptPath).replace(/\\/g, "/"),
    };
  } catch (err) {
    yield { type: "error", message: (err as Error).message };
  }
}
