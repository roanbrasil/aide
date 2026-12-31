export type LifecyclePhase =
  | "discover"
  | "build"
  | "evaluate"
  | "harden"
  | "deploy"
  | "operate";

export interface AideManifest {
  apiVersion: "aide/v1";
  name: string;
  version: string;
  description?: string;
  mode?: string | string[];
  client?: {
    name?: string;
    environment?: "air-gapped" | "vpc" | "hybrid" | "cloud";
    ticketPrefix?: string;
  };
  network?: {
    mode?: "closed" | "allowlist" | "open";
    allowedEndpoints?: string[];
  };
  models?: ModelConfig[];
  agents: AgentConfig[];
  tools?: ToolConfig[];
  connectors?: ConnectorConfig[];
  plugins?: string[];
}

export type ModelCapability = "chat" | "completion" | "embeddings" | "tools" | "vision";
export type ModelRole = "default" | "chat" | "completion" | "embeddings";

export interface ModelConfig {
  id: string;
  provider: "local" | "client_endpoint" | "openai" | "anthropic" | "google" | "bedrock" | "azure";
  model: string;
  endpoint?: string;
  temperature?: number;
  /** Name of the environment variable holding the API key. */
  apiKeyEnv?: string;
  maxTokens?: number;
  role?: ModelRole;
  capabilities?: ModelCapability[];
}

export interface AgentConfig {
  id: string;
  name: string;
  entry: string;
  runtime: "python" | "typescript";
  model?: string;
  description?: string;
}

export interface ToolConfig {
  id: string;
  type: "mcp" | "http" | "python" | "typescript" | "sql";
  server?: string;
  description?: string;
  requiresApproval?: boolean;
}

export interface ConnectorConfig {
  id: string;
  type: "mcp" | "jira" | "slack" | "git" | "ci" | "otel" | "webhook";
  endpoint?: string;
  config?: Record<string, unknown>;
}

// --- Discovery ---

export interface DiscoveryMap {
  apiVersion: "aide/v1";
  client: string;
  updatedAt?: string;
  ticketRef?: string;
  systems: DiscoveredSystem[];
  datasets?: DiscoveredDataset[];
  permissions?: DiscoveredPermission[];
  filePath?: string;
}

export interface DiscoveredSystem {
  id: string;
  name: string;
  kind:
    | "api"
    | "database"
    | "erp"
    | "crm"
    | "queue"
    | "mcp"
    | "storage"
    | "identity"
    | "ticketing"
    | "observability";
  endpoint?: string;
  owner?: string;
  access: "read" | "write" | "read-write" | "restricted" | "pending";
  auth?: string;
  pii?: boolean;
  notes?: string;
}

export interface DiscoveredDataset {
  id: string;
  name: string;
  system: string;
  classification: "public" | "internal" | "confidential" | "restricted-pii";
  contract?: string;
}

export interface DiscoveredPermission {
  principal: string;
  system: string;
  scope: string;
  status: "approved" | "pending" | "denied";
}

// --- Data Contracts ---

export interface DataContract {
  apiVersion: "aide/v1";
  id: string;
  name: string;
  version: string;
  owner?: string;
  piiFields?: string[];
  schema: Record<string, unknown>;
  filePath?: string;
}

// --- Agent Graph (Bidirectional Code <-> Canvas) ---

export type AgentNodeKind =
  | "model"
  | "tool"
  | "router"
  | "memory"
  | "human_in_loop"
  | "loop"
  | "parallel"
  | "condition"
  | "subagent"
  | "harness"
  | "planner"
  | "supervisor"
  | "retriever"
  | "schema"
  | "transform"
  | "guardrail"
  | "judge"
  | "pii_redact";

export interface AgentGraphNode {
  id: string;
  label: string;
  kind: AgentNodeKind;
  handler: string;
  description?: string;
  model?: string;
  tool?: string;
  line: number;
  position: { x: number; y: number };
}

export interface AgentGraphEdge {
  from: string;
  to: string;
  condition?: string;
}

export interface AgentGraph {
  agentId: string;
  entryFile: string;
  runtime: "python" | "typescript";
  nodes: AgentGraphNode[];
  edges: AgentGraphEdge[];
}

// --- Evals ---

