import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import type { LoadedAideProject } from "../types.js";

export type ProjectModeId =
  | "agent"
  | "rag"
  | "ml"
  | "dl"
  | "notebook"
  | "code"
  | "media"
  | "governance"
  | "blank";

export type StudioWorkspaceId = "home" | "build" | "board" | "evals" | "guard" | "ship";

export interface ProjectModeSpec {
  id: ProjectModeId;
  name: string;
  description: string;
  workspaces: StudioWorkspaceId[];
  defaultView: "visual" | "split" | "code";
  showAgentCanvas: boolean;
  showFlows: boolean;
  recommendedTemplates: string[];
}

export const ALL_WORKSPACES: StudioWorkspaceId[] = ["home", "build", "board", "evals", "guard", "ship"];

/**
 * Data-driven Project Modes catalogue (#124).
 * Declares workspaces, default editor view, and canvas capabilities per mode.
 */
export const PROJECT_MODES: Record<ProjectModeId, ProjectModeSpec> = {
  agent: {
    id: "agent",
    name: "AI Agent",
    description: "Agent graphs, n8n-style flows, eval suites, guardrails, squads, and VPC deploy",
    workspaces: ["home", "build", "board", "evals", "guard", "ship"],
    defaultView: "split",
    showAgentCanvas: true,
    showFlows: true,
    recommendedTemplates: ["starter", "agent-harness"],
  },
  rag: {
    id: "rag",
    name: "RAG & Knowledge",
    description: "Document indexing, retrieval pipelines, grounding evals, and local models",
    workspaces: ["home", "build", "evals", "guard", "ship"],
    defaultView: "split",
    showAgentCanvas: true,
    showFlows: false,
    recommendedTemplates: ["rag-assistant"],
  },
  ml: {
    id: "ml",
    name: "Machine Learning",
    description: "Tabular datasets, training scripts, metrics, and model supply-chain scanning",
    workspaces: ["home", "build", "evals", "guard"],
    defaultView: "code",
    showAgentCanvas: false,
    showFlows: false,
    recommendedTemplates: ["ml-tabular"],
  },
  dl: {
    id: "dl",
    name: "Deep Learning",
    description: "PyTorch training loops, checkpoints, hardware checks, and artifact security",
    workspaces: ["home", "build", "evals", "guard"],
    defaultView: "code",
    showAgentCanvas: false,
    showFlows: false,
    recommendedTemplates: ["dl-vision"],
  },
  notebook: {
    id: "notebook",
    name: "Notebook & Research",
    description: "Interactive notebooks, exploratory analysis, and reproducible experiments",
    workspaces: ["home", "build", "evals"],
    defaultView: "code",
    showAgentCanvas: false,
    showFlows: false,
    recommendedTemplates: ["notebook"],
  },
  code: {
    id: "code",
    name: "Code (Python / Rust)",
    description: "Focused code editor, terminal, linter, and AI coding assistant without canvas chrome",
    workspaces: ["home", "build", "board", "guard"],
    defaultView: "code",
    showAgentCanvas: false,
    showFlows: false,
    recommendedTemplates: ["rust-knn"],
  },
  media: {
    id: "media",
    name: "AI Media Studio",
    description: "Multimodal generation, asset pipelines, and review workflows",
    workspaces: ["home", "build", "board"],
    defaultView: "code",
    showAgentCanvas: false,
    showFlows: false,
    recommendedTemplates: ["blank"],
  },
  governance: {
    id: "governance",
    name: "Governance & Audit",
    description: "OWASP-LLM security scans, PII guardrails, System Cards, and release gates",
    workspaces: ["home", "evals", "guard", "ship"],
    defaultView: "code",
    showAgentCanvas: false,
    showFlows: false,
    recommendedTemplates: ["starter"],
  },
  blank: {
    id: "blank",
    name: "Blank Project",
    description: "Minimal workspace with editor and AI assistant",
    workspaces: ["home", "build"],
    defaultView: "code",
    showAgentCanvas: false,
    showFlows: false,
    recommendedTemplates: ["blank"],
  },
};

