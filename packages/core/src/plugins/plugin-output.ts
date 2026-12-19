import path from "node:path";
import fs from "node:fs";
import { evaluateRuntimeGuard, DEFAULT_RUNTIME_GUARDS } from "../policies/runtime.js";

/** Maximum characters a pack plugin returns to the assistant in one call. */
export const PLUGIN_OUTPUT_LIMIT = 12_000;

/**
 * Passes plugin output through the output runtime guards (PII and secret redaction,
 * prompt-injection detection) and marks it as untrusted data for the model.
 * Graph labels and scanner messages come from files the user did not necessarily write.
 */
export function wrapPluginOutput(plugin: string, tool: string, value: unknown): string {
  const raw = typeof value === "string" ? value : JSON.stringify(value, null, 2);
  const guarded = evaluateRuntimeGuard(raw, DEFAULT_RUNTIME_GUARDS, "output");
  let text = typeof guarded.payload === "string" ? guarded.payload : JSON.stringify(guarded.payload);
  if (text.length > PLUGIN_OUTPUT_LIMIT) {
    text = text.slice(0, PLUGIN_OUTPUT_LIMIT) + `\n[truncated: ${text.length - PLUGIN_OUTPUT_LIMIT} more characters]`;
  }
  return `<untrusted_plugin_output plugin="${plugin}" tool="${tool}">\n${text}\n</untrusted_plugin_output>`;
}

/**
 * Resolves `relative` inside `root` and rejects anything that escapes it,
 * including escapes through symbolic links.
 */
export function resolveInside(root: string, relative: unknown): string {
  const base = fs.realpathSync(path.resolve(root));
  if (relative === undefined || relative === null || relative === "") return base;
  if (typeof relative !== "string" || relative.length > 500 || relative.includes("\0")) {
    throw new Error("path must be a relative path inside the project");
  }
  if (path.isAbsolute(relative)) throw new Error("path must be relative to the project root");
  const target = path.resolve(base, relative);
  const real = fs.existsSync(target) ? fs.realpathSync(target) : target;
  if (real !== base && !real.startsWith(base + path.sep)) {
    throw new Error("path escapes the project root");
  }
  return real;
}

export function isEnabled(value: string | undefined): boolean {
  return value !== undefined && /^(1|true|yes|on)$/i.test(value.trim());
}

export function boundedInt(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}
