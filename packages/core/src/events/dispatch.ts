import { Ajv } from "ajv";
import type { EventEnvelope, FlowRunResult, LoadedAideProject } from "../types.js";
import { publishEvent } from "./bus.js";
import { runFlow } from "../flows/engine.js";
import type { PluginRegistry } from "../plugins/registry.js";

const ajv = new Ajv({ allErrors: true, strict: false });

export interface EventContractCheckResult {
  contractId: string;
  valid: boolean;
  errors: string[];
  redactedPayload: unknown;
  piiFieldsRedacted: string[];
}

/**
 * Validates an event payload against a typed Data Contract in `contracts/*.yaml`
 * and redacts any declared `piiFields` before the event enters a stream (#163).
 */
export function validateEventAgainstContract(
  project: LoadedAideProject,
  contractId: string,
  payload: unknown
): EventContractCheckResult {
  const contract = project.contracts.find((c) => c.id === contractId);
  if (!contract) {
    return {
      contractId,
      valid: false,
      errors: [`Contract "${contractId}" not found in contracts/`],
      redactedPayload: payload,
      piiFieldsRedacted: [],
    };
  }

  const validate = ajv.compile(contract.schema as Record<string, unknown>);
  const ok = Boolean(validate(payload));
  const errors = ok
    ? []
    : (validate.errors ?? []).map((e) => `${e.instancePath || "/"} ${e.message ?? "invalid"}`.trim());

  const piiFieldsRedacted: string[] = [];
  let redactedPayload = payload;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const clone: Record<string, unknown> = { ...(payload as Record<string, unknown>) };
    for (const field of contract.piiFields ?? []) {
      if (field in clone && clone[field] !== undefined && clone[field] !== null) {
        clone[field] = `[REDACTED:CONTRACT_PII:${field}]`;
        piiFieldsRedacted.push(field);
      }
    }
    redactedPayload = clone;
  }

  return {
    contractId,
    valid: ok,
    errors,
    redactedPayload,
    piiFieldsRedacted,
  };
}

export interface EventDispatchResult {
  ok: boolean;
  topic: string;
  contractCheck?: EventContractCheckResult;
  event?: EventEnvelope;
  triggeredFlows: FlowRunResult[];
}

/**
 * Publishes an event (optionally contract-validated & PII-redacted) onto the
 * Event Bus and automatically triggers every `flows/*.yaml` subscribed to
 * `trigger.type === "event_topic"` for that topic (#163).
 */
export async function dispatchEventToFlows(
  project: LoadedAideProject,
  topic: string,
  payload: unknown,
  options: {
    contractId?: string;
    source?: string;
    correlationId?: string;
    registry?: PluginRegistry;
  } = {}
): Promise<EventDispatchResult> {
  let effectivePayload = payload;
  let contractCheck: EventContractCheckResult | undefined;

  if (options.contractId) {
    contractCheck = validateEventAgainstContract(project, options.contractId, payload);
    if (!contractCheck.valid) {
      return {
        ok: false,
        topic,
        contractCheck,
        triggeredFlows: [],
      };
    }
    effectivePayload = contractCheck.redactedPayload;
  }

  const event = await publishEvent(project, topic, effectivePayload, {
    source: options.source ?? "event-dispatcher",
    correlationId: options.correlationId,
    registry: options.registry,
  });

  const matchingFlows = project.flows.filter(
    (f) => f.trigger.type === "event_topic" && String(f.trigger.config?.topic ?? "") === event.topic
  );

  const flowPayload: Record<string, unknown> =
    event.payload && typeof event.payload === "object" && !Array.isArray(event.payload)
      ? { ...(event.payload as Record<string, unknown>), _eventId: event.id, _topic: event.topic }
      : { value: event.payload, _eventId: event.id, _topic: event.topic };

  const triggeredFlows: FlowRunResult[] = [];
  for (const flow of matchingFlows) {
    triggeredFlows.push(runFlow(project, flow.id, flowPayload));
  }

  return {
    ok: true,
    topic: event.topic,
    contractCheck,
    event,
    triggeredFlows,
  };
}
