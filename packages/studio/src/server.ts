import { liveStudio } from "./live.js";
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { CollabWorkspaceSession, createDefaultPluginRegistry, NotebookKernel } from "@aide-ide/core";
import { sendJson, safeResolve, isTrustedRequest } from "./http.js";
import { NOT_HANDLED, type RouteContext } from "./routes/context.js";
import { processRoutes } from "./routes/process.js";
import { projectRoutes } from "./routes/project.js";
import { dataRoutes } from "./routes/data.js";
import { modelsRoutes } from "./routes/models.js";
import { agentsRoutes } from "./routes/agents.js";
import { deliveryRoutes } from "./routes/delivery.js";
import { qualityRoutes } from "./routes/quality.js";
import { collabRoutes } from "./routes/collab.js";

const ROUTE_GROUPS = [
  processRoutes,
  projectRoutes,
  dataRoutes,
  modelsRoutes,
  agentsRoutes,
  deliveryRoutes,
  qualityRoutes,
  collabRoutes,
];

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../public");
// Monaco is served from node_modules so the editor works with no network at all.
const MONACO_DIR = path.join(
  path.dirname(createRequire(import.meta.url).resolve("monaco-editor/package.json")),
  "min"
);

const BPMN_DIR = path.join(
  path.dirname(createRequire(import.meta.url).resolve("bpmn-js/package.json")),
  "dist"
);

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
};

export interface StudioServerOptions {
  projectDir: string;
  port?: number;
  host?: string;
  /** Secret required by every API call. Generated when omitted. */
  token?: string;
}

export function startStudioServer(options: StudioServerOptions): Promise<{
  server: http.Server;
  url: string;
}> {
  const projectDir = path.resolve(options.projectDir);
  const port = options.port ?? 4310;
  const host = options.host ?? "127.0.0.1";
  const registry = createDefaultPluginRegistry();
  // The API can run code, so a loopback port alone is not enough: other users and programs can reach it.
  const token = options.token ?? crypto.randomBytes(24).toString("hex");
  const authorized = (value: unknown) =>
    typeof value === "string" &&
    value.length === token.length &&
    crypto.timingSafeEqual(Buffer.from(value), Buffer.from(token));
  const kernels = new Map<string, NotebookKernel>();
  const collab = new CollabWorkspaceSession(projectDir);
  const live = liveStudio();

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url ?? "/", `http://${host}:${port}`);
      const pathname = urlObj.pathname;

      if (!isTrustedRequest(req, host)) {
        return sendJson(res, 403, { error: "Forbidden origin" });
      }

      const providedToken =
        req.headers["x-aide-token"] ??
        (pathname === "/api/collab/stream" ? urlObj.searchParams.get("token") : undefined);
      if (pathname.startsWith("/api/") && !authorized(providedToken)) {
        return sendJson(res, 401, { error: "Missing or wrong session token. Open the URL printed by “aide studio”." });
      }

      const ctx: RouteContext = {
        req, res, urlObj, pathname, projectDir, port, host, registry, token, kernels, collab, live,
      };
      for (const handle of ROUTE_GROUPS) {
        if ((await handle(ctx)) !== NOT_HANDLED) return;
      }

      // --- Static UI Assets ---
      if (pathname.startsWith("/monaco/") || pathname.startsWith("/bpmn/")) {
        const file = pathname.startsWith("/bpmn/")
          ? safeResolve(BPMN_DIR, pathname.slice("/bpmn/".length))
          : safeResolve(MONACO_DIR, pathname.slice("/monaco/".length));
        if (fs.existsSync(file) && fs.statSync(file).isFile()) {
          res.writeHead(200, { "Content-Type": MIME_TYPES[path.extname(file)] ?? "application/octet-stream" });
          fs.createReadStream(file).pipe(res);
          return;
        }
      }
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
      server.on("close", live.stop);
      server.on("close", () => kernels.forEach((k) => k.restart()));
      // The token travels in the fragment, which browsers never send to the server or log.
      resolve({ server, url: `http://${host}:${actualPort}/#token=${token}` });
    });
  });
}
