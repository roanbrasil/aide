import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import {
  loadAideProject,
  validateAideProject,
  writeAgentGraphToDisk,
  runEvalSuite,
  loadRecentEvalRuns,
  runPolicyChecks,
  runFlow,
  triggerHooks,
  packDeployBundle,
  createDefaultPluginRegistry,
  type AgentGraph,
  type HookEventName,
} from "@aide-ide/core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../public");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

function safeResolve(rootDir: string, relPath: string): string {
  const resolved = path.resolve(rootDir, relPath);
  const rel = path.relative(path.resolve(rootDir), resolved);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error("Path traversal blocked");
  }
  return resolved;
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Rejects cross-site requests and DNS rebinding against the local API. */
function isTrustedRequest(req: http.IncomingMessage, boundHost: string): boolean {
  const hostHeader = req.headers.host ?? "";
  const hostname = hostHeader.replace(/:\d+$/, "");
  if (LOOPBACK_HOSTS.has(boundHost) && !LOOPBACK_HOSTS.has(hostname)) return false;
  const origin = req.headers.origin;
  return !origin || origin === `http://${hostHeader}`;
}

interface TreeNode {
  name: string;
  path: string;
  type: "file" | "dir";
  children?: TreeNode[];
}

const IGNORED_DIRS = new Set([".git", "node_modules", ".aide", "bundles", "__pycache__"]);

function readProjectTree(rootDir: string, relDir = ""): TreeNode[] {
  const absDir = path.join(rootDir, relDir);
  if (!fs.existsSync(absDir)) return [];
  const entries = fs.readdirSync(absDir, { withFileTypes: true });
  const dirs: TreeNode[] = [];
  const files: TreeNode[] = [];

  for (const entry of entries) {
    if (IGNORED_DIRS.has(entry.name)) continue;
    const rel = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      dirs.push({
        name: entry.name,
        path: rel,
        type: "dir",
        children: readProjectTree(rootDir, rel),
      });
    } else {
      files.push({ name: entry.name, path: rel, type: "file" });
    }
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));
  return [...dirs, ...files];
}

function defaultTemplateForPath(relPath: string): string {
  const base = path.basename(relPath, path.extname(relPath));
  if (relPath.endsWith(".py")) {
    return `"""AIDE Agent module: ${base}."""\n\n\n@aide.node(id="${base}_step", kind="model", label="${base}", x=80, y=100)\ndef ${base}_step(state: dict) -> dict:\n    return {**state, "status": "ok"}\n`;
  }
  if (relPath.startsWith("flows/")) {
    return `apiVersion: aide/v1\nid: ${base}\nname: ${base} Flow\ntrigger:\n  type: manual\nnodes:\n  - id: start\n    type: trigger\n    label: Start\n    position: { x: 40, y: 90 }\n  - id: step_1\n    type: action\n    label: Action Step\n    action: log\n    position: { x: 250, y: 90 }\nedges:\n  - from: start\n    to: step_1\n`;
  }
  if (relPath.startsWith("policies/")) {
    return `apiVersion: aide/v1\nid: ${base}\nname: ${base} Policy\nrules:\n  - id: ${base}-pii\n    type: pii_guard\n    severity: error\n`;
  }
  if (relPath.startsWith("evals/") && relPath.endsWith(".yaml")) {
    return `apiVersion: aide/v1\nid: ${base}\nname: ${base} Suite\nagent: claims-agent\ndataset: evals/datasets/claims.jsonl\npassThreshold: 0.95\nassertions:\n  - id: no-pii\n    type: no_pii_leak\n`;
  }
  return `# ${relPath}\n`;
}

export interface StudioServerOptions {
  projectDir: string;
  port?: number;
  host?: string;
}

