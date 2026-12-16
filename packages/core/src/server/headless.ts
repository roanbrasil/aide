import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import crypto from "node:crypto";
import type { LoadedAideProject } from "../types.js";
import { runAgentGraph } from "../harness/run-graph.js";
import { runFlow } from "../flows/engine.js";

export type HeadlessJobStatus = "queued" | "running" | "completed" | "failed";

export interface HeadlessJobRecord {
  id: string;
  kind: "agent" | "flow";
  targetId: string;
  input: Record<string, unknown>;
  status: HeadlessJobStatus;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  result?: unknown;
  error?: string;
}

export interface HeadlessServerOptions {
  host?: string; // defaults to 127.0.0.1
  port?: number; // 0 for ephemeral
  apiKey?: string;
}

export interface RunningHeadlessServer {
  url: string;
  close: () => Promise<void>;
}

function getJobsDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "runs", "jobs");
}

function saveJob(rootDir: string, job: HeadlessJobRecord): void {
  const dir = getJobsDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${job.id}.json`), JSON.stringify(job, null, 2), "utf8");
}

export function loadHeadlessJob(rootDir: string, jobId: string): HeadlessJobRecord | undefined {
  const safe = jobId.replace(/[^a-zA-Z0-9._-]/g, "");
  const file = path.join(getJobsDir(rootDir), `${safe}.json`);
  if (!fs.existsSync(file)) return undefined;
  return JSON.parse(fs.readFileSync(file, "utf8")) as HeadlessJobRecord;
}

export function listHeadlessJobs(rootDir: string): HeadlessJobRecord[] {
  const dir = getJobsDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as HeadlessJobRecord)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Starts AIDE's production Headless Server with:
 * - `GET /healthz` & `GET /readyz` (Kubernetes liveness/readiness probes)
 * - `GET /metrics` (Prometheus text exposition metrics)
 * - `POST /v1/jobs` (persistent async job queue for agents and flows)
 * - `GET /v1/jobs` & `GET /v1/jobs/:id`
 */
export async function startHeadlessServer(
  project: LoadedAideProject,
  opts: HeadlessServerOptions = {}
): Promise<RunningHeadlessServer> {
  const host = opts.host ?? "127.0.0.1";
  const startedMs = Date.now();
  let jobsSubmitted = 0;
  let jobsCompleted = 0;
  let jobsFailed = 0;

  function readBody(req: http.IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      let data = "";
      req.on("data", (c) => (data += c));
      req.on("end", () => resolve(data));
      req.on("error", reject);
    });
  }

  async function executeJob(job: HeadlessJobRecord): Promise<void> {
    job.status = "running";
    job.startedAt = new Date().toISOString();
    saveJob(project.rootDir, job);
    try {
      if (job.kind === "flow") {
        job.result = runFlow(project, job.targetId, job.input);
      } else {
        job.result = await runAgentGraph(project, job.targetId, job.input);
      }
      job.status = "completed";
      jobsCompleted += 1;
    } catch (err) {
      job.status = "failed";
      job.error = err instanceof Error ? err.message : String(err);
      jobsFailed += 1;
    }
    job.finishedAt = new Date().toISOString();
    saveJob(project.rootDir, job);
  }

  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://127.0.0.1").pathname;

    if (pathname === "/healthz" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", project: project.manifest.name }));
      return;
    }
    if (pathname === "/readyz" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ready: true, agents: project.manifest.agents.length, flows: project.flows.length }));
      return;
    }
    if (pathname === "/metrics" && req.method === "GET") {
      const uptimeSec = Math.floor((Date.now() - startedMs) / 1000);
      const metrics = [
        "# HELP aide_uptime_seconds Headless server uptime in seconds",
        "# TYPE aide_uptime_seconds gauge",
        `aide_uptime_seconds ${uptimeSec}`,
        "# HELP aide_jobs_submitted_total Total background jobs submitted",
        "# TYPE aide_jobs_submitted_total counter",
        `aide_jobs_submitted_total ${jobsSubmitted}`,
        "# HELP aide_jobs_completed_total Total background jobs completed",
        "# TYPE aide_jobs_completed_total counter",
        `aide_jobs_completed_total ${jobsCompleted}`,
        "# HELP aide_jobs_failed_total Total background jobs failed",
        "# TYPE aide_jobs_failed_total counter",
        `aide_jobs_failed_total ${jobsFailed}`,
        "",
      ].join("\n");
      res.writeHead(200, { "Content-Type": "text/plain; version=0.0.4" });
      res.end(metrics);
      return;
    }

    if (opts.apiKey) {
      const auth = req.headers.authorization ?? "";
      if (auth !== `Bearer ${opts.apiKey}`) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
    }

    if (pathname === "/v1/jobs" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jobs: listHeadlessJobs(project.rootDir) }));
      return;
    }

    if (pathname === "/v1/jobs" && req.method === "POST") {
      const body = JSON.parse((await readBody(req)) || "{}") as {
        kind?: "agent" | "flow";
        targetId?: string;
        input?: Record<string, unknown>;
      };
      const kind = body.kind === "flow" ? "flow" : "agent";
      const targetId =
        body.targetId ??
        (kind === "flow" ? project.flows[0]?.id : project.manifest.agents[0]?.id) ??
        "default";
      const job: HeadlessJobRecord = {
        id: `job_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
        kind,
        targetId,
        input: body.input ?? {},
        status: "queued",
        createdAt: new Date().toISOString(),
      };
      jobsSubmitted += 1;
      saveJob(project.rootDir, job);
      void executeJob(job);
      res.writeHead(202, { "Content-Type": "application/json" });
      res.end(JSON.stringify(job));
      return;
    }

    if (pathname.startsWith("/v1/jobs/") && req.method === "GET") {
      const id = decodeURIComponent(pathname.slice("/v1/jobs/".length));
      const found = loadHeadlessJob(project.rootDir, id);
      if (!found) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Job not found" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(found));
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });

  await new Promise<void>((resolve) => server.listen(opts.port ?? 0, host, resolve));
  const addr = server.address() as { port: number };
  return {
    url: `http://${host}:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
