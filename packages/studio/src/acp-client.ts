import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { CodexApprovalRequest } from "./codex-app-server.js";

/**
 * Minimal Agent Client Protocol client (JSON-RPC 2.0 over stdio, one message per line).
 * Spec: https://agentclientprotocol.com/protocol/overview. It runs one prompt turn:
 * `initialize` -> `session/new` -> `session/prompt`, streaming `session/update`, routing
 * `session/request_permission` to a human and sending `session/cancel` on abort.
 *
 * The client declares no capabilities, so the agent must not ask it for files or terminals;
 * any such request is answered with a JSON-RPC "method not found" error instead of hanging.
 * Framing as newline-delimited JSON is assumed from the spec's stdio transport and has not
 * been checked against a real `agy acp` yet.
 */
export interface AcpOptions {
  cwd: string;
  prompt: string;
  command: string;
  args: string[];
  signal: AbortSignal;
  onDelta: (text: string) => void;
  onTool: () => void;
  onApprovalRequired: (req: CodexApprovalRequest) => Promise<"accept" | "decline">;
}

export interface AcpResult {
  stopReason: string;
  /** Context tokens in use, from the optional `usage_update`; not output tokens. */
  contextUsed?: number;
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" ? (v as Json) : {});

export async function runAcpTurn(opts: AcpOptions): Promise<AcpResult> {
  const child = spawn(opts.command, opts.args, {
    cwd: opts.cwd,
    stdio: ["pipe", "pipe", "ignore"],
    killSignal: "SIGKILL",
  });
  let nextId = 1;
  let sessionId: string | undefined;
  let contextUsed: number | undefined;
  let closed = false;
  const seenTools = new Set<string>();
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  const interrupted = () => new Error("Turn interrupted");

  const send = (payload: Json) => {
    if (!child.stdin.destroyed && child.stdin.writable) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...payload })}\n`);
    }
  };
  const rpc = (method: string, params: Json): Promise<unknown> =>
    new Promise((resolve, reject) => {
      if (opts.signal.aborted) return reject(interrupted());
      const id = nextId++;
      pending.set(id, { resolve, reject });
      send({ id, method, params });
    });
  const failAll = (err: Error) => {
    for (const p of pending.values()) p.reject(err);
    pending.clear();
  };

  // With a session open, ask the agent to cancel and give it a moment to answer the prompt with
  // `cancelled` (the spec's clean stop); then kill it. Before that, nothing is running to cancel.
  let killTimer: NodeJS.Timeout | undefined;
  const kill = () => {
    if (child.exitCode === null && !child.killed) child.kill("SIGKILL");
    failAll(interrupted());
  };
  const onAbort = () => {
    if (sessionId) {
      send({ method: "session/cancel", params: { sessionId } });
      killTimer = setTimeout(kill, 1500);
    } else kill();
  };
  opts.signal.addEventListener("abort", onAbort, { once: true });
  if (opts.signal.aborted) onAbort();

  child.stdin.on("error", () => {});
  child.once("error", (err) => failAll(err));
  const closedPromise = new Promise<void>((resolve) => {
    child.once("close", (code) => {
      closed = true;
      failAll(new Error(`acp agent closed (${code ?? "signal"})`));
      resolve();
    });
  });

  const rl = createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg: Json;
    try {
      msg = JSON.parse(line) as Json;
    } catch {
      return;
    }
    const method = typeof msg.method === "string" ? msg.method : "";

    // Response to one of our requests.
    if (!method && typeof msg.id === "number" && pending.has(msg.id)) {
      const p = pending.get(msg.id)!;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(String(obj(msg.error).message ?? "ACP error")));
      else p.resolve(msg.result);
      return;
    }
    const params = obj(msg.params);

    if (method === "session/update") {
      const update = obj(params.update);
      const kind = update.sessionUpdate;
      if (kind === "agent_message_chunk") {
        const content = obj(update.content);
        if (content.type === "text" && typeof content.text === "string") opts.onDelta(content.text);
      } else if (kind === "tool_call") {
        const key = String(update.toolCallId ?? seenTools.size);
        if (!seenTools.has(key)) {
          seenTools.add(key);
          opts.onTool();
        }
      } else if (kind === "usage_update" && typeof update.used === "number") {
        contextUsed = update.used;
      }
      return;
    }

    if (method === "session/request_permission" && msg.id !== undefined) {
      const call = obj(params.toolCall);
      const options = Array.isArray(params.options) ? params.options.map(obj) : [];
      const title = typeof call.title === "string" ? call.title : "";
      const raw = obj(call.rawInput);
      const command = typeof raw.command === "string" ? raw.command : undefined;
      const respond = (outcome: Json) => send({ id: msg.id, result: { outcome } });
      // Only the one-shot options are ever chosen: "allow always" would outlive this run.
      const pick = (kind: string) => options.find((o) => o.kind === kind)?.optionId;
      void opts
        .onApprovalRequired({
          id: String(msg.id),
          method,
          command,
          summary: title ? `Approve: ${title}` : "Approve tool call",
        })
        .then((decision) => {
          const optionId = pick(decision === "accept" ? "allow_once" : "reject_once");
          respond(typeof optionId === "string" ? { outcome: "selected", optionId } : { outcome: "cancelled" });
        })
        .catch(() => respond({ outcome: "cancelled" }));
      return;
    }

    // Anything else the agent asks of us (files, terminals) is outside the declared capabilities.
    if (method && msg.id !== undefined) {
      send({ id: msg.id, error: { code: -32601, message: `Method not supported: ${method}` } });
    }
  });

  try {
    await rpc("initialize", {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: "aide-studio", title: "AIDE Studio", version: "1.0.0" },
    });
    const created = obj(await rpc("session/new", { cwd: opts.cwd, mcpServers: [] }));
    if (typeof created.sessionId !== "string") throw new Error("ACP agent returned no sessionId");
    sessionId = created.sessionId;
    const done = obj(
      await rpc("session/prompt", { sessionId, prompt: [{ type: "text", text: opts.prompt }] }),
    );
    const stopReason = String(done.stopReason ?? "end_turn");
    if (stopReason === "cancelled") throw interrupted();
    if (stopReason === "refusal") throw new Error("ACP agent refused the prompt");
    return { stopReason, contextUsed };
  } finally {
    opts.signal.removeEventListener("abort", onAbort);
    clearTimeout(killTimer);
    rl.close();
    if (!closed && child.exitCode === null) {
      child.kill("SIGKILL");
      await Promise.race([closedPromise, new Promise((r) => setTimeout(r, 1500))]);
    }
  }
}
