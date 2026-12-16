import type { GraphRunResult } from "../harness/run-graph.js";

export type A2uiVersion = "1.0";

export type A2uiBindingValue =
  | string
  | number
  | boolean
  | null
  | { "@path": string }
  | { "@call": string; args?: Record<string, unknown> };

export interface A2uiComponentNode {
  id: string;
  component: Record<string, Record<string, unknown>>;
}

export type A2uiMessage =
  | {
      version: A2uiVersion;
      createSurface: {
        surfaceId: string;
        catalogId?: string;
        title?: string;
        data?: Record<string, unknown>;
      };
    }
  | {
      version: A2uiVersion;
      updateDataModel: {
        surfaceId: string;
        path?: string;
        data: Record<string, unknown>;
      };
    }
  | {
      version: A2uiVersion;
      updateComponents: {
        surfaceId: string;
        components: A2uiComponentNode[];
      };
    }
  | {
      version: A2uiVersion;
      deleteSurface: {
        surfaceId: string;
      };
    };

export interface A2uiCatalogComponentSpec {
  name: string;
  description: string;
  allowedProps: string[];
}

export interface A2uiSurfaceState {
  surfaceId: string;
  catalogId: string;
  title?: string;
  dataModel: Record<string, unknown>;
  components: Map<string, A2uiComponentNode>;
}

/**
 * Default AIDE pre-approved A2UI v1.0 Component Catalog.
 * Agents can ONLY emit components from this catalog — never arbitrary HTML or scripts.
 */
export const DEFAULT_A2UI_CATALOG: A2uiCatalogComponentSpec[] = [
  { name: "Container", description: "Vertical or horizontal layout container", allowedProps: ["children", "direction", "gap"] },
  { name: "Card", description: "Elevated card grouping related content", allowedProps: ["title", "subtitle", "children"] },
  { name: "Text", description: "Text block with usage hint (h1, h2, body, caption)", allowedProps: ["text", "usageHint"] },
  { name: "Badge", description: "Status badge (success, warning, error, info)", allowedProps: ["label", "tone"] },
  { name: "Button", description: "Interactive button triggering a named agent action", allowedProps: ["label", "action", "variant"] },
  { name: "TextField", description: "Two-way bound text input field", allowedProps: ["label", "value", "placeholder"] },
  { name: "Select", description: "Dropdown selection bound to data model", allowedProps: ["label", "value", "options"] },
  { name: "KeyValue", description: "Key-value metadata row", allowedProps: ["label", "value"] },
  { name: "Table", description: "Structured tabular data display", allowedProps: ["columns", "rows"] },
  { name: "Alert", description: "Notice banner for guardrails or warnings", allowedProps: ["title", "message", "tone"] },
  { name: "Progress", description: "Progress indicator (0..100)", allowedProps: ["label", "value"] },
  { name: "ApprovalBar", description: "Human-in-the-loop approve/reject action bar", allowedProps: ["approvalId", "reason", "approveAction", "rejectAction"] },
];

const DEFAULT_ALLOWED_COMPONENTS = new Set(DEFAULT_A2UI_CATALOG.map((c) => c.name));
const SAFE_COMPONENT_ID = /^[\p{ID_Start}_][\p{ID_Continue}_.-]*$/u;

/**
 * Resolves an RFC 6901 JSON Pointer (e.g. `/claim/amount`) against a JSON data model.
 */
