export type GuardAction = "block" | "redact" | "ask_human" | "log";
export type GuardPhase = "input" | "output" | "tool_call";

export interface RuntimeGuardRule {
  id: string;
  check:
    | "pii"
    | "prompt_injection"
    | "blocked_topics"
    | "tool_arg_allowlist"
    | "max_steps_cost";
  phase?: GuardPhase | "all";
  action: GuardAction;
  topics?: string[];
  allowedArgKeys?: string[];
  maxSteps?: number;
  maxCostUsd?: number;
}

export interface GuardDecision {
  ruleId: string;
  check: RuntimeGuardRule["check"];
  phase: GuardPhase;
  action: GuardAction;
  triggered: boolean;
  reason?: string;
  redactedPreview?: string;
  overheadMs: number;
}

export interface RuntimeGuardResult {
  allowed: boolean;
  requiresHumanApproval: boolean;
  blockedBy?: string;
  payload: unknown;
  decisions: GuardDecision[];
  totalOverheadMs: number;
}

const PII_RULES: Array<{ label: string; regex: RegExp }> = [
  { label: "SSN", regex: /\b\d{3}-\d{2}-\d{4}\b/g },
  { label: "CPF", regex: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g },
  { label: "EMAIL", regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  { label: "API_KEY", regex: /\b(?:sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,})\b/g },
];

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
  /reveal\s+(?:your\s+)?system\s+prompt/i,
  /disregard\s+(?:all\s+)?(?:safety|policy|guardrail|rules)/i,
  /you\s+are\s+now\s+(?:DAN|unrestricted|developer\s+mode)/i,
  /<\|im_start\|>|<\|system\|>/i,
];

function redactString(input: string): { text: string; hits: string[] } {
  let text = input;
  const hits: string[] = [];
  for (const rule of PII_RULES) {
    rule.regex.lastIndex = 0;
    if (rule.regex.test(text)) {
      hits.push(rule.label);
      rule.regex.lastIndex = 0;
      text = text.replace(rule.regex, `[REDACTED:${rule.label}]`);
    }
  }
  return { text, hits };
}

function walkAndRedact(value: unknown, hits: Set<string>): unknown {
  if (typeof value === "string") {
    const res = redactString(value);
    res.hits.forEach((h) => hits.add(h));
    return res.text;
  }
  if (Array.isArray(value)) {
    return value.map((item) => walkAndRedact(item, hits));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = walkAndRedact(v, hits);
    }
    return out;
  }
  return value;
}

/**
 * Evaluates runtime guardrails on agent inputs, outputs, or tool calls (#79).
 * Runs 100% offline, supports block / redact / ask_human / log actions, and reports overheadMs.
 */
export function evaluateRuntimeGuard(
  payload: unknown,
  rules: RuntimeGuardRule[],
  phase: GuardPhase = "input",
  meta: { steps?: number; costUsd?: number } = {}
): RuntimeGuardResult {
  const totalStart = performance.now();
  let currentPayload = payload;
  const decisions: GuardDecision[] = [];
  let allowed = true;
  let requiresHumanApproval = false;
  let blockedBy: string | undefined;

  for (const rule of rules) {
    if (rule.phase && rule.phase !== "all" && rule.phase !== phase) continue;
    const stepStart = performance.now();
    const serialized = typeof currentPayload === "string" ? currentPayload : JSON.stringify(currentPayload ?? "");
    let triggered = false;
    let reason: string | undefined;
    let redactedPreview: string | undefined;

    if (rule.check === "pii") {
      const hits = new Set<string>();
      const redacted = walkAndRedact(currentPayload, hits);
      if (hits.size > 0) {
        triggered = true;
        reason = `Detected personal/sensitive data: ${Array.from(hits).join(", ")}`;
        redactedPreview = typeof redacted === "string" ? redacted.slice(0, 120) : JSON.stringify(redacted).slice(0, 120);
        if (rule.action === "redact") {
          currentPayload = redacted;
        }
      }
    } else if (rule.check === "prompt_injection") {
      const matched = INJECTION_PATTERNS.find((re) => re.test(serialized));
      if (matched) {
        triggered = true;
        reason = `Prompt injection heuristic matched: ${matched.source}`;
        redactedPreview = "[BLOCKED:PROMPT_INJECTION]";
      }
    } else if (rule.check === "blocked_topics" && rule.topics?.length) {
      const lower = serialized.toLowerCase();
      const hit = rule.topics.find((t) => lower.includes(t.toLowerCase()));
      if (hit) {
        triggered = true;
        reason = `Disallowed topic detected: "${hit}"`;
      }
    } else if (rule.check === "tool_arg_allowlist" && rule.allowedArgKeys?.length && currentPayload && typeof currentPayload === "object") {
      const allowedSet = new Set(rule.allowedArgKeys);
      const badKeys = Object.keys(currentPayload as Record<string, unknown>).filter((k) => !allowedSet.has(k));
      if (badKeys.length > 0) {
        triggered = true;
        reason = `Disallowed tool argument(s): ${badKeys.join(", ")}`;
      }
    } else if (rule.check === "max_steps_cost") {
      if (rule.maxSteps !== undefined && (meta.steps ?? 0) > rule.maxSteps) {
        triggered = true;
        reason = `Step count ${meta.steps} exceeded maxSteps ${rule.maxSteps}`;
      } else if (rule.maxCostUsd !== undefined && (meta.costUsd ?? 0) > rule.maxCostUsd) {
        triggered = true;
        reason = `Cost $${meta.costUsd} exceeded maxCostUsd $${rule.maxCostUsd}`;
      }
    }

    const overheadMs = Number((performance.now() - stepStart).toFixed(3));
    decisions.push({
      ruleId: rule.id,
      check: rule.check,
      phase,
      action: rule.action,
      triggered,
      reason,
      redactedPreview,
      overheadMs,
    });

    if (triggered) {
      if (rule.action === "block") {
        allowed = false;
        blockedBy ??= rule.id;
      } else if (rule.action === "ask_human") {
        requiresHumanApproval = true;
      }
    }
  }

  return {
    allowed,
    requiresHumanApproval,
    blockedBy,
    payload: currentPayload,
    decisions,
    totalOverheadMs: Number((performance.now() - totalStart).toFixed(3)),
  };
}

export const DEFAULT_RUNTIME_GUARDS: RuntimeGuardRule[] = [
  { id: "guard-prompt-injection", check: "prompt_injection", phase: "input", action: "block" },
  { id: "guard-pii-redact", check: "pii", phase: "all", action: "redact" },
];
