import fs from "node:fs";
import path from "node:path";
import type {
  AideDiagnostic,
  LoadedAideProject,
  PolicyCheckResult,
} from "../types.js";

const DEFAULT_PII_PATTERNS = [
  { name: "SSN", regex: /\b\d{3}-\d{2}-\d{4}\b/ },
  { name: "CPF", regex: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/ },
  { name: "Hardcoded API Key", regex: /\b(?:sk-[A-Za-z0-9]{16,}|AKIA[0-9A-Z]{16})\b/ },
];

/**
 * Evaluates all guardrails & policies in `policies/*.yaml` against the project's
 * agent code, manifest, contracts, and eval coverage. Emits LSP-compatible inline diagnostics.
 */
export function runPolicyChecks(project: LoadedAideProject): PolicyCheckResult {
  const diagnostics: AideDiagnostic[] = [];
  let checkedRules = 0;

  for (const policy of project.policies) {
    for (const rule of policy.rules) {
      checkedRules++;

      if (rule.type === "pii_guard" || rule.type === "forbidden_pattern") {
        const patterns =
          rule.patterns && rule.patterns.length > 0
            ? rule.patterns.map((p) => ({ name: p, regex: new RegExp(p) }))
            : DEFAULT_PII_PATTERNS;

        for (const agent of project.manifest.agents) {
          const abs = path.resolve(project.rootDir, agent.entry);
          if (!fs.existsSync(abs)) continue;
          const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);
          lines.forEach((line, idx) => {
            for (const pat of patterns) {
              const m = line.match(pat.regex);
              if (m) {
                diagnostics.push({
                  ruleId: rule.id,
                  policyId: policy.id,
                  severity: rule.severity,
                  message: `Policy "${rule.id}" violation (${pat.name}): avoid embedding sensitive data or forbidden pattern "${m[0]}"`,
                  file: agent.entry,
                  line: idx + 1,
                  column: (m.index ?? 0) + 1,
                });
              }
            }
          });
        }
      }

      if (rule.type === "tool_allowlist") {
        const allowed = new Set(rule.allowedTools ?? []);
        for (const graph of project.graphs) {
          for (const node of graph.nodes) {
            if (node.kind === "tool" && node.tool && !allowed.has(node.tool)) {
              diagnostics.push({
                ruleId: rule.id,
                policyId: policy.id,
                severity: rule.severity,
                message: `Tool "${node.tool}" on node "${node.id}" is not in allowedTools [${Array.from(allowed).join(", ")}]`,
                file: graph.entryFile,
                line: node.line,
                column: 1,
                nodeId: node.id,
              });
            }
          }
        }
      }

      if (rule.type === "eval_coverage") {
        const coveredAgents = new Set(project.evals.map((e) => e.agent));
        for (const agent of project.manifest.agents) {
          if (!coveredAgents.has(agent.id)) {
            diagnostics.push({
              ruleId: rule.id,
              policyId: policy.id,
              severity: rule.severity,
              message: `Agent "${agent.id}" has no eval suite coverage in evals/`,
              file: agent.entry,
              line: 1,
              column: 1,
            });
          }
        }
      }

      if (rule.type === "network_isolation") {
        const mode = project.manifest.network?.mode ?? "open";
        if (mode === "open") {
          diagnostics.push({
            ruleId: rule.id,
            policyId: policy.id,
            severity: rule.severity,
            message: `Project network.mode is "open"; air-gapped client environments require "closed" or "allowlist"`,
            file: "aide.yaml",
            line: 1,
            column: 1,
          });
        }
      }

      if (rule.type === "contract_enforcement" && rule.contract) {
        const exists = project.contracts.some((c) => c.id === rule.contract);
        if (!exists) {
          diagnostics.push({
            ruleId: rule.id,
            policyId: policy.id,
            severity: rule.severity,
            message: `Required data contract "${rule.contract}" not found in contracts/`,
            file: policy.filePath ?? "policies/",
            line: 1,
            column: 1,
          });
        }
      }
    }
  }

  const errors = diagnostics.filter((d) => d.severity === "error").length;
  const warnings = diagnostics.filter((d) => d.severity === "warning").length;

  return {
    passed: errors === 0,
    checkedPolicies: project.policies.length,
    checkedRules,
    errors,
    warnings,
    diagnostics,
  };
}
