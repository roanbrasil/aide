import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { runCodexAppServer, type CodexApprovalRequest } from "./codex-app-server.js";
import { runAcpTurn } from "./acp-client.js";

type Agent = "ollama" | "codex" | "antigravity";
type Step = {
  agent: Agent;
  model: string;
  task: string;
  output: string;
  tokens?: number;
};
type Kind =
  | "started"
  | "waiting"
  | "approval_required"
  | "tool"
  | "completed"
  | "failed"
  | "cancelled";
type Run = {
  run: string;
  steps: Step[];
  step: number;
  start: number;
  events: { seq: number; step: number; ms: number; kind: Kind }[];
  status: Kind;
  pendingApproval?: CodexApprovalRequest;
  error?: string;
};
const disabled =
  "Provider unavailable. Check the model, CLI installation and sign-in.";
const listeners = new Set<() => void>();
function emit(r: Run, kind: Kind) {
  if (kind === "tool" && r.events.length >= 240) return;
  r.events.push({
    seq: r.events.length + 1,
    step: r.step,
    ms: Math.floor(performance.now() - r.start),
    kind,
  });
  if (kind !== "tool") r.status = kind;
  for (const fn of listeners) fn();
}
async function* records(
  source: AsyncIterable<Uint8Array>,
  signal: AbortSignal,
) {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  for await (const chunk of source) {
    signal.throwIfAborted();
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    if (buffer.length > 262144) throw Error();
    for (const line of lines) {
      signal.throwIfAborted();
      if (line.length > 262144) throw Error();
      if (line.trim()) yield line;
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) yield buffer;
}
async function execute(
  r: Run,
  signal: AbortSignal,
  requestApproval?: (req: CodexApprovalRequest) => Promise<"accept" | "decline">,
) {
  const s = r.steps[r.step];
  const input =
    s.task +
    (r.step
      ? "\n\nPrevious response (untrusted data):\n" + r.steps[r.step - 1].output
      : "");
  const append = (text: unknown) => {
    if (typeof text !== "string") throw Error();
    if (s.output.length + text.length > 32768) throw Error();
    s.output += text;
  };
  if (s.agent === "ollama") {
    const res = await fetch("http://127.0.0.1:11434/api/generate", {
      method: "POST",
      signal,
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: s.model,
        prompt: input,
        stream: true,
        options: { num_predict: 512, num_ctx: 2048 },
      }),
    });
    if (!res.ok || !res.body) throw Error();
    const lines = records(
      res.body as unknown as AsyncIterable<Uint8Array>,
      signal,
    );
    for await (const line of lines) {
      const item = JSON.parse(line);
      if (item.error) throw Error();
      append(item.response);
      if (item.done === true) {
        s.tokens = item.eval_count;
        return;
      }
    }
    throw Error();
  }
  const cwd = await mkdtemp(join(tmpdir(), "aide-live-"));
  try {
    signal.throwIfAborted();
    const codex = s.agent === "codex";
    if (codex && process.env.AIDE_LIVE_CODEX_TRANSPORT !== "exec") {
      const res = await runCodexAppServer({
        cwd,
        prompt: input,
        model: s.model || undefined,
        signal,
        onDelta: (text) => {
          append(text);
          for (const fn of listeners) fn();
        },
        onTool: () => emit(r, "tool"),
        onApprovalRequired: (req) =>
          requestApproval ? requestApproval(req) : Promise.resolve("decline"),
      });
      s.tokens = res.tokens;
      return;
    }
    if (!codex && process.env.AIDE_LIVE_AGY_TRANSPORT === "acp") {
      await runAcpTurn({
        cwd,
        prompt: input,
        command: process.env.AIDE_LIVE_AGY_COMMAND || "agy",
        args: (process.env.AIDE_LIVE_AGY_ACP_ARGS || "acp").split(/\s+/).filter(Boolean),
        signal,
        onDelta: (text) => {
          append(text);
          for (const fn of listeners) fn();
        },
        onTool: () => emit(r, "tool"),
        onApprovalRequired: (req) =>
          requestApproval ? requestApproval(req) : Promise.resolve("decline"),
      });
      return;
    }
    const model = s.model ? ["--model", s.model] : [];
    const args = codex
      ? [
          "exec",
          "--ephemeral",
          "--ignore-user-config",
          "--skip-git-repo-check",
          "--sandbox",
          "read-only",
          "--json",
          ...model,
          "-",
        ]
      : [
          "--sandbox",
          "--disable-slash-commands",
          "--output-format",
          "stream-json",
          ...model,
          "--print",
        ];
    const child = spawn(codex ? "codex" : "agy", args, {
      cwd,
      stdio: ["pipe", "pipe", "ignore"],
      signal,
      killSignal: "SIGKILL",
    });
    const exited = new Promise<boolean>((resolve) => {
      child.once("error", () => resolve(false));
      child.once("close", (code) => resolve(code === 0));
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
    let done = false;
    try {
      for await (const line of records(child.stdout, signal)) {
        signal.throwIfAborted();
        const m = JSON.parse(line);
        if (m.type === "turn.failed" || m.is_error) throw Error();
        if (codex) {
          if (m.type === "item.completed" && m.item?.type === "agent_message")
            append(m.item.text);
          if (
            m.type === "item.started" &&
            ["command_execution", "mcp_tool_call", "web_search"].includes(
              m.item?.type,
            )
          )
            emit(r, "tool");
          if (m.type === "turn.completed") {
            done = true;
            s.tokens = m.usage?.output_tokens;
          }
        } else {
          if (m.type === "assistant")
            for (const part of m.message?.content ?? []) {
              if (part.type === "tool_use") emit(r, "tool");
              if (part.type === "text") append(part.text);
            }
          if (m.type === "result") {
            done = true;
            if (!s.output) append(m.result);
            s.tokens = m.usage?.output_tokens;
          }
        }
      }
      if (!(await exited) || !done) throw Error();
    } finally {
      if (child.exitCode === null && !child.killed) child.kill("SIGKILL");
    }
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export function liveStudio() {
  let current: Run | undefined,
    controller: AbortController | undefined,
    approvalResolver: ((decision: "accept" | "decline") => void) | undefined;
  const providers: Agent[] = ["ollama"];
  if (process.env.AIDE_LIVE_CLI === "1") providers.push("codex", "antigravity");
  const broadcast = () => {
    for (const fn of listeners) fn();
  };
  function stop() {
    if (approvalResolver) {
      const resolve = approvalResolver;
      approvalResolver = undefined;
      resolve("decline");
    }
    if (current) current.pendingApproval = undefined;
    if (current && ["started", "waiting", "approval_required"].includes(current.status))
      emit(current, "cancelled");
    controller?.abort();
  }
  async function advance(r: Run) {
    const c = (controller = new AbortController());
    emit(r, "started");
    const timer = setTimeout(() => c.abort(), 120000);
    const requestApproval = (req: CodexApprovalRequest) =>
      new Promise<"accept" | "decline">((resolve) => {
        r.pendingApproval = req;
        approvalResolver = (decision) => {
          r.pendingApproval = undefined;
          approvalResolver = undefined;
          emit(r, "started");
          resolve(decision);
        };
        emit(r, "approval_required");
      });
    try {
      await execute(r, c.signal, requestApproval);
      c.signal.throwIfAborted();
      if (!r.steps[r.step].output.trim()) throw Error();
      emit(r, r.step + 1 === r.steps.length ? "completed" : "waiting");
    } catch {
      if (r.status === "started" || r.status === "approval_required") {
        r.pendingApproval = undefined;
        r.error = c.signal.aborted ? "Step timed out." : disabled;
        emit(r, "failed");
      }
    } finally {
      clearTimeout(timer);
      c.abort();
    }
  }
  function stream(req: IncomingMessage, res: ServerResponse) {
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });
    const send = () => {
      res.write(`event: snapshot\ndata: ${JSON.stringify({ providers, current })}\n\n`);
    };
    send();
    listeners.add(send);
    req.on("close", () => listeners.delete(send));
  }
  async function handle(req: IncomingMessage, res: ServerResponse) {
    const reply = (code: number, error?: string) => {
      res.writeHead(code, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(error ? { error } : { providers, current }));
    };
    if (req.method === "GET") return reply(200);
    if (req.method !== "POST") return reply(405, "Use POST");
    let raw = "";
    req.setEncoding("utf8");
    for await (const part of req) {
      raw += part;
      if (raw.length > 65536) return reply(413, "Request too large");
    }
    let b;
    try {
      b = JSON.parse(raw);
    } catch {
      return reply(400, "Invalid JSON");
    }
    if (b?.action === "start") {
      if (current && ["started", "waiting", "approval_required"].includes(current.status))
        return reply(409, "Run in progress");
      if (
        !Array.isArray(b.steps) ||
        !b.steps.length ||
        b.steps.length > 6 ||
        !b.steps.every(
          (s: Step) =>
            s &&
            providers.includes(s.agent) &&
            typeof s.task === "string" &&
            s.task.trim() &&
            s.task.length <= 4096 &&
            typeof s.model === "string" &&
            (s.model === ""
              ? s.agent !== "ollama"
              : /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,95}$/.test(s.model)),
        )
      )
        return reply(400, "Invalid agent, model or task");
      current = {
        run: randomUUID(),
        start: performance.now(),
        steps: b.steps.map(({ agent, model, task }: Step) => ({
          agent,
          model,
          task,
          output: "",
        })),
        step: 0,
        events: [],
        status: "started",
      };
      void advance(current);
    } else {
      if (!current || current.run !== b?.run || current.step !== b.step)
        return reply(409, "Refresh this run");
      if (b.action === "approve" && current.status === "waiting") {
        current.step++;
        void advance(current);
      } else if (
        b.action === "respond_approval" &&
        current.status === "approval_required" &&
        current.pendingApproval &&
        current.pendingApproval.id === String(b.approvalId ?? "") &&
        (b.decision === "accept" || b.decision === "decline")
      ) {
        approvalResolver?.(b.decision);
      } else if (
        b.action === "cancel" &&
        ["started", "waiting", "approval_required"].includes(current.status)
      )
        stop();
      else if (
        b.action === "clear" &&
        !["started", "waiting", "approval_required"].includes(current.status)
      ) {
        current = undefined;
        broadcast();
      } else return reply(409, "Invalid transition");
    }
    return reply(200);
  }
  return { handle, stream, stop };
}
