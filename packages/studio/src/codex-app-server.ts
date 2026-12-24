import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

export interface CodexApprovalRequest {
  id: string;
  method: string;
  command?: string;
  summary: string;
}

export interface CodexAppServerOptions {
  cwd: string;
  prompt: string;
  model?: string;
  command?: string;
  args?: string[];
  signal: AbortSignal;
  onDelta: (text: string) => void;
  onTool: () => void;
  onApprovalRequired: (req: CodexApprovalRequest) => Promise<"accept" | "decline">;
}

/**
 * Minimal JSON-RPC 2.0 client over stdio for `codex app-server`.
 * Supports handshake (`initialize` / `initialized`), `thread/start`, `turn/start`,
 * live text deltas, tool events, human-gated approval requests, and `turn/interrupt`.
 */
export async function runCodexAppServer(opts: CodexAppServerOptions): Promise<{ tokens?: number }> {
  const cmd = opts.command ?? "codex";
  const args = opts.args ?? ["app-server"];
  const child = spawn(cmd, args, {
    cwd: opts.cwd,
    stdio: ["pipe", "pipe", "ignore"],
    killSignal: "SIGKILL",
  });

  let nextId = 1;
  let threadId: string | undefined;
  let turnId: string | undefined;
  let tokens: number | undefined;
  const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();

  const send = (payload: Record<string, unknown>) => {
    if (!child.stdin.destroyed && child.stdin.writable) {
      child.stdin.write(`${JSON.stringify(payload)}\n`);
    }
  };

  const rpc = (method: string, params: Record<string, unknown> = {}): Promise<unknown> =>
    new Promise((resolve, reject) => {
      if (opts.signal.aborted) return reject(new Error("Turn interrupted"));
      const id = nextId++;
      pending.set(id, { resolve, reject });
      send({ jsonrpc: "2.0", id, method, params });
    });

  let turnDoneResolve!: () => void;
  let turnDoneReject!: (err: Error) => void;
  const turnDone = new Promise<void>((resolve, reject) => {
    turnDoneResolve = resolve;
    turnDoneReject = reject;
  });
  // A cancel can land while the handshake is still running, before anything awaits `turnDone`.
  // Without this the rejection is unhandled and ends the whole Studio process.
  turnDone.catch(() => {});

  const onAbort = () => {
    if (threadId && turnId) {
      send({ jsonrpc: "2.0", id: nextId++, method: "turn/interrupt", params: { threadId, turnId } });
    }
    if (child.exitCode === null && !child.killed) child.kill("SIGKILL");
    const interrupted = new Error("Turn interrupted");
    for (const p of pending.values()) p.reject(interrupted);
    pending.clear();
    turnDoneReject(interrupted);
  };
  opts.signal.addEventListener("abort", onAbort, { once: true });
  if (opts.signal.aborted) onAbort();

  child.stdin.on("error", () => {});
  child.once("error", (err) => {
    for (const p of pending.values()) p.reject(err);
    pending.clear();
    turnDoneReject(err);
  });
  let closed = false;
  const closedPromise = new Promise<void>((resolve) => {
    child.once("close", (code) => {
      closed = true;
      for (const p of pending.values()) p.reject(new Error(`codex app-server closed (${code ?? "signal"})`));
      pending.clear();
      turnDoneReject(new Error(`codex app-server closed (${code ?? "signal"})`));
      resolve();
    });
  });

  const rl = createInterface({ input: child.stdout });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    // Response to our RPC request
    if (typeof msg.id === "number" && !msg.method && pending.has(msg.id)) {
      const p = pending.get(msg.id)!;
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(String((msg.error as Record<string, unknown>).message ?? "RPC error")));
      else p.resolve(msg.result);
      return;
    }

    const method = typeof msg.method === "string" ? msg.method : "";
    const params = (msg.params && typeof msg.params === "object" ? msg.params : {}) as Record<string, unknown>;

    // Server-initiated approval request (requires human decision)
    if (
      msg.id !== undefined &&
      (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval")
    ) {
      const approvalId = String(msg.id);
      const command = typeof params.command === "string" ? params.command : undefined;
      const summary =
        typeof params.reason === "string"
          ? params.reason
          : command
          ? `Approve command: ${command}`
          : `Approve ${method}`;
      void opts
        .onApprovalRequired({ id: approvalId, method, command, summary })
        .then((decision) => {
          send({ jsonrpc: "2.0", id: msg.id, result: { decision } });
        })
        .catch(() => {
          send({ jsonrpc: "2.0", id: msg.id, result: { decision: "decline" } });
        });
      return;
    }

    // Notifications / streaming deltas
    if (method === "item/agentMessage/delta" && typeof params.delta === "string") {
      opts.onDelta(params.delta);
    } else if (method === "item/completed") {
      const item = params.item as Record<string, unknown> | undefined;
      if (item?.type === "agentMessage" && typeof item.text === "string") {
        opts.onDelta(item.text);
      }
    } else if (method === "item/started") {
      const item = params.item as Record<string, unknown> | undefined;
      if (item && ["commandExecution", "fileChange", "mcpToolCall"].includes(String(item.type))) {
        opts.onTool();
      }
    } else if (method === "turn/completed") {
      const usage = params.usage as Record<string, unknown> | undefined;
      if (typeof usage?.outputTokens === "number") tokens = usage.outputTokens;
      turnDoneResolve();
    } else if (method === "turn/failed") {
      turnDoneReject(new Error(String(params.error ?? "codex turn failed")));
    }
  });

  try {
    await rpc("initialize", { clientInfo: { name: "aide-studio", version: "1.0.0" } });
    send({ jsonrpc: "2.0", method: "initialized", params: {} });

    const threadRes = (await rpc("thread/start", {
      cwd: opts.cwd,
      // Same posture as `codex exec --ephemeral --sandbox read-only`: nothing is written outside
      // the temporary directory and every command or file change asks the human first.
      sandbox: "read-only",
      approvalPolicy: "on-request",
      ephemeral: true,
      ...(opts.model ? { model: opts.model } : {}),
    })) as Record<string, unknown>;
    const thread = (threadRes?.thread ?? threadRes) as Record<string, unknown>;
    threadId = String(thread?.id ?? "thread-1");

    const turnRes = (await rpc("turn/start", {
      threadId,
      input: [{ type: "text", text: opts.prompt }],
    })) as Record<string, unknown>;
    const turn = (turnRes?.turn ?? turnRes) as Record<string, unknown>;
    turnId = typeof turn?.id === "string" ? turn.id : undefined;

    await turnDone;
    return { tokens };
  } finally {
    opts.signal.removeEventListener("abort", onAbort);
    rl.close();
    if (!closed && child.exitCode === null) {
      child.kill("SIGKILL");
      await Promise.race([closedPromise, new Promise((r) => setTimeout(r, 1500))]);
    }
  }
}
