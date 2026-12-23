import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { resolveInProject } from "../harness/files.js";

export interface EditableFlowStep {
  id: string;
  name?: string;
  type: string;
  next?: string | string[];
  params?: Record<string, unknown>;
}

export interface EditableFlowDoc {
  apiVersion: string;
  kind: string;
  id: string;
  name?: string;
  trigger?: Record<string, unknown>;
  steps: EditableFlowStep[];
}

export interface FlowDagValidation {
  valid: boolean;
  errors: string[];
  topologicalOrder: string[];
}

/**
 * Validates that a flow's step graph has unique IDs, valid `next` targets, and no cycles (#74).
 */
export function validateFlowGraphDag(steps: EditableFlowStep[]): FlowDagValidation {
  const errors: string[] = [];
  const ids = new Set<string>();
  const adj = new Map<string, string[]>();

  for (const s of steps) {
    if (!s.id || !s.id.trim()) {
      errors.push("Step is missing a non-empty id");
      continue;
    }
    if (ids.has(s.id)) errors.push(`Duplicate step id "${s.id}"`);
    ids.add(s.id);
    const targets = Array.isArray(s.next) ? s.next : s.next ? [s.next] : [];
    adj.set(s.id, targets);
  }

  for (const [id, targets] of adj.entries()) {
    for (const t of targets) {
      if (!ids.has(t)) errors.push(`Step "${id}" references unknown next step "${t}"`);
    }
  }

  // Kahn's topological sort for cycle detection
  const inDegree = new Map<string, number>();
  for (const id of ids) inDegree.set(id, 0);
  for (const targets of adj.values()) {
    for (const t of targets) {
      if (inDegree.has(t)) inDegree.set(t, (inDegree.get(t) ?? 0) + 1);
    }
  }
  const queue = [...inDegree.entries()].filter(([, deg]) => deg === 0).map(([id]) => id);
  const order: string[] = [];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    order.push(cur);
    for (const next of adj.get(cur) ?? []) {
      if (!inDegree.has(next)) continue;
      const rem = (inDegree.get(next) ?? 1) - 1;
      inDegree.set(next, rem);
      if (rem === 0) queue.push(next);
    }
  }

  if (order.length !== ids.size) {
    errors.push("Cycle detected in automation flow step graph");
  }

  return { valid: errors.length === 0, errors, topologicalOrder: order };
}

export function loadEditableFlow(rootDir: string, relPath: string): EditableFlowDoc {
  const abs = resolveInProject(rootDir, relPath);
  const doc = YAML.parse(fs.readFileSync(abs, "utf8")) as EditableFlowDoc;
  if (!doc || !Array.isArray(doc.steps)) {
    throw new Error(`Invalid flow YAML at ${relPath}: missing steps array`);
  }
  return doc;
}

export function saveEditableFlow(rootDir: string, relPath: string, doc: EditableFlowDoc): FlowDagValidation {
  const check = validateFlowGraphDag(doc.steps);
  if (!check.valid) {
    throw new Error(`Flow DAG validation failed: ${check.errors.join("; ")}`);
  }
  const abs = resolveInProject(rootDir, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, YAML.stringify(doc), "utf8");
  return check;
}

export function addFlowStep(
  rootDir: string,
  relPath: string,
  step: EditableFlowStep,
  afterStepId?: string
): { doc: EditableFlowDoc; validation: FlowDagValidation } {
  const doc = loadEditableFlow(rootDir, relPath);
  if (afterStepId) {
    const idx = doc.steps.findIndex((s) => s.id === afterStepId);
    if (idx >= 0) {
      doc.steps.splice(idx + 1, 0, step);
    } else {
      doc.steps.push(step);
    }
  } else {
    doc.steps.push(step);
  }
  const validation = saveEditableFlow(rootDir, relPath, doc);
  return { doc, validation };
}

export function removeFlowStep(
  rootDir: string,
  relPath: string,
  stepId: string
): { doc: EditableFlowDoc; validation: FlowDagValidation } {
  const doc = loadEditableFlow(rootDir, relPath);
  doc.steps = doc.steps
    .filter((s) => s.id !== stepId)
    .map((s) => {
      if (s.next === stepId) return { ...s, next: undefined };
      if (Array.isArray(s.next)) return { ...s, next: s.next.filter((t) => t !== stepId) };
      return s;
    });
  const validation = saveEditableFlow(rootDir, relPath, doc);
  return { doc, validation };
}
