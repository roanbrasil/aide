import fs from "node:fs";
import type {
  AidePlugin,
  AssistantPolicyGate,
  AssistantToolAdapter,
  LoadedAideProject,
  PolicyGateDecision,
  PolicyGateRequest,
} from "../types.js";
import { listProjectTree, resolveInProject, type FileNode } from "../harness/files.js";
import { searchProject } from "../search/search.js";
import { runPolicyChecks } from "../policies/engine.js";
import { runEvalSuite } from "../evals/runner.js";
import { runSecurityScan } from "../security/scanner.js";
import { runFlow } from "../flows/engine.js";
import { runValidation } from "../validate/hub.js";
import { packDeployBundle } from "../deploy/packager.js";
import { evaluateGovernance } from "../governance/govern.js";
import { evaluateRuntimeGuard, DEFAULT_RUNTIME_GUARDS } from "../policies/runtime.js";
import { ApprovalQueue } from "../approvals/queue.js";
import { sanitizeTranscriptText } from "./chat.js";
import type { PluginRegistry } from "../plugins/registry.js";
import { createDefaultPluginRegistry } from "../plugins/builtins.js";

const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({
  type: "object",
  properties,
  required,
});

function flattenTree(nodes: FileNode[]): string[] {
  return nodes.flatMap((n) => (n.type === "dir" ? flattenTree(n.children ?? []) : [n.path]));
}

const SENSITIVE_FILE_RE = /(^|\/)(\.env(\..+)?|.*\.pem|.*\.key|id_rsa(\.pub)?|secrets\.enc\.json)$/i;
const PROTECTED_WRITE_PATH_RE = /^(policies|governance)\//i;

/**
 * Built-in AIDE Policy Gate (F11): gates every assistant tool invocation against
 * secret file rules, protected governance/policy paths, prompt-injection guards,
 * and project-level policies/*.yaml rules.
 */
