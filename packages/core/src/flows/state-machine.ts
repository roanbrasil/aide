import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

// --- 81. Finite State Machine (FSM) Runner ---
export interface FsmTransition {
  from: string;
  event: string;
  to: string;
  guard?: (ctx: Record<string, unknown>) => boolean;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function createStateMachine(initialState: string, transitions: FsmTransition[]) {
  let current = initialState;
  const history: Array<{ from: string; event: string; to: string; ts: string }> = [];

  function send(event: string, ctx: Record<string, unknown> = {}): { transitioned: boolean; state: string; reason?: string } {
    const match = transitions.find((t) => t.from === current && t.event === event);
    if (!match) return { transitioned: false, state: current, reason: `No transition from "${current}" on "${event}"` };
    if (match.guard && !match.guard(ctx)) {
      return { transitioned: false, state: current, reason: `Guard rejected transition "${current}" --(${event})--> "${match.to}"` };
    }
    const prev = current;
    current = match.to;
    history.push({ from: prev, event, to: current, ts: new Date().toISOString() });
    return { transitioned: true, state: current };
  }

  function toMermaid(): string {
    const lines = ["stateDiagram-v2", `  [*] --> ${initialState}`];
    for (const t of transitions) lines.push(`  ${t.from} --> ${t.to}: ${t.event}`);
    return lines.join("\n") + "\n";
  }

  return { send, getState: () => current, getHistory: () => [...history], toMermaid };
}

// --- 82. Dead-Letter Queue (DLQ) & Retry Store ---
export interface DlqEntry {
  id: string;
  topic: string;
  payload: unknown;
  error: string;
  failedAt: string;
  attempts: number;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function createDeadLetterQueue(rootDir: string) {
  const file = path.join(path.resolve(rootDir), ".aide", "runs", "dlq.jsonl");

  function push(topic: string, payload: unknown, error: string, attempts = 1): DlqEntry {
    const entry: DlqEntry = {
      id: `dlq_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
      topic,
      payload,
      error,
      failedAt: new Date().toISOString(),
      attempts,
    };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(entry) + "\n", "utf8");
    return entry;
  }

  function list(): DlqEntry[] {
    if (!fs.existsSync(file)) return [];
    return fs
      .readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l) as DlqEntry);
  }

  async function replayAll(handler: (entry: DlqEntry) => Promise<void>): Promise<{ replayed: number; remaining: number }> {
    const entries = list();
    const stillFailed: DlqEntry[] = [];
    let replayed = 0;
    for (const e of entries) {
      try {
        await handler(e);
        replayed += 1;
      } catch (err) {
        stillFailed.push({ ...e, attempts: e.attempts + 1, error: err instanceof Error ? err.message : String(err) });
      }
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, stillFailed.map((e) => JSON.stringify(e)).join("\n") + (stillFailed.length ? "\n" : ""), "utf8");
    return { replayed, remaining: stillFailed.length };
  }

  return { push, list, replayAll };
}

// --- 83. Event Deduplication Window ---
/** @experimental Tested, but not used by the CLI or Studio yet. */
export function createEventDeduplicator(windowMs = 60_000) {
  const seen = new Map<string, number>();

  function isDuplicate(eventKey: string, now = Date.now()): boolean {
    for (const [k, exp] of seen.entries()) if (exp <= now) seen.delete(k);
    if (seen.has(eventKey)) return true;
    seen.set(eventKey, now + windowMs);
    return false;
  }

  return { isDuplicate, size: () => seen.size };
}

// --- 84. Saga Compensating Transaction Runner ---
export interface SagaStep<T = unknown> {
  name: string;
  execute: () => Promise<T>;
  compensate: (output: T) => Promise<void>;
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export async function executeSaga(steps: SagaStep[]): Promise<{
  ok: boolean;
  completedSteps: string[];
  compensatedSteps: string[];
  error?: string;
}> {
  const completed: Array<{ step: SagaStep; output: unknown }> = [];
  for (const step of steps) {
    try {
      const output = await step.execute();
      completed.push({ step, output });
    } catch (err) {
      const compensatedSteps: string[] = [];
      for (let i = completed.length - 1; i >= 0; i--) {
        await completed[i].step.compensate(completed[i].output);
        compensatedSteps.push(completed[i].step.name);
      }
      return {
        ok: false,
        completedSteps: completed.map((c) => c.step.name),
        compensatedSteps,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
  return { ok: true, completedSteps: completed.map((c) => c.step.name), compensatedSteps: [] };
}

// --- 85. Webhook Fan-Out Batcher ---
export interface BatchedEventGroup<T = unknown> {
  topic: string;
  batchIndex: number;
  count: number;
  items: T[];
}

/** @experimental Tested, but not used by the CLI or Studio yet. */
export function batchEventsByWindow<T extends { topic: string }>(
  events: T[],
  maxBatchSize = 10
): BatchedEventGroup<T>[] {
  const size = Math.max(1, maxBatchSize);
  const byTopic = new Map<string, T[]>();
  for (const ev of events) byTopic.set(ev.topic, [...(byTopic.get(ev.topic) ?? []), ev]);

  const batches: BatchedEventGroup<T>[] = [];
  for (const topic of [...byTopic.keys()].sort()) {
    const list = byTopic.get(topic) ?? [];
    for (let i = 0; i < list.length; i += size) {
      const slice = list.slice(i, i + size);
      batches.push({ topic, batchIndex: Math.floor(i / size), count: slice.length, items: slice });
    }
  }
  return batches;
}
