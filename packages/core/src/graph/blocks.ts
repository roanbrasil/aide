import type { AgentNodeKind } from "../types.js";

export type BlockGroup = "Control" | "Agents" | "Data" | "Safety";

export interface GraphBlockDefinition {
  kind: AgentNodeKind;
  label: string;
  group: BlockGroup;
  icon: string;
  color: string;
  description: string;
}

/**
 * Shared Agent Graph Block Catalogue (#154) used by Studio Canvas, CLI, and plugins.
 * Preserves the 5 original blocks and adds Control, Agents, Data, and Safety blocks.
 */
export const AGENT_BLOCK_CATALOG: GraphBlockDefinition[] = [
  // Control
  { kind: "router", label: "Router", group: "Control", icon: "branch", color: "#8b7cf6", description: "Route execution dynamically based on state" },
  { kind: "condition", label: "Condition", group: "Control", icon: "diamond", color: "#8b7cf6", description: "If/else branch with named condition edges" },
  { kind: "loop", label: "Loop", group: "Control", icon: "loop", color: "#e0a11b", description: "Repeat until condition met or max_iterations limit" },
  { kind: "parallel", label: "Parallel", group: "Control", icon: "split", color: "#38a8f5", description: "Fan out to multiple concurrent branches and join" },

  // Agents
  { kind: "model", label: "Model", group: "Agents", icon: "sparkles", color: "#10b981", description: "Invoke a configured local or cloud LLM" },
  { kind: "tool", label: "Tool", group: "Agents", icon: "wrench", color: "#38a8f5", description: "Call a deterministic Python/TS/MCP tool" },
  { kind: "subagent", label: "Subagent", group: "Agents", icon: "robot", color: "#10b981", description: "Delegate to another AIDE agent graph with isolated state" },
  { kind: "harness", label: "Harness", group: "Agents", icon: "terminal", color: "#10b981", description: "Bounded tool-calling agent loop with step limit" },
  { kind: "planner", label: "Planner", group: "Agents", icon: "doc", color: "#10b981", description: "Decompose a goal into structured execution steps" },
  { kind: "supervisor", label: "Supervisor", group: "Agents", icon: "robot", color: "#8b7cf6", description: "Coordinate and route tasks across worker agents" },

  // Data
  { kind: "memory", label: "Memory", group: "Data", icon: "database", color: "#e0a11b", description: "Read or write persistent agent state/memory" },
  { kind: "retriever", label: "Retriever", group: "Data", icon: "search", color: "#38a8f5", description: "Retrieve relevant chunks from local RAG documents" },
  { kind: "schema", label: "Schema / Parser", group: "Data", icon: "code", color: "#64748b", description: "Validate and coerce structured state between steps" },
  { kind: "transform", label: "Transform", group: "Data", icon: "magic", color: "#38a8f5", description: "Pure state mapping or normalization step" },

  // Safety
  { kind: "guardrail", label: "Guardrail", group: "Safety", icon: "shield", color: "#f43f5e", description: "Enforce policy/runtime guardrail; halts run on failure" },
  { kind: "judge", label: "Judge", group: "Safety", icon: "flask", color: "#ec6aa8", description: "Evaluate output quality or rubric score inline" },
  { kind: "pii_redact", label: "PII Redact", group: "Safety", icon: "shield", color: "#f97316", description: "Strip SSN, CPF, emails, and secrets from state" },
  { kind: "human_in_loop", label: "Human review", group: "Safety", icon: "person", color: "#ec6aa8", description: "Pause for explicit human approval decision" },
];
