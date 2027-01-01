export interface StateDiffChange {
  before: unknown;
  after: unknown;
}

export interface StateDiff {
  added: Record<string, unknown>;
  removed: Record<string, unknown>;
  changed: Record<string, StateDiffChange>;
  unchanged: string[];
  hasChanges: boolean;
}

export interface WatchEvaluationResult {
  expression: string;
  found: boolean;
  value: unknown;
  error?: string;
}

export interface DebugTraceStep {
  nodeId?: string;
  stepIndex?: number;
  input?: unknown;
  output?: unknown;
  state?: unknown;
}

export interface ForkedExecutionInput {
  stepIndex: number;
  nodeId?: string;
  baseState: Record<string, unknown>;
  input: Record<string, unknown>;
  diff: StateDiff;
  overriddenKeys: string[];
}

const FORBIDDEN_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);
const VALID_IDENT_SEGMENT = /^[A-Za-z_$][A-Za-z0-9_$-]*$/;
const VALID_INDEX_SEGMENT = /^(?:0|[1-9][0-9]*)$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function toRecord(value: unknown): Record<string, unknown> {
  return isPlainObject(value) ? value : {};
}

function deepEqual(a: unknown, b: unknown, seen = new WeakMap<object, WeakSet<object>>()): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== "object" || typeof b !== "object") return false;

  if (a instanceof Date && b instanceof Date) {
    return Object.is(a.getTime(), b.getTime());
  }
  if (a instanceof Date || b instanceof Date) return false;

  const prev = seen.get(a);
  if (prev?.has(b)) return true;
  if (prev) {
    prev.add(b);
  } else {
    seen.set(a, new WeakSet([b]));
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i], seen)) return false;
    }
    return true;
  }

  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  const keysA = Object.keys(recA);
  const keysB = Object.keys(recB);
  if (keysA.length !== keysB.length) return false;

  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(recB, key)) return false;
    if (!deepEqual(recA[key], recB[key], seen)) return false;
  }
  return true;
}

function deepClone<T>(value: T): T {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (Array.isArray(value)) return value.map((item) => deepClone(item)) as T;
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value)) {
      if (FORBIDDEN_SEGMENTS.has(key)) continue;
      out[key] = deepClone(value[key]);
    }
    return out as T;
  }
  return value;
}

function parseWatchPath(expression: string): { segments?: string[]; error?: string } {
  const trimmed = expression.trim();
  if (!trimmed) {
    return { error: "Empty watch expression" };
  }

  // Normalize simple numeric bracket access like items[0].name -> items.0.name
  const normalized = trimmed.replace(/\[(\d+)\]/g, ".$1");
  if (normalized.startsWith(".") || normalized.endsWith(".") || normalized.includes("..")) {
    return { error: "Invalid watch expression syntax" };
  }

  const segments = normalized.split(".");
  for (const segment of segments) {
    if (FORBIDDEN_SEGMENTS.has(segment)) {
      return { error: `Blocked unsafe path segment: ${segment}` };
    }
    if (!VALID_IDENT_SEGMENT.test(segment) && !VALID_INDEX_SEGMENT.test(segment)) {
      return { error: "Invalid watch expression syntax" };
    }
  }

  return { segments };
}

function deepMergeInto(target: Record<string, unknown>, source: Record<string, unknown>): void {
  for (const key of Object.keys(source)) {
    if (FORBIDDEN_SEGMENTS.has(key)) {
      throw new Error(`Blocked unsafe override key: ${key}`);
    }
    const incoming = source[key];
    const existing = target[key];
    if (isPlainObject(existing) && isPlainObject(incoming)) {
      deepMergeInto(existing, incoming);
    } else {
      target[key] = deepClone(incoming);
    }
  }
}

function setNestedPath(target: Record<string, unknown>, pathKey: string, value: unknown): void {
  const segments = pathKey.split(".");
  if (segments.some((seg) => !seg || FORBIDDEN_SEGMENTS.has(seg))) {
    throw new Error(`Blocked unsafe override path: ${pathKey}`);
  }
  let current: Record<string, unknown> = target;
  for (let i = 0; i < segments.length - 1; i++) {
    const seg = segments[i];
    const next = current[seg];
    if (!isPlainObject(next)) {
      current[seg] = {};
    }
    current = current[seg] as Record<string, unknown>;
  }
  const leaf = segments[segments.length - 1];
  const existing = current[leaf];
  if (isPlainObject(existing) && isPlainObject(value)) {
    deepMergeInto(existing, value);
  } else {
    current[leaf] = deepClone(value);
  }
}

/**
 * Computes a structural diff between two state objects, classifying top-level keys
 * into added, removed, changed (with before/after values), and unchanged.
 */