export const coreAssistantPolicyGate: AssistantPolicyGate = {
  id: "core-assistant-policy-gate",
  description: "Enforces AIDE secret-file blocks, protected paths, prompt-injection guards, and policies/*.yaml rules.",
  evaluate(project: LoadedAideProject, req: PolicyGateRequest): PolicyGateDecision {
    const rawPath = typeof req.args.path === "string" ? req.args.path.replace(/^[./\\]*\//, "") : "";

    // 1. Hard-block access to secrets / .env / private keys
    if (rawPath && SENSITIVE_FILE_RE.test(rawPath)) {
      return {
        allowed: false,
        ruleId: "AIDE-GATE-SECRET-FILE",
        reason: `Access to sensitive file "${rawPath}" is blocked by AIDE security policy.`,
      };
    }

    // 2. Require human approval before modifying protected policy or governance files
    if (req.category === "write" && rawPath && PROTECTED_WRITE_PATH_RE.test(rawPath)) {
      return {
        allowed: false,
        requiresApproval: true,
        ruleId: "AIDE-GATE-PROTECTED-PATH",
        reason: `Modifying protected path "${rawPath}" requires human approval.`,
      };
    }

    // 3. Scan tool arguments with offline prompt-injection runtime guard
    const serializedArgs = JSON.stringify(req.args ?? {});
    const injectionGuards = DEFAULT_RUNTIME_GUARDS.filter((g) => g.check === "prompt_injection");
    const guardRes = evaluateRuntimeGuard(serializedArgs, injectionGuards, "input");
    if (!guardRes.allowed) {
      return {
        allowed: false,
        ruleId: guardRes.blockedBy ?? "AIDE-GATE-INJECTION",
        reason: `Tool "${req.toolName}" arguments blocked by runtime prompt-injection guard.`,
      };
    }

    // 4. Honor project policies/*.yaml assistant tool rules if declared
    for (const pack of project.policies ?? []) {
      for (const rule of pack.rules ?? []) {
        const params = (rule as unknown as { params?: Record<string, unknown> }).params;
        if (!params) continue;
        const forbidden = Array.isArray(params.forbid_assistant_tools)
          ? (params.forbid_assistant_tools as string[])
          : [];
        if (forbidden.includes(req.toolName)) {
          return {
            allowed: false,
            ruleId: rule.id,
            reason: `Tool "${req.toolName}" is forbidden by policy rule "${rule.id}".`,
          };
        }
        const approvalTools = Array.isArray(params.require_approval_for_tools)
          ? (params.require_approval_for_tools as string[])
          : [];
        if (approvalTools.includes(req.toolName)) {
          return {
            allowed: false,
            requiresApproval: true,
            ruleId: rule.id,
            reason: `Tool "${req.toolName}" requires human approval per policy rule "${rule.id}".`,
          };
        }
      }
    }

    return { allowed: true };
  },
};

const lifecycleTools: Record<string, AssistantToolAdapter> = {
  list_files: {
    name: "list_files",
    description: "List the files of the project",
    category: "read",
    parameters: obj(),
    execute: (project) => flattenTree(listProjectTree(project.rootDir)).join("\n"),
  },

  read_file: {
    name: "read_file",
    description: "Read one project file (max 20KB)",
    category: "read",
    parameters: obj({ path: { type: "string", description: "Project-relative path" } }, ["path"]),
    execute: (project, args) => {
      const rel = String(args.path ?? "").replace(/^[./\\]*\//, "");
      if (SENSITIVE_FILE_RE.test(rel)) throw new Error("Reading sensitive/.env files is not allowed");
      return fs.readFileSync(resolveInProject(project.rootDir, rel), "utf8").slice(0, 20_000);
    },
  },

  search_project: {
    name: "search_project",
    description: "Search across project files for a text or regex query",
    category: "read",
    parameters: obj(
      {
        query: { type: "string", description: "Search string or regex" },
        regex: { type: "boolean", description: "Treat query as regular expression" },
      },
      ["query"]
    ),
    execute: (project, args) => {
      const res = searchProject(project.rootDir, String(args.query ?? ""), {
        regex: Boolean(args.regex),
      });
      return JSON.stringify({
        totalMatches: res.totalMatches,
        filesMatched: res.filesMatched,
        matches: res.matches.slice(0, 50),
      });
    },
  },

  check_policies: {
    name: "check_policies",
    description: "Run AIDE guardrail, PII, contract, and eval coverage policy checks",
    category: "lifecycle",
    parameters: obj(),
    execute: (project) => JSON.stringify(runPolicyChecks(project)),
  },

  run_evals: {
    name: "run_evals",
    description: "Run an AIDE eval suite against the project agent",
    category: "lifecycle",
    parameters: obj({
      suiteId: { type: "string", description: "Optional eval suite ID (defaults to first suite)" },
    }),
    execute: async (project, args) => {
      const r = await runEvalSuite(project, typeof args.suiteId === "string" ? args.suiteId : undefined);
      return JSON.stringify({
        simulated: r.simulated,
        suite: r.suiteId,
        passed: r.passed,
        total: r.total,
        passRate: r.passRate,
        failuresByNode: r.failuresByNode,
      });
    },
  },

  security_scan: {
    name: "security_scan",
    description: "Run AIDE OWASP-LLM static security & secret scanner across the project",
    category: "lifecycle",
    parameters: obj({
      failOn: { type: "string", description: "Severity threshold: critical|high|medium|low" },
    }),
    execute: (project, args) => {
      const res = runSecurityScan(project, {
        failOn: (typeof args.failOn === "string" ? args.failOn : "high") as "critical" | "high" | "medium" | "low",
      });
      return JSON.stringify({
        passed: res.passed,
        scannedFiles: res.scannedFiles,
        findingCount: res.findings.length,
        findings: res.findings.slice(0, 30),
        suppressedCount: res.suppressions.length,
      });
    },
  },

  run_flow: {
    name: "run_flow",
    description: "Execute an AIDE automation flow from flows/*.yaml",
    category: "lifecycle",
    parameters: obj({
      flowId: { type: "string", description: "Flow ID to execute (defaults to first flow)" },
    }),
    execute: async (project, args) => {
      const flowId =
        typeof args.flowId === "string" && args.flowId
          ? args.flowId
          : project.flows[0]?.id;
      if (!flowId) throw new Error("No flows defined in project");
      const res = await runFlow(project, flowId);
      return JSON.stringify({
        flowId: res.flowId,
        status: res.status,
        steps: res.steps.map((s) => ({ id: s.nodeId, label: s.label, status: s.status, durationMs: s.durationMs })),
      });
    },
  },

  verify_project: {
    name: "verify_project",
    description: "Run AIDE validation hub (schema, lint, policies, security, evals)",
    category: "lifecycle",
    parameters: obj({
      profile: { type: "string", description: "standard or regulated" },
      skipEvals: { type: "boolean", description: "Skip running eval suites for faster check" },
    }),
    execute: async (project, args) => {
      const res = await runValidation(project, {
        profile: args.profile === "regulated" ? "regulated" : "standard",
        skipEvals: Boolean(args.skipEvals),
      });
      return JSON.stringify({
        profile: res.profile,
        passed: res.passed,
        summary: res.summary,
        checks: res.checks.map((c) => ({ group: c.group, id: c.id, status: c.status, detail: c.detail })),
      });
    },
  },

  deploy_pack: {
    name: "deploy_pack",
    description: "Verify release gates and package an air-gap deployment bundle",
    category: "lifecycle",
    parameters: obj({
      targetId: { type: "string", description: "Deploy target ID from deploy/*.yaml (defaults to first target)" },
    }),
    execute: async (project, args) => {
      const targetId =
        typeof args.targetId === "string" && args.targetId
          ? args.targetId
          : project.deployTargets[0]?.id;
      if (!targetId) throw new Error("No deploy targets configured in deploy/");
      const res = await packDeployBundle(project, targetId);
      return JSON.stringify({
        targetId: res.targetId,
        status: res.status,
        bundleDir: res.bundleDir,
        gates: res.gates,
      });
    },
  },

  governance_check: {
    name: "governance_check",
    description: "Evaluate governance risk tier, attestation expiry, and compliance readiness",
    category: "lifecycle",
    parameters: obj(),
    execute: (project) => JSON.stringify(evaluateGovernance(project)),
  },
};

export const lifecycleToolsPlugin: AidePlugin = {
  id: "@aide-ide/plugin-lifecycle-tools",
  name: "AIDE Lifecycle Tools & Policy Gates",
  version: "0.1.0",
  description: "Exposes AIDE eval, policy, security, flow, verify, deploy, and governance engines as policy-gated assistant tools.",
  lifecyclePhase: "harden",
  assistantTools: lifecycleTools,
  policyGates: {
    [coreAssistantPolicyGate.id]: coreAssistantPolicyGate,
  },
};

export interface GatedToolExecutionResult {
  allowed: boolean;
  ok: boolean;
  output: string;
  durationMs: number;
  blockedBy?: string;
  requiresApproval?: boolean;
  approvalId?: string;
}

export async function evaluateAssistantPolicyGates(
  project: LoadedAideProject,
  req: PolicyGateRequest,
  registry?: PluginRegistry
): Promise<PolicyGateDecision> {
  const reg = registry ?? createDefaultPluginRegistry();
  for (const gate of reg.listPolicyGates()) {
    const decision = await gate.evaluate(project, req);
    if (!decision.allowed) {
      return {
        ...decision,
        ruleId: decision.ruleId ?? gate.id,
      };
    }
  }
  return { allowed: true };
}

export async function executeGatedTool(
  project: LoadedAideProject,
  toolName: string,
  args: Record<string, unknown> = {},
  options: {
    registry?: PluginRegistry;
    agentId?: string;
    enqueueApproval?: boolean;
  } = {}
): Promise<GatedToolExecutionResult> {
  const started = Date.now();
  const reg = options.registry ?? createDefaultPluginRegistry();
  const tool = reg.getAssistantTool(toolName);
  if (!tool) {
    return {
      allowed: false,
      ok: false,
      output: `Error: Unknown tool "${toolName}"`,
      durationMs: Date.now() - started,
    };
  }

  const decision = await evaluateAssistantPolicyGates(
    project,
    {
      toolName: tool.name,
      category: tool.category,
      args,
      agentId: options.agentId,
    },
    reg
  );

  if (!decision.allowed) {
    let approvalId: string | undefined;
    if (decision.requiresApproval && options.enqueueApproval !== false) {
      const queue = new ApprovalQueue(project.rootDir);
      const item = queue.requestApproval({
        runId: `assistant-${Date.now()}`,
        agentId: options.agentId ?? "aide-assistant",
        nodeId: `tool:${tool.name}`,
        reason: decision.reason ?? `Tool "${tool.name}" requires approval`,
        input: args,
        proposedOutput: { toolName: tool.name, args },
      });
      approvalId = item.id;
    }
    return {
      allowed: false,
      ok: false,
      blockedBy: decision.ruleId,
      requiresApproval: decision.requiresApproval,
      approvalId,
      output: `Policy gate blocked tool "${tool.name}" (${decision.ruleId ?? "policy"}): ${decision.reason ?? "denied"}${approvalId ? ` [approvalId=${approvalId}]` : ""}`,
      durationMs: Date.now() - started,
    };
  }

  try {
    const raw = await tool.execute(project, args, { agentId: options.agentId });
    const safe = sanitizeTranscriptText(raw, project);
    return {
      allowed: true,
      ok: true,
      output: safe,
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return {
      allowed: true,
      ok: false,
      output: `Error: ${(err as Error).message}`,
      durationMs: Date.now() - started,
    };
  }
}
