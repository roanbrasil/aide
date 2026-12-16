import fs from "node:fs";
import path from "node:path";
import type { LoadedAideProject } from "../types.js";
import { listCloudTunnels } from "../cloud/tunnels.js";
import { listVectorCollections } from "../rag/pipeline.js";

export interface ArchitectureDiagramResult {
  mermaid: string;
  outPath: string;
  nodeCount: number;
}

/**
 * Generates a real Mermaid architecture diagram (#101) reflecting the project's
 * agents, graph nodes, models, connectors, cloud tunnels, and vector collections.
 */
export function generateProjectArchitectureDiagram(
  project: LoadedAideProject,
  outRelPath = "docs/architecture-generated.mmd"
): ArchitectureDiagramResult {
  const lines: string[] = ["flowchart LR"];
  let nodeCount = 0;

  const safe = (id: string) => id.replace(/[^a-zA-Z0-9_]/g, "_");

  lines.push(`  PROJ["Project: ${project.manifest.name}"]`);
  nodeCount += 1;

  for (const agent of project.manifest.agents) {
    const aid = `AG_${safe(agent.id)}`;
    lines.push(`  ${aid}["Agent: ${agent.name}"]`);
    lines.push(`  PROJ --> ${aid}`);
    nodeCount += 1;
    if (agent.model) {
      const mid = `MOD_${safe(agent.model)}`;
      lines.push(`  ${mid}(["Model: ${agent.model}"])`);
      lines.push(`  ${aid} --> ${mid}`);
      nodeCount += 1;
    }
  }

  for (const g of project.graphs) {
    for (const edge of g.edges) {
      lines.push(`  N_${safe(edge.from)}["${edge.from}"] --> N_${safe(edge.to)}["${edge.to}"]`);
    }
    nodeCount += g.nodes.length;
  }

  for (const c of project.manifest.connectors ?? []) {
    const cid = `CON_${safe(c.id)}`;
    lines.push(`  ${cid}[("Connector: ${c.id} (${c.type})")]`);
    lines.push(`  PROJ --> ${cid}`);
    nodeCount += 1;
  }

  for (const t of listCloudTunnels(project.rootDir)) {
    const tid = `TUN_${safe(t.id)}`;
    lines.push(`  ${tid}[("Tunnel: ${t.id} (${t.cloud}/${t.databaseType})")]`);
    lines.push(`  PROJ --> ${tid}`);
    nodeCount += 1;
  }

  for (const v of listVectorCollections(project.rootDir)) {
    const vid = `VEC_${safe(v.collection)}`;
    lines.push(`  ${vid}[("VectorStore: ${v.collection} (${v.chunks} chunks)")]`);
    lines.push(`  PROJ --> ${vid}`);
    nodeCount += 1;
  }

  const mermaid = lines.join("\n") + "\n";
  const outPath = path.resolve(project.rootDir, outRelPath);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, mermaid, "utf8");
  return { mermaid, outPath, nodeCount };
}