export function computeStateDiff(before: unknown, after: unknown): StateDiff {
  const beforeObj = toRecord(before);
  const afterObj = toRecord(after);

  const allKeys = Array.from(new Set([...Object.keys(beforeObj), ...Object.keys(afterObj)])).sort();
  const added: Record<string, unknown> = {};
  const removed: Record<string, unknown> = {};
  const changed: Record<string, StateDiffChange> = {};
  const unchanged: string[] = [];

  for (const key of allKeys) {
    const inBefore = Object.prototype.hasOwnProperty.call(beforeObj, key);
    const inAfter = Object.prototype.hasOwnProperty.call(afterObj, key);

    if (!inBefore && inAfter) {
      added[key] = afterObj[key];
    } else if (inBefore && !inAfter) {
      removed[key] = beforeObj[key];
    } else if (!deepEqual(beforeObj[key], afterObj[key])) {
      changed[key] = { before: beforeObj[key], after: afterObj[key] };
    } else {
      unchanged.push(key);
    }
  }

  const hasChanges =
    Object.keys(added).length > 0 ||
    Object.keys(removed).length > 0 ||
    Object.keys(changed).length > 0;

  return { added, removed, changed, unchanged, hasChanges };
}

/**
 * Safely evaluates dot-path watch expressions (e.g. "claim.amount", "user.tier", "items.0.id")
 * against a state object without using eval or accessing prototype properties.
 */
export function evaluateWatchExpressions(
  state: unknown,
  expressions: readonly string[]
): WatchEvaluationResult[] {
  return expressions.map((expression) => {
    const parsed = parseWatchPath(expression);
    if (parsed.error || !parsed.segments) {
      return {
        expression,
        found: false,
        value: undefined,
        error: parsed.error ?? "Invalid watch expression syntax",
      };
    }

    let current: unknown = state;
    for (const segment of parsed.segments) {
      if (current === null || current === undefined || typeof current !== "object") {
        return { expression, found: false, value: undefined };
      }

      if (Array.isArray(current)) {
        if (!VALID_INDEX_SEGMENT.test(segment)) {
          return { expression, found: false, value: undefined };
        }
        const index = Number(segment);
        if (index < 0 || index >= current.length) {
          return { expression, found: false, value: undefined };
        }
        current = current[index];
        continue;
      }

      if (!Object.prototype.hasOwnProperty.call(current, segment)) {
        return { expression, found: false, value: undefined };
      }
      current = (current as Record<string, unknown>)[segment];
    }

    return { expression, found: true, value: current };
  });
}

/**
 * Prepares a forked execution input from a trace step by cloning the step's input state
 * (falling back to the previous step's output or step state) and applying optional overrides.
 */
export function buildForkedInput(
  traceSteps: readonly DebugTraceStep[],
  stepIndex: number,
  stateOverrides: Record<string, unknown> = {}
): ForkedExecutionInput {
  if (!Array.isArray(traceSteps) || traceSteps.length === 0) {
    throw new RangeError("Cannot fork from an empty trace");
  }
  if (!Number.isInteger(stepIndex) || stepIndex < 0 || stepIndex >= traceSteps.length) {
    throw new RangeError(`stepIndex ${stepIndex} is out of bounds for trace with ${traceSteps.length} steps`);
  }

  const step = traceSteps[stepIndex];
  const rawBase = isPlainObject(step.input)
    ? step.input
    : stepIndex > 0 && isPlainObject(traceSteps[stepIndex - 1]?.output)
      ? (traceSteps[stepIndex - 1].output as Record<string, unknown>)
      : isPlainObject(step.state)
        ? step.state
        : {};

  const baseState = deepClone(rawBase);
  const input = deepClone(rawBase);
  const overriddenKeys: string[] = [];

  if (isPlainObject(stateOverrides)) {
    for (const key of Object.keys(stateOverrides).sort()) {
      if (key.includes(".")) {
        setNestedPath(input, key, stateOverrides[key]);
      } else {
        if (FORBIDDEN_SEGMENTS.has(key)) {
          throw new Error(`Blocked unsafe override key: ${key}`);
        }
        const existing = input[key];
        const incoming = stateOverrides[key];
        if (isPlainObject(existing) && isPlainObject(incoming)) {
          deepMergeInto(existing, incoming);
        } else {
          input[key] = deepClone(incoming);
        }
      }
      overriddenKeys.push(key);
    }
  }

  return {
    stepIndex,
    ...(step.nodeId !== undefined ? { nodeId: step.nodeId } : {}),
    baseState,
    input,
    diff: computeStateDiff(baseState, input),
    overriddenKeys,
  };
}
