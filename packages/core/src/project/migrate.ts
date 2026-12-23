import fs from "node:fs";
import path from "node:path";

const TYPED_DIRS = [
  "discovery",
  "contracts",
  "evals",
  "policies",
  "flows",
  "hooks",
  "deploy",
];

export interface MigrateApiVersionResult {
  targetVersion: string;
  dryRun: boolean;
  updatedFiles: Array<{ file: string; from: string; to: string }>;
  unchangedFiles: number;
}

/**
 * Migrates `apiVersion` fields across `aide.yaml` and typed project YAML files.
 */
export function migrateApiVersion(
  rootDir: string,
  options: { to?: string; from?: string; dryRun?: boolean } = {}
): MigrateApiVersionResult {
  const resolvedRoot = path.resolve(rootDir);
  const targetVersion = options.to?.trim() || "aide/v1";
  const fromFilter = options.from?.trim();
  const dryRun = Boolean(options.dryRun);
  const updatedFiles: Array<{ file: string; from: string; to: string }> = [];
  let unchangedFiles = 0;

  const candidates: string[] = [];
  const manifestPath = path.join(resolvedRoot, "aide.yaml");
  if (fs.existsSync(manifestPath)) candidates.push(manifestPath);

  for (const dir of TYPED_DIRS) {
    const fullDir = path.join(resolvedRoot, dir);
    if (!fs.existsSync(fullDir)) continue;
    for (const file of fs.readdirSync(fullDir).sort()) {
      if (file.endsWith(".yaml") || file.endsWith(".yml")) {
        candidates.push(path.join(fullDir, file));
      }
    }
  }

  const re = /^(apiVersion\s*:\s*)(['"]?)([^\s'"#]+)\2(.*)$/m;
  for (const abs of candidates) {
    const rel = path.relative(resolvedRoot, abs).replace(/\\/g, "/");
    const content = fs.readFileSync(abs, "utf8");
    const match = content.match(re);
    if (!match) {
      unchangedFiles++;
      continue;
    }
    const current = match[3];
    if (current === targetVersion || (fromFilter && current !== fromFilter)) {
      unchangedFiles++;
      continue;
    }
    const nextContent = content.replace(re, `$1${match[2]}${targetVersion}${match[2]}$4`);
    if (!dryRun) {
      fs.writeFileSync(abs, nextContent, "utf8");
    }
    updatedFiles.push({ file: rel, from: current, to: targetVersion });
  }

  return {
    targetVersion,
    dryRun,
    updatedFiles,
    unchangedFiles,
  };
}
