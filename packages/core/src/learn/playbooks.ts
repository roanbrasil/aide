import fs from "node:fs";
import path from "node:path";

export interface PlaybookStep {
  id: string;
  title: string;
  command: string;
  description: string;
  checkFile?: string; // relative path in project that marks step auto-verified
}

export interface FdePlaybook {
  id: string;
  title: string;
  level: "beginner" | "intermediate" | "advanced";
  estimatedMinutes: number;
  summary: string;
  steps: PlaybookStep[];
}

export interface PlaybookProgress {
  playbookId: string;
  title: string;
  completedStepIds: string[];
  totalSteps: number;
  completionPct: number;
}

export const BUILTIN_FDE_PLAYBOOKS: FdePlaybook[] = [
  {
    id: "fde-quickstart",
    title: "FDE Quickstart: Validate, Eval & Harden an Agent",
    level: "beginner",
    estimatedMinutes: 10,
    summary: "Walk through AIDE's Git-first lifecycle from schema validation to real evals and OWASP red-teaming.",
    steps: [
      {
        id: "has-manifest",
        title: "Verify aide.yaml project manifest",
        command: "aide validate",
        description: "Ensure aide.yaml and all specs pass JSON Schema validation.",
        checkFile: "aide.yaml",
      },
      {
        id: "has-evals",
        title: "Run regression evaluation suite",
        command: "aide eval",
        description: "Execute real agent graph tests against your eval dataset.",
        checkFile: "evals",
      },
      {
        id: "has-policies",
        title: "Enforce safety guardrails & red-team probes",
        command: "aide policy check && aide redteam run",
        description: "Validate PII redaction, tool allowlists, and OWASP LLM Top 10 resilience.",
        checkFile: "policies",
      },
    ],
  },
  {
    id: "airgap-rag-local",
    title: "Air-Gap Local RAG with Ollama & Knowledge Base",
    level: "intermediate",
    estimatedMinutes: 15,
    summary: "Build a zero-egress RAG pipeline using local Ollama bge-m3 embeddings and a Git-versioned Knowledge Base.",
    steps: [
      {
        id: "check-local-models",
        title: "Inspect local GPU & Ollama models",
        command: "aide local-models status",
        description: "Confirm your local hardware and installed Ollama models.",
      },
      {
        id: "create-kb",
        title: "Author Knowledge Base articles",
        command: 'aide kb add onboarding --title "Client Onboarding" --body "..."',
        description: "Store Markdown runbooks with YAML frontmatter under knowledge/.",
        checkFile: "knowledge",
      },
      {
        id: "index-rag",
        title: "Index Knowledge Base into local vector store",
        command: "aide kb sync-rag --model bge-m3",
        description: "Embed and store vectors under .aide/vectors/ for offline semantic search.",
        checkFile: ".aide/vectors",
      },
    ],
  },
  {
    id: "production-delivery",
    title: "Production Delivery, Cloud Tunnels & Headless Serving",
    level: "advanced",
    estimatedMinutes: 20,
    summary: "Connect safely to private cloud databases, package edge/air-gap bundles, and serve headless jobs with Prometheus metrics.",
    steps: [
      {
        id: "configure-tunnel",
        title: "Configure a secure localhost database tunnel",
        command: "aide tunnel tools && aide tunnel list",
        description: "Define SSH Bastion, AWS SSM, GCP IAP, K8s, or Cloudflare tunnels in .aide/tunnels.yaml.",
        checkFile: ".aide/tunnels.yaml",
      },
      {
        id: "register-model",
        title: "Version and promote your model in the Model Registry",
        command: "aide registry list",
        description: "Track SHA-256 digests and named approvers in .aide/model-registry.yaml.",
        checkFile: ".aide/model-registry.yaml",
      },
      {
        id: "serve-headless",
        title: "Launch Production Headless Server",
        command: "aide serve --port 4330",
        description: "Expose /healthz, /readyz, Prometheus /metrics, and persistent /v1/jobs.",
      },
    ],
  },
];

function getProgressFile(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "learn-progress.json");
}

function loadManualCompletions(rootDir: string): Record<string, string[]> {
  const file = getProgressFile(rootDir);
  if (!fs.existsSync(file)) return {};
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, string[]>;
  } catch {
    return {};
  }
}

export function markPlaybookStepComplete(rootDir: string, playbookId: string, stepId: string): PlaybookProgress {
  const data = loadManualCompletions(rootDir);
  const current = new Set(data[playbookId] ?? []);
  current.add(stepId);
  data[playbookId] = [...current];
  const file = getProgressFile(rootDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2), "utf8");
  return evaluatePlaybookProgress(rootDir, playbookId);
}

/**
 * Evaluates live playbook progress against real files in `rootDir` plus recorded manual completions.
 */
export function evaluatePlaybookProgress(rootDir: string, playbookId: string): PlaybookProgress {
  const pb = BUILTIN_FDE_PLAYBOOKS.find((p) => p.id === playbookId);
  if (!pb) throw new Error(`Unknown playbook "${playbookId}".`);
  const manual = new Set(loadManualCompletions(rootDir)[playbookId] ?? []);
  const completed: string[] = [];

  for (const step of pb.steps) {
    const fileOk = step.checkFile ? fs.existsSync(path.join(path.resolve(rootDir), step.checkFile)) : false;
    if (fileOk || manual.has(step.id)) completed.push(step.id);
  }

  return {
    playbookId: pb.id,
    title: pb.title,
    completedStepIds: completed,
    totalSteps: pb.steps.length,
    completionPct: pb.steps.length > 0 ? Math.round((completed.length / pb.steps.length) * 100) : 100,
  };
}

export function listPlaybookProgress(rootDir: string): PlaybookProgress[] {
  return BUILTIN_FDE_PLAYBOOKS.map((pb) => evaluatePlaybookProgress(rootDir, pb.id));
}