export interface EffectiveModeConfig {
  modes: ProjectModeId[];
  showAll: boolean;
  workspaces: StudioWorkspaceId[];
  defaultView: "visual" | "split" | "code";
  showAgentCanvas: boolean;
  showFlows: boolean;
}

function normalizeModeList(raw: unknown): ProjectModeId[] {
  const arr = Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : [];
  return arr
    .map((m) => String(m).trim().toLowerCase() as ProjectModeId)
    .filter((m) => m in PROJECT_MODES);
}

/**
 * Infers the active mode(s) from `aide.yaml` `mode` field, or heuristically
 * from existing project structure when `mode` is omitted (#124).
 */
export function inferProjectModes(project: LoadedAideProject): ProjectModeId[] {
  const explicit = normalizeModeList((project.manifest as unknown as { mode?: unknown }).mode);
  if (explicit.length > 0) return explicit;

  const modes: ProjectModeId[] = [];
  if (project.manifest.agents.length > 0 || project.flows.length > 0) modes.push("agent");
  if (fs.existsSync(path.join(project.rootDir, "knowledge"))) modes.push("rag");
  if (fs.existsSync(path.join(project.rootDir, "Cargo.toml"))) modes.push("code");
  if (
    modes.length === 0 &&
    fs.existsSync(project.rootDir) &&
    fs.readdirSync(project.rootDir).some((f) => f.endsWith(".ipynb"))
  ) {
    modes.push("notebook");
  }
  if (modes.length === 0 && fs.existsSync(path.join(project.rootDir, "data"))) modes.push("ml");
  return modes.length > 0 ? modes : ["agent"];
}

/** Combines one or more modes into a single UI/tool capability configuration (#124). */
export function resolveEffectiveModeConfig(
  modes: ProjectModeId[],
  options: { showAll?: boolean } = {}
): EffectiveModeConfig {
  const active = modes.length > 0 ? modes : (["agent"] as ProjectModeId[]);
  if (options.showAll) {
    return {
      modes: active,
      showAll: true,
      workspaces: [...ALL_WORKSPACES],
      defaultView: "split",
      showAgentCanvas: true,
      showFlows: true,
    };
  }

  const wsSet = new Set<StudioWorkspaceId>();
  let showAgentCanvas = false;
  let showFlows = false;
  let defaultView: "visual" | "split" | "code" = "code";

  for (const id of active) {
    const spec = PROJECT_MODES[id];
    if (!spec) continue;
    for (const w of spec.workspaces) wsSet.add(w);
    if (spec.showAgentCanvas) showAgentCanvas = true;
    if (spec.showFlows) showFlows = true;
    if (spec.defaultView === "split") defaultView = "split";
    else if (spec.defaultView === "visual" && defaultView === "code") defaultView = "visual";
  }

  const ordered = ALL_WORKSPACES.filter((w) => wsSet.has(w));
  return {
    modes: active,
    showAll: false,
    workspaces: ordered.length > 0 ? ordered : ["home", "build"],
    defaultView,
    showAgentCanvas,
    showFlows,
  };
}

/** Updates only `mode` in `aide.yaml` without touching any other project file (#124). */
export function setProjectMode(rootDir: string, mode: ProjectModeId | ProjectModeId[]): ProjectModeId[] {
  const normalized = normalizeModeList(mode);
  if (normalized.length === 0) {
    throw new Error(`Invalid project mode. Valid modes: ${Object.keys(PROJECT_MODES).join(", ")}`);
  }
  const manifestPath = path.join(rootDir, "aide.yaml");
  const raw = YAML.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
  raw.mode = normalized.length === 1 ? normalized[0] : normalized;
  fs.writeFileSync(manifestPath, YAML.stringify(raw), "utf8");
  return normalized;
}
