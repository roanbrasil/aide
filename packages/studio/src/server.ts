import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
