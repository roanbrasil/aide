import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { loadAgentGraph } from "../graph/sync.js";
import type {
  AideManifest,
  DataContract,
  DeployTarget,
  DiscoveryMap,
  EvalSuite,
  FlowSpec,
  HookFile,
  LoadedAideProject,
  PolicySpec,
} from "../types.js";

function loadYamlDir<T extends { filePath?: string }>(
  rootDir: string,
  subDir: string
): T[] {
  const fullDir = path.join(rootDir, subDir);
  if (!fs.existsSync(fullDir)) return [];

  const entries = fs
    .readdirSync(fullDir)
    .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
    .sort();

  return entries.map((file) => {
    const abs = path.join(fullDir, file);
    const parsed = YAML.parse(fs.readFileSync(abs, "utf8")) as T;
    parsed.filePath = path.relative(rootDir, abs);
    return parsed;
  });
}

export function loadAideProject(rootDir: string): LoadedAideProject {
  const resolvedRoot = path.resolve(rootDir);
  const manifestPath = path.join(resolvedRoot, "aide.yaml");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`No aide.yaml manifest found in ${resolvedRoot}`);
  }

  const manifest = YAML.parse(
    fs.readFileSync(manifestPath, "utf8")
  ) as AideManifest;

  const discovery = loadYamlDir<DiscoveryMap>(resolvedRoot, "discovery");
  const contracts = loadYamlDir<DataContract>(resolvedRoot, "contracts");
  const evals = loadYamlDir<EvalSuite>(resolvedRoot, "evals");
  const policies = loadYamlDir<PolicySpec>(resolvedRoot, "policies");
  const flows = loadYamlDir<FlowSpec>(resolvedRoot, "flows");
  const hooks = loadYamlDir<HookFile>(resolvedRoot, "hooks");
  const deployTargets = loadYamlDir<DeployTarget>(resolvedRoot, "deploy");

  const graphs = (manifest.agents ?? []).map((agent) =>
    loadAgentGraph(resolvedRoot, agent)
  );

  return {
    rootDir: resolvedRoot,
    manifest,
    discovery,
    contracts,
    evals,
    policies,
    flows,
    hooks,
    deployTargets,
    graphs,
  };
}
