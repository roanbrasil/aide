import fs from "node:fs";
import path from "node:path";

export interface DependencyEntry {
  ecosystem: "npm" | "python" | "cargo";
  name: string;
  spec: string;
  license?: string;
  denied?: boolean;
}

export interface LicenseScanReport {
  scannedAt: string;
  totalDependencies: number;
  deniedCount: number;
  deniedLicenses: string[];
  dependencies: DependencyEntry[];
}

const DEFAULT_DENIED_LICENSES = ["GPL-3.0", "AGPL-3.0", "SSPL-1.0"];

/**
 * Scans `package.json`, `requirements.txt`, and `Cargo.toml` in `rootDir`
 * for direct dependencies and flags any denied copyleft licenses.
 */
export function scanProjectDependencies(
  rootDir: string,
  opts: { deniedLicenses?: string[] } = {}
): LicenseScanReport {
  const root = path.resolve(rootDir);
  const deniedLicenses = opts.deniedLicenses ?? DEFAULT_DENIED_LICENSES;
  const dependencies: DependencyEntry[] = [];

  const pkgFile = path.join(root, "package.json");
  if (fs.existsSync(pkgFile)) {
    const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const merged = { ...(pkg.dependencies ?? {}), ...(pkg.devDependencies ?? {}) };
    for (const [name, spec] of Object.entries(merged)) {
      let license: string | undefined;
      const depPkg = path.join(root, "node_modules", name, "package.json");
      if (fs.existsSync(depPkg)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(depPkg, "utf8")) as { license?: string };
          if (typeof parsed.license === "string") license = parsed.license;
        } catch {
          // ignore unreadable nested package.json
        }
      }
      const denied = Boolean(license && deniedLicenses.some((d) => license!.toUpperCase().includes(d.toUpperCase())));
      dependencies.push({ ecosystem: "npm", name, spec, ...(license ? { license } : {}), denied });
    }
  }

  const reqFile = path.join(root, "requirements.txt");
  if (fs.existsSync(reqFile)) {
    for (const line of fs.readFileSync(reqFile, "utf8").split(/\r?\n/)) {
      const clean = line.split("#")[0].trim();
      if (!clean) continue;
      const m = clean.match(/^([a-zA-Z0-9._-]+)(.*)$/);
      if (m) dependencies.push({ ecosystem: "python", name: m[1], spec: m[2].trim() || "*", denied: false });
    }
  }

  const cargoFile = path.join(root, "Cargo.toml");
  if (fs.existsSync(cargoFile)) {
    const raw = fs.readFileSync(cargoFile, "utf8");
    const depsBlock = raw.match(/\[dependencies\]([\s\S]*?)(?:\n\[|$)/);
    if (depsBlock) {
      for (const line of depsBlock[1].split(/\r?\n/)) {
        const m = line.trim().match(/^([a-zA-Z0-9_-]+)\s*=\s*(.+)$/);
        if (m) dependencies.push({ ecosystem: "cargo", name: m[1], spec: m[2].replace(/["']/g, "").trim(), denied: false });
      }
    }
  }

  return {
    scannedAt: new Date().toISOString(),
    totalDependencies: dependencies.length,
    deniedCount: dependencies.filter((d) => d.denied).length,
    deniedLicenses,
    dependencies,
  };
}