export function resolveJsonPointer(data: unknown, pointer: string): unknown {
  if (!pointer || pointer === "/") return data;
  const parts = pointer
    .replace(/^\//, "")
    .split("/")
    .map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  let current: unknown = data;
  for (const part of parts) {
    if (current === null || current === undefined || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function resolveA2uiValue(value: unknown, dataModel: Record<string, unknown>): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const rec = value as Record<string, unknown>;
    if (typeof rec["@path"] === "string") {
      return resolveJsonPointer(dataModel, rec["@path"]);
    }
  }
  return value;
}

/**
 * Validates a sequence of A2UI v1.0 messages against the pre-approved Component Catalog.
 * Rejects any unregistered component type (e.g., RawHtml/Script) or invalid component ID.
 */
export function validateA2uiMessages(
  messages: A2uiMessage[],
  allowedComponents: Set<string> = DEFAULT_ALLOWED_COMPONENTS
): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i];
    if (!msg || msg.version !== "1.0") {
      errors.push(`Message[${i}]: missing or unsupported version (expected "1.0")`);
      continue;
    }
    if ("updateComponents" in msg) {
      for (const node of msg.updateComponents.components ?? []) {
        if (!node.id || !SAFE_COMPONENT_ID.test(node.id)) {
          errors.push(`Message[${i}]: invalid component id "${String(node.id)}"`);
        }
        const keys = Object.keys(node.component ?? {});
        if (keys.length !== 1) {
          errors.push(`Message[${i}].${node.id}: component must declare exactly one catalog widget type`);
          continue;
        }
        const widgetType = keys[0];
        if (!allowedComponents.has(widgetType)) {
          errors.push(
            `Message[${i}].${node.id}: component type "${widgetType}" is not in the approved A2UI Component Catalog`
          );
        }
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

export function serializeA2uiJsonl(messages: A2uiMessage[]): string {
  return messages.map((m) => JSON.stringify(m)).join("\n") + (messages.length > 0 ? "\n" : "");
}

export function parseA2uiJsonl(jsonl: string): A2uiMessage[] {
  return jsonl
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as A2uiMessage);
}

/**
 * Reduces a stream of A2UI v1.0 messages into materialized surfaces.
 */
export function applyA2uiStream(messages: A2uiMessage[]): Map<string, A2uiSurfaceState> {
  const surfaces = new Map<string, A2uiSurfaceState>();
  for (const msg of messages) {
    if ("createSurface" in msg) {
      const { surfaceId, catalogId, title, data } = msg.createSurface;
      surfaces.set(surfaceId, {
        surfaceId,
        catalogId: catalogId ?? "aide-default-v1",
        title,
        dataModel: data ? { ...data } : {},
        components: new Map(),
      });
    } else if ("updateDataModel" in msg) {
      const surf = surfaces.get(msg.updateDataModel.surfaceId);
      if (!surf) continue;
      surf.dataModel = { ...surf.dataModel, ...msg.updateDataModel.data };
    } else if ("updateComponents" in msg) {
      const surf = surfaces.get(msg.updateComponents.surfaceId);
      if (!surf) continue;
      for (const comp of msg.updateComponents.components) {
        surf.components.set(comp.id, comp);
      }
    } else if ("deleteSurface" in msg) {
      surfaces.delete(msg.deleteSurface.surfaceId);
    }
  }
  return surfaces;
}

/**
 * Builds a standards-compliant A2UI v1.0 JSONL message sequence from an AIDE
 * agent execution result (`GraphRunResult`), ready to stream to any A2UI renderer.
 */
export function buildAgentResultA2uiStream(result: GraphRunResult, surfaceId?: string): A2uiMessage[] {
  const sid = surfaceId ?? `agent_${result.agentId.replace(/[^a-zA-Z0-9_]/g, "_")}`;
  const stateObj =
    result.state && typeof result.state === "object" && !Array.isArray(result.state)
      ? (result.state as Record<string, unknown>)
      : { output: result.state };

  const stepIds: string[] = [];
  const components: A2uiComponentNode[] = [];

  for (let i = 0; i < result.steps.length; i++) {
    const s = result.steps[i];
    const compId = `step_${i}_${s.nodeId.replace(/[^a-zA-Z0-9_]/g, "_")}`;
    stepIds.push(compId);
    components.push({
      id: compId,
      component: {
        KeyValue: {
          label: `${s.nodeId} (${s.durationMs}ms)`,
          value: s.status === "ok" ? "completed" : `error: ${s.error ?? "failed"}`,
        },
      },
    });
  }

  components.unshift(
    {
      id: "root",
      component: {
        Container: {
          direction: "column",
          children: ["header_card", "steps_card", "state_card"],
        },
      },
    },
    {
      id: "header_card",
      component: {
        Card: {
          title: { "@path": "/agentId" },
          children: ["status_badge"],
        },
      },
    },
    {
      id: "status_badge",
      component: {
        Badge: {
          label: { "@path": "/status" },
          tone: result.status === "completed" ? "success" : "error",
        },
      },
    },
    {
      id: "steps_card",
      component: {
        Card: {
          title: "Execution Steps",
          children: stepIds,
        },
      },
    },
    {
      id: "state_card",
      component: {
        Card: {
          title: "Agent State",
          children: ["state_summary"],
        },
      },
    },
    {
      id: "state_summary",
      component: {
        Text: {
          text: { "@path": "/statePreview" },
          usageHint: "body",
        },
      },
    }
  );

  return [
    {
      version: "1.0",
      createSurface: {
        surfaceId: sid,
        catalogId: "aide-default-v1",
        title: `AIDE Agent: ${result.agentId}`,
      },
    },
    {
      version: "1.0",
      updateDataModel: {
        surfaceId: sid,
        data: {
          agentId: result.agentId,
          status: result.status,
          state: stateObj,
          statePreview: JSON.stringify(stateObj, null, 2),
        },
      },
    },
    {
      version: "1.0",
      updateComponents: {
        surfaceId: sid,
        components,
      },
    },
  ];
}

function escapeHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Safely renders a validated A2UI v1.0 surface to zero-script HTML for AIDE Studio
 * preview — all text & bindings are HTML-escaped (zero XSS / zero arbitrary JS).
 */
export function renderA2uiSurfaceHtml(surface: A2uiSurfaceState): string {
  const visited = new Set<string>();

  function renderNode(id: string): string {
    if (visited.has(id)) return "";
    visited.add(id);
    const node = surface.components.get(id);
    if (!node) return "";
    const [type, props] = Object.entries(node.component)[0] ?? [];
    if (!type || !props) return "";

    const val = (v: unknown) => escapeHtml(resolveA2uiValue(v, surface.dataModel));
    const kids = Array.isArray(props.children)
      ? (props.children as string[]).map((cid) => renderNode(cid)).join("")
      : "";

    switch (type) {
      case "Container":
        return `<div class="a2ui-container" data-dir="${val(props.direction ?? "column")}">${kids}</div>`;
      case "Card":
        return `<section class="a2ui-card">${props.title ? `<h3>${val(props.title)}</h3>` : ""}${kids}</section>`;
      case "Text":
        return `<p class="a2ui-text" data-hint="${val(props.usageHint ?? "body")}">${val(props.text)}</p>`;
      case "Badge":
        return `<span class="a2ui-badge" data-tone="${val(props.tone ?? "info")}">${val(props.label)}</span>`;
      case "KeyValue":
        return `<div class="a2ui-kv"><strong>${val(props.label)}:</strong> <span>${val(props.value)}</span></div>`;
      case "Button":
        return `<button class="a2ui-btn" type="button" data-action="${val((props.action as Record<string, unknown> | undefined)?.name ?? "")}">${val(props.label)}</button>`;
      case "Alert":
        return `<div class="a2ui-alert" data-tone="${val(props.tone ?? "info")}"><strong>${val(props.title)}</strong> ${val(props.message)}</div>`;
      default:
        return `<div class="a2ui-widget" data-type="${escapeHtml(type)}">${kids}</div>`;
    }
  }

  return `<div class="a2ui-surface" data-surface="${escapeHtml(surface.surfaceId)}">${renderNode("root")}</div>`;
}
