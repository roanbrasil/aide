import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type {
  AidePlugin,
  EventBusProviderAdapter,
  EventEnvelope,
  LoadedAideProject,
} from "../types.js";
import { evaluateRuntimeGuard, DEFAULT_RUNTIME_GUARDS } from "../policies/runtime.js";
import { sanitizeTranscriptText } from "../assistant/chat.js";
import type { PluginRegistry } from "../plugins/registry.js";
import { createDefaultPluginRegistry } from "../plugins/builtins.js";

function sanitizeTopic(topic: string): string {
  const clean = topic.trim().replace(/[^a-zA-Z0-9._-]/g, "_");
  if (!clean || clean.includes("..")) throw new Error(`Invalid event topic "${topic}"`);
  return clean;
}

function getEventsDir(rootDir: string): string {
  return path.join(rootDir, ".aide", "runs", "events");
}

function getTopicPath(rootDir: string, topic: string): string {
  return path.join(getEventsDir(rootDir), `${sanitizeTopic(topic)}.jsonl`);
}

/**
 * Default zero-dependency, air-gap-ready EventBusProvider backed by durable
 * append-only JSONL topic logs under `.aide/runs/events/<topic>.jsonl` (#162).
 */
export const localJsonlEventBus: EventBusProviderAdapter = {
  id: "local-jsonl",

  publish(project, topic, event) {
    const filePath = getTopicPath(project.rootDir, topic);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.appendFileSync(filePath, `${JSON.stringify(event)}\n`, "utf8");
    return event;
  },

  read(project, topic, options = {}) {
    const filePath = getTopicPath(project.rootDir, topic);
    if (!fs.existsSync(filePath)) return [];
    const lines = fs.readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean);
    let events: EventEnvelope[] = [];
    for (const line of lines) {
      try {
        events.push(JSON.parse(line) as EventEnvelope);
      } catch {
        // Skip corrupted line
      }
    }
    if (options.sinceTs) {
      events = events.filter((e) => e.ts > options.sinceTs!);
    }
    if (options.limit && options.limit > 0) {
      events = events.slice(-options.limit);
    }
    return events;
  },

  listTopics(project) {
    const dir = getEventsDir(project.rootDir);
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => f.slice(0, -".jsonl".length))
      .sort();
  },
};

/**
 * Publishes an event onto a topic through the registered EventBusProvider after
 * running AIDE's PII/secret redaction guard so sensitive data never leaks across streams.
 */
export async function publishEvent(
  project: LoadedAideProject,
  topic: string,
  payload: unknown,
  options: {
    source?: string;
    correlationId?: string;
    providerId?: string;
    registry?: PluginRegistry;
  } = {}
): Promise<EventEnvelope> {
  const reg = options.registry ?? createDefaultPluginRegistry();
  const provider = reg.getEventBusProvider(options.providerId);
  if (!provider) throw new Error(`No EventBusProvider registered${options.providerId ? ` for "${options.providerId}"` : ""}`);

  const serialized = typeof payload === "string" ? payload : JSON.stringify(payload);
  const guarded = evaluateRuntimeGuard(serialized, DEFAULT_RUNTIME_GUARDS, "output");
  const redactedStr = sanitizeTranscriptText(
    typeof guarded.payload === "string" ? guarded.payload : JSON.stringify(guarded.payload),
    project
  );

  let safePayload: unknown = redactedStr;
  if (typeof payload !== "string") {
    try {
      safePayload = JSON.parse(redactedStr);
    } catch {
      safePayload = redactedStr;
    }
  }

  const envelope: EventEnvelope = {
    id: `evt-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
    ts: new Date().toISOString(),
    topic: sanitizeTopic(topic),
    source: options.source ?? "aide",
    payload: safePayload,
    correlationId: options.correlationId,
  };

  return provider.publish(project, envelope.topic, envelope);
}

export async function readTopicEvents(
  project: LoadedAideProject,
  topic: string,
  options: { limit?: number; sinceTs?: string; providerId?: string; registry?: PluginRegistry } = {}
): Promise<EventEnvelope[]> {
  const reg = options.registry ?? createDefaultPluginRegistry();
  const provider = reg.getEventBusProvider(options.providerId);
  if (!provider) return [];
  return provider.read(project, sanitizeTopic(topic), options);
}

export async function listEventTopics(
  project: LoadedAideProject,
  options: { providerId?: string; registry?: PluginRegistry } = {}
): Promise<string[]> {
  const reg = options.registry ?? createDefaultPluginRegistry();
  const provider = reg.getEventBusProvider(options.providerId);
  if (!provider) return [];
  return provider.listTopics(project);
}

export const coreEventBusPlugin: AidePlugin = {
  id: "@aide-ide/plugin-event-bus",
  name: "AIDE Event-Driven Bus (EDA)",
  version: "0.1.0",
  description: "Pluggable EventBusProvider with durable local JSONL topic logs and PII-gated publishing (#162).",
  lifecyclePhase: "operate",
  eventBusProviders: {
    "local-jsonl": localJsonlEventBus,
  },
  assistantTools: {
    event_publish: {
      name: "event_publish",
      description: "Publish a PII-redacted event onto an AIDE event bus topic",
      category: "lifecycle",
      parameters: {
        type: "object",
        properties: {
          topic: { type: "string" },
          payload: { type: "object" },
        },
        required: ["topic", "payload"],
      },
      execute: async (project, args, ctx) =>
        JSON.stringify(
          await publishEvent(project, String(args.topic), args.payload ?? {}, {
            source: ctx?.agentId ?? "aide-assistant",
          })
        ),
    },
    event_tail: {
      name: "event_tail",
      description: "Read recent events from an AIDE event bus topic",
      category: "read",
      parameters: {
        type: "object",
        properties: {
          topic: { type: "string" },
          limit: { type: "number" },
        },
        required: ["topic"],
      },
      execute: async (project, args) =>
        JSON.stringify(
          await readTopicEvents(project, String(args.topic), {
            limit: typeof args.limit === "number" ? args.limit : 20,
          })
        ),
    },
  },
};