export interface EvalSuite {
  apiVersion: "aide/v1";
  id: string;
  name: string;
  agent: string;
  dataset: string;
  passThreshold?: number;
  assertions: EvalAssertion[];
  filePath?: string;
}

export interface EvalAssertion {
  id: string;
  type:
    | "contains"
    | "not_contains"
    | "regex"
    | "json_contract"
    | "latency_ms"
    | "no_pii_leak"
    | "tool_called"
    | "exact_field"
    | "tool_args"
    | "trajectory"
    | "semantic_similarity";
  node?: string;
  value?: unknown;
  field?: string;
  maxMs?: number;
  contract?: string;
  minScore?: number;
  args?: Record<string, unknown>;
}

export interface EvalDatasetCase {
  id: string;
  input: Record<string, unknown>;
  expected: Record<string, unknown>;
  tags?: string[];
  simulatedNodeFailure?: {
    node: string;
    reason: string;
    output?: Record<string, unknown>;
  };
}

export interface EvalCaseResult {
  caseId: string;
  passed: boolean;
  failedNode?: string;
  failureReason?: string;
  latencyMs: number;
  costUsd: number;
  input: Record<string, unknown>;
  output: Record<string, unknown>;
  trace: Array<{
    node: string;
    status: "ok" | "error";
    durationMs: number;
    input: unknown;
    output: unknown;
  }>;
  assertions: Array<{
    id: string;
    passed: boolean;
    message?: string;
  }>;
}

export interface EvalRunResult {
  /** True while the runner derives outputs from the dataset instead of executing the agent. */
  simulated: boolean;
  runId: string;
  suiteId: string;
  suiteName: string;
  agentId: string;
  timestamp: string;
  total: number;
  passed: number;
  failed: number;
  passRate: number;
  passThreshold: number;
  status: "passed" | "failed";
  /** Why the run failed as a whole, when no single case explains it. */
  statusReason?: string;
  totalLatencyMs: number;
  totalCostUsd: number;
  failuresByNode: Record<string, number>;
  cases: EvalCaseResult[];
}

// --- Policies & Diagnostics ---

export interface PolicySpec {
  apiVersion: "aide/v1";
  id: string;
  name: string;
  description?: string;
  rules: PolicyRule[];
  filePath?: string;
}

export interface PolicyRule {
  id: string;
  type:
    | "pii_guard"
    | "tool_allowlist"
    | "eval_coverage"
    | "network_isolation"
    | "contract_enforcement"
    | "forbidden_pattern";
  severity: "error" | "warning" | "info";
  description?: string;
  allowedTools?: string[];
  patterns?: string[];
  minCoverage?: number;
  contract?: string;
}

export interface AideDiagnostic {
  ruleId: string;
  policyId: string;
  severity: "error" | "warning" | "info";
  message: string;
  file: string;
  line: number;
  column: number;
  nodeId?: string;
}

export interface PolicyCheckResult {
  passed: boolean;
  checkedPolicies: number;
  checkedRules: number;
  errors: number;
  warnings: number;
  diagnostics: AideDiagnostic[];
}

// --- Automation Flows (n8n-style) ---

export type FlowNodeType =
  | "trigger"
  | "action"
  | "condition"
  | "loop"
  | "agent"
  | "human_approval"
  | "error_handler";

export interface FlowSpec {
  apiVersion: "aide/v1";
  id: string;
  name: string;
  description?: string;
  trigger: {
    type:
      | "webhook"
      | "cron"
      | "git_event"
      | "slack_message"
      | "ticket_change"
      | "eval_failed"
      | "event_topic"
      | "manual";
    config?: Record<string, unknown>;
  };
  nodes: FlowNode[];
  edges: FlowEdge[];
  filePath?: string;
}

export interface FlowNode {
  id: string;
  type: FlowNodeType;
  label: string;
  action?: string;
  expression?: string;
  itemsPath?: string;
  config?: Record<string, unknown>;
  position?: { x: number; y: number };
}

export interface FlowEdge {
  from: string;
  to: string;
  condition?: string;
  onError?: boolean;
}

export interface FlowStepTrace {
  step: number;
  nodeId: string;
  label: string;
  type: FlowNodeType;
  status: "ok" | "skipped" | "error";
  durationMs: number;
  input: unknown;
  output: unknown;
  error?: string;
}

