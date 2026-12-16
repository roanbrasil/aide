import net from "node:net";
import YAML from "yaml";
import type { LoadedAideProject } from "../types.js";
import { getNextCronRun } from "../schedule/scheduler.js";

// --- 51. Docker Compose Generator for AIDE Projects ---
export function generateDockerCompose(
  project: LoadedAideProject,
  opts: { includeOllama?: boolean; includePgvector?: boolean; port?: number } = {}
): string {
  const port = opts.port ?? 4330;
  const services: Record<string, unknown> = {
    aide_headless: {
      image: "node:20-alpine",
      working_dir: "/workspace",
      command: ["npx", "aide", "serve", "--host", "0.0.0.0", "--port", String(port)],
      ports: [`${port}:${port}`],
      volumes: [".:/workspace:ro"],
      environment: {
        AIDE_PROJECT: project.manifest.name,
        ...(opts.includeOllama ? { OLLAMA_HOST: "http://ollama:11434" } : {}),
      },
      healthcheck: {
        test: ["CMD", "wget", "-qO-", `http://127.0.0.1:${port}/healthz`],
        interval: "15s",
        timeout: "5s",
        retries: 3,
      },
    },
  };
  if (opts.includeOllama) {
    services.ollama = { image: "ollama/ollama:latest", ports: ["11434:11434"] };
  }
  if (opts.includePgvector) {
    services.pgvector = {
      image: "pgvector/pgvector:pg16",
      environment: { POSTGRES_DB: "aide", POSTGRES_USER: "aide", POSTGRES_PASSWORD: "${PG_PASSWORD:-changeme}" },
      ports: ["5432:5432"],
    };
  }
  return YAML.stringify({ version: "3.9", services });
}

// --- 52. Kubernetes Deployment & Probe Manifest Generator ---
export function generateKubernetesManifests(
  project: LoadedAideProject,
  opts: { image?: string; replicas?: number; port?: number } = {}
): string {
  const name = project.manifest.name.toLowerCase().replace(/[^a-z0-9-]/g, "-");
  const port = opts.port ?? 4330;
  const deployment = {
    apiVersion: "apps/v1",
    kind: "Deployment",
    metadata: { name, labels: { app: name, "managed-by": "aide" } },
    spec: {
      replicas: opts.replicas ?? 2,
      selector: { matchLabels: { app: name } },
      template: {
        metadata: { labels: { app: name } },
        spec: {
          securityContext: { runAsNonRoot: true, runAsUser: 1000 },
          containers: [
            {
              name,
              image: opts.image ?? `registry.internal/${name}:0.8.0`,
              ports: [{ containerPort: port }],
              livenessProbe: { httpGet: { path: "/healthz", port }, initialDelaySeconds: 10, periodSeconds: 15 },
              readinessProbe: { httpGet: { path: "/readyz", port }, initialDelaySeconds: 5, periodSeconds: 10 },
              resources: { requests: { cpu: "250m", memory: "512Mi" }, limits: { cpu: "1000m", memory: "2Gi" } },
            },
          ],
        },
      },
    },
  };
  const service = {
    apiVersion: "v1",
    kind: "Service",
    metadata: { name },
    spec: { selector: { app: name }, ports: [{ port: 80, targetPort: port }] },
  };
  return `${YAML.stringify(deployment)}---\n${YAML.stringify(service)}`;
}

// --- 53. GitHub Actions CI Workflow Generator ---
export function generateAideCiWorkflow(projectName: string, regulated = false): string {
  return YAML.stringify({
    name: `AIDE Verify (${projectName})`,
    on: { push: { branches: ["main"] }, pull_request: {} },
    jobs: {
      verify: {
        "runs-on": "ubuntu-latest",
        steps: [
          { uses: "actions/checkout@v4" },
          { uses: "actions/setup-node@v4", with: { "node-version": "20" } },
          { name: "Validate Schemas", run: "npx aide validate" },
          { name: "Policy & Guardrail Check", run: "npx aide policy check" },
          { name: "OWASP LLM Red-Team", run: "npx aide redteam run" },
          {
            name: "Run Evals & Verify Gate",
            run: regulated ? "npx aide verify --profile regulated" : "npx aide verify",
          },
        ],
      },
    },
  });
}

// --- 54. Cron Expression Human Explainer ---
export function explainCronExpression(
  expr: string,
  upcomingCount = 3,
  fromDate: Date = new Date()
): { expression: string; description: string; upcomingUtc: string[] } {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`Invalid 5-field cron expression: "${expr}"`);
  const [min, hour, dom, mon, dow] = parts;
  const description = `At minute ${min}, hour ${hour}, day-of-month ${dom}, month ${mon}, day-of-week ${dow} (UTC)`;

  const upcomingUtc: string[] = [];
  let cursor = fromDate;
  for (let i = 0; i < Math.max(1, upcomingCount); i++) {
    const next = getNextCronRun(expr, cursor);
    upcomingUtc.push(next.toISOString());
    cursor = next;
  }
  return { expression: expr, description, upcomingUtc };
}

// --- 55. Port Availability Scanner ---
export function findAvailablePort(startPort = 4310, host = "127.0.0.1", maxTries = 50): Promise<number> {
  return new Promise((resolve, reject) => {
    let port = startPort;
    let tried = 0;

    function probe() {
      if (tried >= maxTries) {
        reject(new Error(`No available port found in range ${startPort}-${startPort + maxTries - 1}`));
        return;
      }
      const srv = net.createServer();
      srv.unref();
      srv.on("error", () => {
        port += 1;
        tried += 1;
        probe();
      });
      srv.listen(port, host, () => {
        const chosen = (srv.address() as { port: number }).port;
        srv.close(() => resolve(chosen));
      });
    }
    probe();
  });
}
