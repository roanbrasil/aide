import { Ajv } from "ajv";

export interface StructuredValidationResult {
  valid: boolean;
  repaired: boolean;
  data?: unknown;
  errors: string[];
  repairPrompt?: string;
}

/**
 * Extracts JSON from raw LLM output (handling ```json fences, leading prose, and trailing commas).
 */
export function extractAndRepairJson(raw: string): { parsed?: unknown; repaired: boolean; error?: string } {
  let text = raw.trim();
  let repaired = false;

  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) {
    text = fence[1].trim();
    repaired = true;
  } else {
    const firstBrace = text.search(/[\[{]/);
    const lastBrace = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
    if (firstBrace > 0 && lastBrace > firstBrace) {
      text = text.slice(firstBrace, lastBrace + 1);
      repaired = true;
    }
  }

  try {
    return { parsed: JSON.parse(text), repaired };
  } catch {
    // Deterministic cleanup: remove trailing commas before } or ]
    const cleaned = text.replace(/,\s*([}\]])/g, "$1");
    try {
      return { parsed: JSON.parse(cleaned), repaired: true };
    } catch (err) {
      return { repaired, error: err instanceof Error ? err.message : String(err) };
    }
  }
}

/**
 * Validates raw model output against a JSON Schema with deterministic JSON extraction/repair
 * and returns a structured repair prompt when schema validation still fails.
 */
export function validateStructuredOutput(
  rawText: string,
  jsonSchema: Record<string, unknown>
): StructuredValidationResult {
  const extracted = extractAndRepairJson(rawText);
  if (extracted.error !== undefined) {
    return {
      valid: false,
      repaired: extracted.repaired,
      errors: [`JSON parse error: ${extracted.error}`],
      repairPrompt: `Return ONLY valid JSON matching this schema:\n${JSON.stringify(jsonSchema, null, 2)}`,
    };
  }

  const ajv = new Ajv({ allErrors: true, strict: false });
  const validate = ajv.compile(jsonSchema);
  const ok = Boolean(validate(extracted.parsed));
  if (ok) {
    return { valid: true, repaired: extracted.repaired, data: extracted.parsed, errors: [] };
  }

  const errors = (validate.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`.trim());
  return {
    valid: false,
    repaired: extracted.repaired,
    data: extracted.parsed,
    errors,
    repairPrompt: `Fix the following JSON Schema errors and return ONLY valid JSON:\n- ${errors.join("\n- ")}`,
  };
}
