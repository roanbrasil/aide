import type { AgentGraph, FlowSpec, LoadedAideProject } from "../types.js";
import { evaluateGovernance } from "../governance/govern.js";

/** Exports an AgentGraph as deterministic Mermaid flowchart syntax (#85). */
export function exportAgentGraphMermaid(graph: AgentGraph): string {
  const lines = ["flowchart LR"];
  for (const n of graph.nodes) {
    const safeLabel = `${n.label} (${n.kind})`.replace(/"/g, "'");
    lines.push(`  ${n.id}["${safeLabel}"]`);
  }
  for (const e of graph.edges) {
    if (e.condition) {
      lines.push(`  ${e.from} -->|${e.condition}| ${e.to}`);
    } else {
      lines.push(`  ${e.from} --> ${e.to}`);
    }
  }
  return lines.join("\n");
}

/** Exports an n8n-style FlowSpec as deterministic Mermaid flowchart syntax (#85). */
export function exportFlowMermaid(flow: FlowSpec): string {
  const lines = ["flowchart LR"];
  for (const n of flow.nodes) {
    const safeLabel = `${n.label} (${n.type})`.replace(/"/g, "'");
    lines.push(`  ${n.id}["${safeLabel}"]`);
  }
  for (const e of flow.edges) {
    const lbl = e.onError ? "on error" : e.condition;
    lines.push(lbl ? `  ${e.from} -->|${lbl}| ${e.to}` : `  ${e.from} --> ${e.to}`);
  }
  return lines.join("\n");
}

/** Exports an AgentGraph as a deterministic, self-contained SVG diagram (#85). */
export function exportAgentGraphSvg(graph: AgentGraph): string {
  const width = Math.max(640, ...graph.nodes.map((n) => n.position.x + 220));
  const height = Math.max(240, ...graph.nodes.map((n) => n.position.y + 120));
  const pos = new Map(graph.nodes.map((n) => [n.id, n.position]));

  const edges = graph.edges
    .map((e) => {
      const a = pos.get(e.from);
      const b = pos.get(e.to);
      if (!a || !b) return "";
      const x1 = a.x + 170;
      const y1 = a.y + 36;
      const x2 = b.x;
      const y2 = b.y + 36;
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#528bff" stroke-width="2" />`;
    })
    .join("\n  ");

  const nodes = graph.nodes
    .map(
      (n) =>
        `<g transform="translate(${n.position.x},${n.position.y})">` +
        `<rect width="170" height="72" rx="8" fill="#1e1f22" stroke="#528bff" stroke-width="1.5" />` +
        `<text x="12" y="24" fill="#868a91" font-family="sans-serif" font-size="10">${n.kind.toUpperCase()}</text>` +
        `<text x="12" y="48" fill="#dfe1e5" font-family="sans-serif" font-size="13" font-weight="600">${n.label}</text>` +
        `</g>`
    )
    .join("\n  ");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">\n  <rect width="100%" height="100%" fill="#131620" />\n  ${edges}\n  ${nodes}\n</svg>\n`;
}

/** Generates a deterministic Markdown Project Architecture & Delivery Report (#85). */
export function generateProjectReportMarkdown(project: LoadedAideProject): string {
  const gov = evaluateGovernance(project);
  const sections: string[] = [
    `# Project Delivery Report — ${project.manifest.name}`,
    "",
    `- **Version:** ${project.manifest.version}`,
    `- **Client:** ${project.manifest.client?.name ?? "Unspecified"}`,
    `- **Environment:** ${project.manifest.client?.environment ?? "unspecified"} (Network mode: \`${project.manifest.network?.mode ?? "closed"}\`)`,
    `- **Governance Gate:** ${gov.passed ? "PASSED" : "INCOMPLETE"} (Risk tier: \`${gov.riskTier}\`, ${gov.completenessPct}%)`,
    "",
    "## Agent Architecture",
    ...project.graphs.flatMap((g) => [
      `### ${g.agentId} (\`${g.entryFile}\`, ${g.runtime})`,
      "```mermaid",
      exportAgentGraphMermaid(g),
      "```",
      "",
    ]),
    "## Automation Flows",
    ...(project.flows.length
      ? project.flows.flatMap((f) => [
          `### ${f.name} (\`${f.id}\`, trigger: \`${f.trigger.type}\`)`,
          "```mermaid",
          exportFlowMermaid(f),
          "```",
          "",
        ])
      : ["_No automation flows configured._", ""]),
    "## Models & Tools",
    ...(project.manifest.models ?? []).map((m) => `- **Model \`${m.id}\`**: ${m.provider} · \`${m.model}\``),
    ...(project.manifest.tools ?? []).map((t) => `- **Tool \`${t.id}\`** (${t.type}): ${t.description ?? t.server ?? ""}`),
    "",
    "## Eval Suites & Guardrails",
    ...project.evals.map((e) => `- Eval Suite **${e.name}** (\`${e.id}\`): threshold ${Math.round((e.passThreshold ?? 0.95) * 100)}%, ${e.assertions.length} assertions`),
    ...project.policies.map((p) => `- Policy **${p.name}** (\`${p.id}\`): ${p.rules.length} rules`),
    "",
    "## Deployment Targets",
    ...project.deployTargets.map((d) => `- **${d.name}** (\`${d.id}\`): ${d.environment} / ${d.strategy} (namespace: \`${d.namespace ?? "default"}\`)`),
    "",
  ];
  return sections.join("\n");
}
