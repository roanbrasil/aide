import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { loadAgentGraph } from "../graph/sync.js";
import { formatValidationIssues, validateAideProject } from "./validator.js";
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

export interface LoadAideProjectOptions {
  /** When true, runs full schema and cross-reference validation before loading. */
  validate?: boolean;
}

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
    let parsed: unknown;
    try {
      parsed = YAML.parse(fs.readFileSync(abs, "utf8"));
    } catch (err) {
      throw new Error(`Invalid YAML in ${path.relative(rootDir, abs)}: ${(err as Error).message}`);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error(`Expected YAML mapping object in ${path.relative(rootDir, abs)}`);
    }
    const obj = parsed as T;
    obj.filePath = path.relative(rootDir, abs);
    return obj;
  });
}

export function loadAideProject(
  rootDir: string,
  options: LoadAideProjectOptions = {}
): LoadedAideProject {
  const resolvedRoot = path.resolve(rootDir);
  const manifestPath = path.join(resolvedRoot, "aide.yaml");
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`No aide.yaml manifest found in ${resolvedRoot}`);
  }

  if (options.validate) {
    const validation = validateAideProject(resolvedRoot);
    if (!validation.valid) {
      throw new Error(
        `Project validation failed for ${resolvedRoot}:\n${formatValidationIssues(validation)}`
      );
    }
  }

  let rawManifest: unknown;
  try {
    rawManifest = YAML.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    throw new Error(`Invalid YAML in aide.yaml: ${(err as Error).message}`);
  }
  if (!rawManifest || typeof rawManifest !== "object" || Array.isArray(rawManifest)) {
    throw new Error(`aide.yaml in ${resolvedRoot} must be a YAML mapping object`);
  }
  const manifest = rawManifest as AideManifest;
  if (!manifest.name || typeof manifest.name !== "string") {
    throw new Error(`aide.yaml in ${resolvedRoot} is missing required string field "name"`);
  }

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
