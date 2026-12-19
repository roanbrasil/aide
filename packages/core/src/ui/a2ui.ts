import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const A2UI_API_VERSION = "a2ui/v1" as const;

export const A2UI_COMPONENT_TYPES = [
  "metric_grid",
  "table",
  "chart_bar",
  "approval_form",
  "checklist",
  "diff_preview",
  "code_block",
  "callout",
  "action_bar",
] as const;

export type A2UIComponentType = (typeof A2UI_COMPONENT_TYPES)[number];

export interface A2UIComponent {
  id: string;
  type: A2UIComponentType;
  title?: string;
  props: Record<string, unknown>;
}

export interface A2UISurface {
  apiVersion: typeof A2UI_API_VERSION;
  surfaceId: string;
  title: string;
  subtitle?: string;
  sourceAgent?: string;
  status?: "active" | "resolved";
  createdAt: string;
  components: A2UIComponent[];
  lastAction?: A2UIActionRecord;
}

export interface A2UIActionRecord {
  actionId: string;
  surfaceId: string;
  actor: string;
  values: Record<string, unknown>;
  submittedAt: string;
}

export interface A2UIValidationResult {
  valid: boolean;
  errors: string[];
  surface?: A2UISurface;
}

const UNSAFE_HTML_RE = /<\s*script\b|javascript\s*:|on[a-z]+\s*=/i;

function scanUnsafeStrings(value: unknown, trail = "root"): string[] {
  const issues: string[] = [];
  if (typeof value === "string") {
    if (UNSAFE_HTML_RE.test(value)) {
      issues.push(`Unsafe script/handler pattern rejected at ${trail}`);
    }
    return issues;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      issues.push(...scanUnsafeStrings(value[i], `${trail}[${i}]`));
    }
    return issues;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      issues.push(...scanUnsafeStrings(v, `${trail}.${k}`));
    }
  }
  return issues;
}

/**
 * Strictly validates a declarative A2UI surface against the safe component catalog.
 * Rejects unknown component types, malformed shapes, and any raw script/XSS patterns.
 */
export function validateA2UISurface(raw: unknown): A2UIValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== "object") {
    return { valid: false, errors: ["A2UI surface must be a JSON object"] };
  }
  const obj = raw as Record<string, unknown>;
  if (obj.apiVersion !== A2UI_API_VERSION) {
    errors.push(`Unsupported apiVersion "${String(obj.apiVersion ?? "")}"; expected "${A2UI_API_VERSION}"`);
  }
  if (typeof obj.title !== "string" || !obj.title.trim()) {
    errors.push("Surface requires a non-empty string title");
  }
  if (!Array.isArray(obj.components) || obj.components.length === 0) {
    errors.push("Surface requires a non-empty components array");
  } else if (obj.components.length > 50) {
    errors.push("Surface exceeds maximum of 50 components");
  }

  const allowedSet = new Set<string>(A2UI_COMPONENT_TYPES);
  const normalizedComponents: A2UIComponent[] = [];

  if (Array.isArray(obj.components)) {
    obj.components.forEach((c, idx) => {
      if (!c || typeof c !== "object") {
        errors.push(`components[${idx}] must be an object`);
        return;
      }
      const comp = c as Record<string, unknown>;
      const type = String(comp.type ?? "");
      if (!allowedSet.has(type)) {
        errors.push(`components[${idx}] has unsupported type "${type}"`);
        return;
      }
      const props = comp.props && typeof comp.props === "object" ? (comp.props as Record<string, unknown>) : {};
      normalizedComponents.push({
        id: typeof comp.id === "string" && comp.id.trim() ? comp.id.trim() : `cmp_${idx + 1}`,
        type: type as A2UIComponentType,
        title: typeof comp.title === "string" ? comp.title : undefined,
        props,
      });
    });
  }

  errors.push(...scanUnsafeStrings(obj));

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const surface: A2UISurface = {
    apiVersion: A2UI_API_VERSION,
    surfaceId:
      typeof obj.surfaceId === "string" && obj.surfaceId.trim()
        ? obj.surfaceId.trim().replace(/[^a-zA-Z0-9._-]/g, "_")
        : `a2ui_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`,
    title: String(obj.title).trim(),
    subtitle: typeof obj.subtitle === "string" ? obj.subtitle : undefined,
    sourceAgent: typeof obj.sourceAgent === "string" ? obj.sourceAgent : undefined,
    status: obj.status === "resolved" ? "resolved" : "active",
    createdAt: typeof obj.createdAt === "string" ? obj.createdAt : new Date().toISOString(),
    components: normalizedComponents,
  };

  return { valid: true, errors: [], surface };
}