export interface FlowRunResult {
  runId: string;
  flowId: string;
  flowName: string;
  timestamp: string;
  status: "completed" | "failed" | "waiting_approval";
  approvalId?: string;
  steps: FlowStepTrace[];
}

// --- Hooks ---

export type HookEventName =
  | "eval.failed"
  | "eval.passed"
  | "policy.violated"
  | "git.commit"
  | "deploy.requested"
  | "deploy.approved"
  | "incident.opened";

export interface HookFile {
  apiVersion: "aide/v1";
  hooks: HookRule[];
  filePath?: string;
}

export interface HookRule {
  id: string;
  name?: string;
  on: HookEventName;
  when?: Record<string, unknown>;
  action: {
    type:
      | "jira.create_ticket"
      | "jira.close_ticket"
      | "slack.notify"
      | "aide.run_evals"
      | "webhook.post"
      | "log";
    connector?: string;
    params?: Record<string, unknown>;
  };
}

export interface HookExecutionResult {
  hookId: string;
  event: HookEventName;
  actionType: string;
  status: "executed" | "simulated" | "failed";
  message: string;
  artifact?: Record<string, unknown>;
  timestamp: string;
}

// --- Deploy ---

export interface DeployTarget {
  apiVersion: "aide/v1";
  id: string;
  name: string;
  environment: "air-gapped" | "vpc" | "kubernetes" | "docker" | "serverless";
  strategy: "container-bundle" | "helm-chart" | "terraform" | "binary";
  registry?: string;
  namespace?: string;
  gates?: {
    requireEvalsPass?: boolean;
    minEvalPassRate?: number;
    requirePoliciesPass?: boolean;
    requireHumanApproval?: boolean;
  };
  observability?: {
    otlpEndpoint?: string;
    logRetentionDays?: number;
    costBudgetUsdPerDay?: number;
  };
  filePath?: string;
}

export interface DeployApproval {
  targetId: string;
  approver: string;
  commitSha: string;
  timestamp: string;
  note?: string;
}

export interface DeployPackResult {
  targetId: string;
  bundleDir: string;
  status: "packaged" | "blocked_by_gates";
  commitSha?: string;
  evalRunIds?: string[];
  approval?: DeployApproval;
  forceReason?: string;
  gates: Array<{
    name: string;
    passed: boolean;
    detail: string;
    /** The check did not execute the agent. */
    simulated?: boolean;
  }>;
  files: string[];
  timestamp: string;
}

// --- Loaded Project ---

export interface LoadedAideProject {
  rootDir: string;
  manifest: AideManifest;
  discovery: DiscoveryMap[];
  contracts: DataContract[];
  evals: EvalSuite[];
  policies: PolicySpec[];
  flows: FlowSpec[];
  hooks: HookFile[];
  deployTargets: DeployTarget[];
  graphs: AgentGraph[];
}

// --- Plugin API ---

export interface AidePluginContext {
  project: LoadedAideProject;
}

export interface ChatStreamChunk {
  delta: string;
  done?: boolean;
  inputTokens?: number;
  outputTokens?: number;
}

export interface CompletionRequest {
  prefix: string;
  suffix?: string;
  language?: string;
  maxTokens?: number;
  stop?: string[];
}

export interface CompletionResult {
  text: string;
  latencyMs: number;
  model: string;
}

export interface EmbeddingResult {
  vectors: number[][];
  dimensions: number;
  model: string;
  latencyMs: number;
}

export interface ModelProviderAdapter {
  id: string;
  supports(provider: ModelConfig["provider"]): boolean;
  chat(
    project: LoadedAideProject,
    model: ModelConfig,
    messages: Array<{ role: "system" | "user" | "assistant" | "tool"; content: string; toolCalls?: unknown[]; toolCallId?: string }>,
    tools?: Array<{ name: string; description: string; parameters: Record<string, unknown> }>
  ): Promise<{ content: string; toolCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>; inputTokens: number; outputTokens: number; latencyMs: number }>;
  chatStream(
    project: LoadedAideProject,
    model: ModelConfig,
    messages: Array<{ role: "system" | "user" | "assistant" | "tool"; content: string | Array<Record<string, unknown>> }>,
    signal?: AbortSignal
  ): AsyncGenerator<ChatStreamChunk>;
  complete(
    project: LoadedAideProject,
    model: ModelConfig,
    req: CompletionRequest,
    signal?: AbortSignal
  ): Promise<CompletionResult>;
  embed(
    project: LoadedAideProject,
    model: ModelConfig,
    texts: string[],
    signal?: AbortSignal
  ): Promise<EmbeddingResult>;
}