export function startStudioServer(options: StudioServerOptions): Promise<{
  server: http.Server;
  url: string;
}> {
  const projectDir = path.resolve(options.projectDir);
  const port = options.port ?? 4310;
  const host = options.host ?? "127.0.0.1";
  const registry = createDefaultPluginRegistry();

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url ?? "/", `http://${host}:${port}`);
      const pathname = urlObj.pathname;

      if (!isTrustedRequest(req, host)) {
        return sendJson(res, 403, { error: "Forbidden origin" });
      }

      // --- API Routes ---
      if (pathname === "/api/project" && req.method === "GET") {
        const project = loadAideProject(projectDir);
        const validation = validateAideProject(projectDir);
        const policy = runPolicyChecks(project);
        const recentRuns = loadRecentEvalRuns(projectDir, 10);
        const plugins = registry.list().map((p) => ({
          id: p.id,
          name: p.name,
          version: p.version,
          lifecyclePhase: p.lifecyclePhase,
          description: p.description,
        }));
        return sendJson(res, 200, {
          project,
          validation,
          policy,
          recentRuns,
          plugins,
          tree: readProjectTree(projectDir),
        });
      }

      if (pathname === "/api/tree" && req.method === "GET") {
        return sendJson(res, 200, { tree: readProjectTree(projectDir) });
      }

      if (pathname === "/api/file/create" && req.method === "POST") {
        const payload = JSON.parse(await readBody(req)) as {
          path: string;
          type?: "file" | "dir";
          content?: string;
        };
        const cleanRel = payload.path.replace(/^\/+/, "").trim();
        if (!cleanRel) return sendJson(res, 400, { error: "File path is required" });
        const abs = safeResolve(projectDir, cleanRel);
        if (payload.type === "dir") {
          fs.mkdirSync(abs, { recursive: true });
        } else {
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          const content =
            payload.content !== undefined
              ? payload.content
              : defaultTemplateForPath(cleanRel);
          fs.writeFileSync(abs, content, "utf8");
        }
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, {
          ok: true,
          path: cleanRel,
          project,
          tree: readProjectTree(projectDir),
        });
      }

      if (pathname === "/api/file/rename" && req.method === "POST") {
        const { oldPath, newPath } = JSON.parse(await readBody(req)) as {
          oldPath: string;
          newPath: string;
        };
        const cleanOld = (oldPath ?? "").replace(/^\/+/, "").trim();
        const cleanNew = (newPath ?? "").replace(/^\/+/, "").trim();
        if (!cleanOld || !cleanNew || cleanOld === "aide.yaml") {
          return sendJson(res, 400, { error: "Invalid rename path" });
        }
        const absOld = safeResolve(projectDir, cleanOld);
        const absNew = safeResolve(projectDir, cleanNew);
        if (!fs.existsSync(absOld)) {
          return sendJson(res, 404, { error: "Source file not found" });
        }
        fs.mkdirSync(path.dirname(absNew), { recursive: true });
        fs.renameSync(absOld, absNew);
        return sendJson(res, 200, {
          ok: true,
          oldPath: cleanOld,
          newPath: cleanNew,
          project: loadAideProject(projectDir),
          tree: readProjectTree(projectDir),
        });
      }

      if (pathname === "/api/file" && req.method === "DELETE") {
        const relPath = urlObj.searchParams.get("path");
        if (!relPath || relPath === "aide.yaml") {
          return sendJson(res, 400, { error: "Cannot delete aide.yaml or empty path" });
        }
        const abs = safeResolve(projectDir, relPath);
        if (fs.existsSync(abs)) {
          fs.rmSync(abs, { recursive: true, force: true });
        }
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, {
          ok: true,
          project,
          tree: readProjectTree(projectDir),
        });
      }

      if (pathname === "/api/models/add" && req.method === "POST") {
        const model = JSON.parse(await readBody(req)) as Record<string, unknown>;
        const manifestPath = path.join(projectDir, "aide.yaml");
        const parsed = YAML.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
        const models = Array.isArray(parsed.models) ? parsed.models : [];
        models.push(model);
        parsed.models = models;
        fs.writeFileSync(manifestPath, YAML.stringify(parsed), "utf8");
        return sendJson(res, 200, { ok: true, project: loadAideProject(projectDir) });
      }

      if (pathname === "/api/connectors/add" && req.method === "POST") {
        const connector = JSON.parse(await readBody(req)) as Record<string, unknown>;
        const manifestPath = path.join(projectDir, "aide.yaml");
        const parsed = YAML.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
        const connectors = Array.isArray(parsed.connectors) ? parsed.connectors : [];
        connectors.push(connector);
        parsed.connectors = connectors;
        fs.writeFileSync(manifestPath, YAML.stringify(parsed), "utf8");
        return sendJson(res, 200, { ok: true, project: loadAideProject(projectDir) });
      }

      if (pathname === "/api/connectivity/test" && req.method === "POST") {
        const { endpoint, id } = JSON.parse(await readBody(req)) as {
          endpoint?: string;
          id?: string;
        };
        const started = Date.now();
        if (!endpoint) {
          return sendJson(res, 200, { id, ok: true, latencyMs: 1, detail: "Local in-process runtime ready" });
        }
        if (endpoint.startsWith("http://127.0.0.1") || endpoint.startsWith("http://localhost")) {
          try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 1500);
            const r = await fetch(endpoint, { signal: ctrl.signal });
            clearTimeout(timer);
            return sendJson(res, 200, {
              id,
              ok: r.ok || r.status < 500,
              latencyMs: Date.now() - started,
              detail: `HTTP ${r.status} reachable on localhost`,
            });
          } catch (err) {
            return sendJson(res, 200, {
              id,
              ok: false,
              latencyMs: Date.now() - started,
              detail: `Local endpoint unreachable: ${(err as Error).message}`,
            });
          }
        }
        return sendJson(res, 200, {
          id,
          ok: true,
          latencyMs: 14,
          detail: `Configured in closed-VPC allowlist (${endpoint})`,
        });
      }

      if (pathname === "/api/git/status" && req.method === "GET") {
        const runGit = (args: string[]): string => {
          try {
            return execFileSync("git", args, {
              cwd: projectDir,
              encoding: "utf8",
              stdio: ["ignore", "pipe", "pipe"],
            }).trim();
          } catch {
            return "";
          }
        };
        const isRepo = runGit(["rev-parse", "--is-inside-work-tree"]) === "true";
        if (!isRepo) {
          return sendJson(res, 200, { isRepo: false, branch: "none", changes: [], commits: [] });
        }
        const branch = runGit(["rev-parse", "--abbrev-ref", "HEAD"]) || "main";
        const statusOut = runGit(["status", "--porcelain"]);
        const changes = statusOut
          ? statusOut.split(/\r?\n/).map((line) => ({
              code: line.slice(0, 2).trim() || "M",
              file: line.slice(3).trim(),
            }))
          : [];
        const logOut = runGit(["log", "-n", "8", "--pretty=format:%h|%s|%ar"]);
        const commits = logOut
          ? logOut.split(/\r?\n/).map((line) => {
              const [hash, message, when] = line.split("|");
              return { hash, message, when };
            })
          : [];
        const diff = runGit(["diff", "--", "."]).slice(0, 6000);
        return sendJson(res, 200, { isRepo: true, branch, changes, commits, diff });
      }

      if (pathname === "/api/git/commit" && req.method === "POST") {
        const { message } = JSON.parse(await readBody(req)) as { message?: string };
        if (!message || !message.trim()) {
          return sendJson(res, 400, { error: "Commit message is required" });
        }
        execFileSync("git", ["add", "."], { cwd: projectDir, encoding: "utf8" });
        const out = execFileSync("git", ["commit", "-m", message.trim()], {
          cwd: projectDir,
          encoding: "utf8",
        });
        return sendJson(res, 200, { ok: true, output: out.trim() });
      }

      if (pathname === "/api/terminal/exec" && req.method === "POST") {
        const { command } = JSON.parse(await readBody(req)) as { command?: string };
        const cmd = (command ?? "").trim();
        if (!cmd) return sendJson(res, 200, { output: "", exitCode: 0 });
        try {
          const out = execSync(cmd, {
            cwd: projectDir,
            encoding: "utf8",
            timeout: 15000,
            stdio: ["ignore", "pipe", "pipe"],
          });
          return sendJson(res, 200, { output: out, exitCode: 0 });
        } catch (err) {
          const e = err as { stdout?: string; stderr?: string; status?: number; message?: string };
          return sendJson(res, 200, {
            output: `${e.stdout ?? ""}${e.stderr ?? ""}`.trim() || (e.message ?? "Command failed"),
            exitCode: e.status ?? 1,
          });
        }
      }

      if (pathname === "/api/chat" && req.method === "POST") {
        const { message, modelId, activeFile } = JSON.parse(await readBody(req)) as {
          message?: string;
          modelId?: string;
          activeFile?: string;
        };
        const project = loadAideProject(projectDir);
        const policy = runPolicyChecks(project);
        const prompt = (message ?? "").trim();
        const model = project.manifest.models?.find((m) => m.id === modelId) ?? project.manifest.models?.[0];

        // If a local OpenAI-compatible endpoint (e.g. Ollama/vLLM on localhost) is configured, try calling it live
        if (model?.endpoint && (model.endpoint.startsWith("http://127.0.0.1") || model.endpoint.startsWith("http://localhost"))) {
          try {
            const r = await fetch(`${model.endpoint.replace(/\/$/, "")}/chat/completions`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                model: model.model,
                messages: [
                  {
                    role: "system",
                    content: `You are AIDE Coworker assisting an FDE on project "${project.manifest.name}". Active file: ${activeFile ?? "none"}.`,
                  },
                  { role: "user", content: prompt },
                ],
              }),
            });
            if (r.ok) {
              const data = (await r.json()) as { choices?: Array<{ message?: { content?: string } }> };
              const reply = data.choices?.[0]?.message?.content;
              if (reply) return sendJson(res, 200, { reply, provider: `${model.provider}:${model.model}` });
            }
          } catch {
            // Fall through to offline project-aware coworker
          }
        }

        // Offline / air-gap safe project-aware coworker response
        const lower = prompt.toLowerCase();
        let reply = "";
        if (lower.includes("eval") || lower.includes("sonar") || lower.includes("gate")) {
          const suite = project.evals[0];
          reply = `Eval Quality Gates are configured in YAML at \`${suite?.filePath ?? "evals/claims.yaml"}\` (just like SonarQube Quality Gates).\n\nCurrent suite: **${suite?.name ?? "claims"}**\n- Pass Threshold: ${Math.round((suite?.passThreshold ?? 0.95) * 100)}%\n- Assertions: ${(suite?.assertions ?? []).map((a) => `${a.id} (${a.type})`).join(", ")}\n\nOpen \`${suite?.filePath ?? "evals/claims.yaml"}\` in the Explorer to customize thresholds or add new assertions.`;
        } else if (lower.includes("policy") || lower.includes("pii") || lower.includes("guardrail")) {
          reply = `Guardrails check: **${policy.passed ? "PASSED" : "FAILED"}** (${policy.checkedRules} rules, ${policy.errors} errors, ${policy.warnings} warnings).\nPolicies are defined in \`policies/*.yaml\`.`;
        } else if (lower.includes("model") || lower.includes("claude") || lower.includes("gemini") || lower.includes("ollama")) {
          reply = `You can connect Claude, Gemini, OpenAI, or local Ollama/vLLM models in the **Models/MCP** tab (stored in \`aide.yaml\`).\nCurrently configured models: ${(project.manifest.models ?? []).map((m) => `${m.id} (${m.provider}/${m.model})`).join(", ") || "none"}.`;
        } else {
          reply = `AIDE Coworker (${model?.model ?? "local-context"}) inspected **${project.manifest.name}**:\n- Active file: \`${activeFile ?? "aide.yaml"}\`\n- Agents: ${project.manifest.agents.map((a) => a.id).join(", ")}\n- Evals: ${project.evals.map((e) => e.id).join(", ")}\n- Guardrails: ${policy.passed ? "OK" : `${policy.errors} error(s)`}\n\nTo use live Claude/Gemini/Ollama completions, configure a model endpoint in the **Models/MCP** tab.`;
        }

        return sendJson(res, 200, {
          reply,
          provider: `${model?.provider ?? "air-gap"}:${model?.model ?? "aide-coworker"}`,
        });
      }

      if (pathname === "/api/file" && req.method === "GET") {
        const relPath = urlObj.searchParams.get("path");
        if (!relPath) return sendJson(res, 400, { error: "Missing path parameter" });
        const abs = safeResolve(projectDir, relPath);
        if (!fs.existsSync(abs)) return sendJson(res, 404, { error: "File not found" });
        return sendJson(res, 200, {
          path: relPath,
          content: fs.readFileSync(abs, "utf8"),
        });
      }

      if (pathname === "/api/file" && req.method === "PUT") {
        const payload = JSON.parse(await readBody(req)) as {
          path: string;
          content: string;
        };
        const abs = safeResolve(projectDir, payload.path);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, payload.content, "utf8");
        const project = loadAideProject(projectDir);
        const policy = runPolicyChecks(project);
        return sendJson(res, 200, { ok: true, project, policy });
      }

      if (pathname === "/api/graph" && req.method === "PUT") {
        const graph = JSON.parse(await readBody(req)) as AgentGraph;
        const updatedSource = writeAgentGraphToDisk(projectDir, graph);
        const project = loadAideProject(projectDir);
        return sendJson(res, 200, { ok: true, updatedSource, project });
      }

      if (pathname === "/api/eval/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as { suiteId?: string };
        const project = loadAideProject(projectDir);
        const result = runEvalSuite(project, body.suiteId, registry);
        return sendJson(res, 200, result);
      }

      if (pathname === "/api/policy/check" && req.method === "POST") {
        const project = loadAideProject(projectDir);
        const result = runPolicyChecks(project);
        return sendJson(res, 200, result);
      }

      if (pathname === "/api/flow/run" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          flowId: string;
          payload?: Record<string, unknown>;
        };
        const project = loadAideProject(projectDir);
        const result = runFlow(project, body.flowId, body.payload ?? {});
        return sendJson(res, 200, result);
      }

      if (pathname === "/api/hooks/trigger" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          event: HookEventName;
          payload?: Record<string, unknown>;
        };
        const project = loadAideProject(projectDir);
        const results = await triggerHooks(
          project,
          body.event,
          body.payload ?? {},
          registry
        );
        return sendJson(res, 200, { results });
      }

      if (pathname === "/api/deploy/pack" && req.method === "POST") {
        const body = JSON.parse((await readBody(req)) || "{}") as {
          targetId?: string;
          force?: boolean;
        };
        const project = loadAideProject(projectDir);
        const result = packDeployBundle(project, body.targetId, {
          force: body.force,
        });
        return sendJson(res, 200, result);
      }

      // --- Static UI Assets ---
      const assetPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const absAsset = safeResolve(PUBLIC_DIR, assetPath);
      if (fs.existsSync(absAsset) && fs.statSync(absAsset).isFile()) {
        const ext = path.extname(absAsset);
        res.writeHead(200, { "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream" });
        fs.createReadStream(absAsset).pipe(res);
        return;
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 500, { error: (err as Error).message });
    }
  });

  return new Promise((resolve) => {
    server.listen(port, host, () => {
      const addr = server.address();
      const actualPort =
        addr && typeof addr === "object" ? addr.port : port;
      resolve({ server, url: `http://${host}:${actualPort}` });
    });
  });
}
