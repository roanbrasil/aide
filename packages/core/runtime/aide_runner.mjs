/**
 * Executes a TypeScript or JavaScript AIDE agent graph for real.
 * Usage: node aide_runner.mjs <entry.ts|entry.js>  (initial state as JSON on stdin)
 * Mirrors packages/core/runtime/aide_runner.py's exact JSON protocol (#80).
 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

function stripTypesFallback(code) {
  // Lightweight fallback if TypeScript compiler isn't resolvable at runtime
  return code
    .replace(/:\s*(?:Promise<[^>]+>|Record<[^>]+>|Array<[^>]+>|[A-Za-z_][\w.<>\[\]| ]*)(?=\s*[=,)\n{])/g, "")
    .replace(/\bas\s+[A-Za-z_][\w.<>\[\]| ]*/g, "");
}

function transpileTs(source, filePath) {
  if (!filePath.endsWith(".ts")) return source;
  try {
    const ts = require("typescript");
    const out = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
      fileName: filePath,
    });
    return out.outputText;
  } catch {
    return stripTypesFallback(source);
  }
}

function follows(condition, state) {
  return !condition || state.route === condition || Boolean(state[condition]);
}

async function readStdin() {
  let raw = "";
  for await (const chunk of process.stdin) {
    raw += chunk;
  }
  return raw;
}

async function main() {
  const entry = path.resolve(process.argv[2]);
  const rawInput = await readStdin();
  let state = JSON.parse(rawInput || "{}");

  const nodes = new Map();
  const edges = [];

  const aide = {
    node(metaOrId, fn) {
      const id = typeof metaOrId === "string" ? metaOrId : metaOrId?.id || fn?.name || `node_${nodes.size + 1}`;
      nodes.set(id, fn);
      return fn;
    },
  };

  const agent = {
    connect(from, to, condition) {
      edges.push({ from, to, condition });
    },
  };

  // Enforce network-closed sandbox at runtime when AIDE_NETWORK_MODE=closed (#80)
  const networkMode = process.env.AIDE_NETWORK_MODE ?? "";
  const guardedFetch = async (url, init) => {
    if (networkMode === "closed") {
      const parsed = new URL(String(url));
      if (!["127.0.0.1", "localhost", "::1"].includes(parsed.hostname)) {
        throw new Error(`Sandbox network policy blocked outbound request to ${parsed.hostname}`);
      }
    }
    return globalThis.fetch(url, init);
  };

  const steps = [];
  let error = null;

  // Redirect console.log to stderr so stdout remains pure JSON
  const sandboxConsole = {
    ...console,
    log: (...args) => process.stderr.write(`${args.join(" ")}\n`),
    info: (...args) => process.stderr.write(`${args.join(" ")}\n`),
    warn: (...args) => process.stderr.write(`${args.join(" ")}\n`),
    error: (...args) => process.stderr.write(`${args.join(" ")}\n`),
  };

  try {
    const rawSource = fs.readFileSync(entry, "utf8");
    const jsCode = transpileTs(rawSource, entry);
    const localRequire = createRequire(entry);
    const mod = { exports: {} };
    const ctx = vm.createContext({
      aide,
      agent,
      console: sandboxConsole,
      fetch: guardedFetch,
      require: localRequire,
      module: mod,
      exports: mod.exports,
      process,
      Buffer,
      URL,
      setTimeout,
      clearTimeout,
    });
    vm.runInContext(jsCode, ctx, { filename: entry });

    const targets = new Set(edges.map((e) => e.to));
    const queue = Array.from(nodes.keys()).filter((n) => !targets.has(n)).slice(0, 1);
    const visited = new Set();

    while (queue.length > 0) {
      const nodeId = queue.shift();
      if (visited.has(nodeId) || !nodes.has(nodeId)) continue;
      visited.add(nodeId);

      const before = { ...state };
      const started = performance.now();
      const step = { nodeId, input: before, status: "ok", output: null, durationMs: 0 };

      try {
        const out = await nodes.get(nodeId)({ ...state });
        if (out && typeof out === "object") {
          state = out;
        }
        step.output = out;
      } catch (err) {
        step.status = "error";
        step.error = `${err?.name || "Error"}: ${err?.message || String(err)}`;
        error = step.error;
      }

      step.durationMs = Number((performance.now() - started).toFixed(2));
      steps.push(step);
      if (error) break;

      for (const e of edges) {
        if (e.from === nodeId && follows(e.condition, state)) {
          queue.push(e.to);
        }
      }
    }
  } catch (err) {
    error = err?.stack || String(err);
  }

  process.stdout.write(JSON.stringify({ steps, state, error }));
}

main();