export interface ContextProviderResult {
  ref: string;
  content: string;
  estimatedTokens: number;
}

export interface ContextProviderAdapter {
  kind: string; // e.g. "file", "folder", "symbol", "problems", "doc", "web"
  description: string;
  resolve(
    project: LoadedAideProject,
    arg: string,
    options?: { activeFile?: string; maxChars?: number }
  ): Promise<ContextProviderResult | null> | ContextProviderResult | null;
}

export type AssistantToolCategory = "read" | "write" | "exec" | "lifecycle" | "mcp";

export interface AssistantToolAdapter {
  name: string;
  description: string;
  category: AssistantToolCategory;
  parameters: Record<string, unknown>;
  execute(
    project: LoadedAideProject,
    args: Record<string, unknown>,
    ctx?: { agentId?: string }
  ): Promise<string> | string;
}

export interface PolicyGateRequest {
  toolName: string;
  category: AssistantToolCategory;
  args: Record<string, unknown>;
  agentId?: string;
}

export interface PolicyGateDecision {
  allowed: boolean;
  requiresApproval?: boolean;
  reason?: string;
  ruleId?: string;
}

export interface AssistantPolicyGate {
  id: string;
  description?: string;
  evaluate(
    project: LoadedAideProject,
    req: PolicyGateRequest
  ): Promise<PolicyGateDecision> | PolicyGateDecision;
}

export interface McpServerConfig {
  transport: "stdio" | "http";
  url?: string;
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  allowedTools?: string[];
  readOnly?: boolean;
  timeoutMs?: number;
  enabled?: boolean;
}

export interface McpConfigFile {
  $schema?: string;
  servers: Record<string, McpServerConfig>;
}

export interface McpToolInfo {
  server: string;
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpTransportAdapter {
  transport: "stdio" | "http" | string;
  listTools(project: LoadedAideProject, serverName: string, config: McpServerConfig): Promise<McpToolInfo[]>;
  callTool(
    project: LoadedAideProject,
    serverName: string,
    config: McpServerConfig,
    toolName: string,
    args: Record<string, unknown>
  ): Promise<unknown>;
}

export interface CompletionProviderAdapter {
  id: string;
  complete(
    project: LoadedAideProject,
    req: CompletionRequest & { filePath?: string; modelId?: string; mode?: "fim" | "next-edit" },
    signal?: AbortSignal
  ): Promise<CompletionResult>;
}

export interface EventEnvelope {
  id: string;
  ts: string;
  topic: string;
  source: string;
  payload: unknown;
  correlationId?: string;
}

export interface EventBusProviderAdapter {
  id: string;
  publish(project: LoadedAideProject, topic: string, event: EventEnvelope): Promise<EventEnvelope> | EventEnvelope;
  read(
    project: LoadedAideProject,
    topic: string,
    options?: { limit?: number; sinceTs?: string }
  ): Promise<EventEnvelope[]> | EventEnvelope[];
  listTopics(project: LoadedAideProject): Promise<string[]> | string[];
}

export interface AidePlugin {
  id: string;
  name: string;
  version: string;
  description?: string;
  lifecyclePhase?: LifecyclePhase;
  evaluators?: Record<
    string,
    (assertion: EvalAssertion, actual: Record<string, unknown>, expected: Record<string, unknown>) => {
      passed: boolean;
      message?: string;
    }
  >;
  hookActions?: Record<
    string,
    (
      rule: HookRule,
      payload: Record<string, unknown>,
      ctx: AidePluginContext
    ) => Promise<HookExecutionResult> | HookExecutionResult
  >;
  modelProviders?: Record<string, ModelProviderAdapter>;
  contextProviders?: Record<string, ContextProviderAdapter>;
  assistantTools?: Record<string, AssistantToolAdapter>;
  policyGates?: Record<string, AssistantPolicyGate>;
  mcpTransports?: Record<string, McpTransportAdapter>;
  completionProviders?: Record<string, CompletionProviderAdapter>;
  eventBusProviders?: Record<string, EventBusProviderAdapter>;
}
