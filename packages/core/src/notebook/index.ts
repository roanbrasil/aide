// One Python process per notebook, kept alive so cells share variables.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { pythonFor } from "../toolchain/index.js";

const KERNEL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../runtime/aide_kernel.py");

export interface CellReply {
  ok: boolean;
  output: string;
  result: string | null;
  images: string[];
  error?: string;
}

export class NotebookKernel {
  private child?: ChildProcessWithoutNullStreams;
  private pending: Array<(reply: CellReply) => void> = [];
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly projectDir: string) {}

  private start(): ChildProcessWithoutNullStreams {
    if (this.child) return this.child;
    const child = spawn(pythonFor(this.projectDir), [KERNEL], { cwd: this.projectDir });
    const fail = (error: string) => {
      if (this.child === child) this.child = undefined;
      for (const done of this.pending.splice(0)) done({ ok: false, output: "", result: null, images: [], error });
    };
    createInterface({ input: child.stdout }).on("line", (line) => {
      try {
        this.pending.shift()?.(JSON.parse(line) as CellReply);
      } catch {
        // output written straight to the file descriptor by a library
      }
    });
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.on("error", (err) => fail(`Could not start Python: ${err.message}`));
    child.on("close", () => fail("The kernel stopped"));
    return (this.child = child);
  }

  execute(code: string, timeoutMs = 300_000): Promise<CellReply> {
    const run = () =>
      new Promise<CellReply>((resolve) => {
        const child = this.start();
        const timer = setTimeout(() => this.restart(), timeoutMs);
        this.pending.push((reply) => {
          clearTimeout(timer);
          resolve(reply);
        });
        child.stdin.write(`${JSON.stringify({ code })}\n`);
      });
    const next = this.queue.then(run);
    this.queue = next;
    return next;
  }

  restart(): void {
    this.child?.kill("SIGKILL");
    this.child = undefined;
  }
}