/**
 * Extracts all valid A2UI surfaces embedded inside fenced ```a2ui or ```json blocks of agent text.
 */
export function extractA2UIFromText(text: string): { surfaces: A2UISurface[]; errors: string[] } {
  const surfaces: A2UISurface[] = [];
  const errors: string[] = [];
  const fenceRe = /```(?:a2ui|json)\s*\n([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;

  while ((match = fenceRe.exec(text)) !== null) {
    const body = match[1].trim();
    if (!body.includes(A2UI_API_VERSION)) continue;
    try {
      const parsed = JSON.parse(body);
      const res = validateA2UISurface(parsed);
      if (res.valid && res.surface) {
        surfaces.push(res.surface);
      } else {
        errors.push(...res.errors);
      }
    } catch (err) {
      errors.push(`Failed to parse A2UI JSON block: ${(err as Error).message}`);
    }
  }
  return { surfaces, errors };
}

function a2uiDir(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".aide", "runs", "a2ui");
}

/**
 * Validates and persists an A2UI surface to `.aide/runs/a2ui/<surfaceId>.json`.
 */
export function saveA2UISurface(rootDir: string, raw: unknown): A2UISurface {
  const res = validateA2UISurface(raw);
  if (!res.valid || !res.surface) {
    throw new Error(`Invalid A2UI surface: ${res.errors.join("; ")}`);
  }
  const dir = a2uiDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${res.surface.surfaceId}.json`);
  fs.writeFileSync(file, JSON.stringify(res.surface, null, 2), "utf8");
  return res.surface;
}

/**
 * Lists all persisted A2UI surfaces in the project, newest first.
 */
export function listA2UISurfaces(rootDir: string): A2UISurface[] {
  const dir = a2uiDir(rootDir);
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
  const out: A2UISurface[] = [];
  for (const f of files) {
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as A2UISurface;
      if (parsed && parsed.apiVersion === A2UI_API_VERSION) out.push(parsed);
    } catch {
      // ignore corrupted files
    }
  }
  return out.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/**
 * Records a user interaction on an A2UI widget (e.g. approval form submission or action button click).
 */
export function submitA2UIAction(
  rootDir: string,
  input: { surfaceId: string; actionId: string; actor?: string; values?: Record<string, unknown> }
): { record: A2UIActionRecord; surface?: A2UISurface } {
  const dir = a2uiDir(rootDir);
  fs.mkdirSync(dir, { recursive: true });
  const safeId = input.surfaceId.replace(/[^a-zA-Z0-9._-]/g, "_");
  const record: A2UIActionRecord = {
    actionId: input.actionId,
    surfaceId: safeId,
    actor: input.actor?.trim() || "user",
    values: input.values ?? {},
    submittedAt: new Date().toISOString(),
  };
  fs.appendFileSync(path.join(dir, "actions.jsonl"), JSON.stringify(record) + "\n", "utf8");

  const surfaceFile = path.join(dir, `${safeId}.json`);
  let updated: A2UISurface | undefined;
  if (fs.existsSync(surfaceFile)) {
    const surface = JSON.parse(fs.readFileSync(surfaceFile, "utf8")) as A2UISurface;
    surface.lastAction = record;
    surface.status = "resolved";
    fs.writeFileSync(surfaceFile, JSON.stringify(surface, null, 2), "utf8");
    updated = surface;
  }
  return { record, surface: updated };
}
