import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { LoadedAideProject } from "../types.js";

export interface SupplyChainArtifact {
  path: string;
  kind: "model" | "dataset" | "package-manifest";
  format: string;
  sha256: string;
  sizeBytes: number;
  safeFormat: boolean;
  license?: string;
}

export interface SupplyChainFinding {
  id: string;
  severity: "critical" | "high" | "medium" | "low";
  file: string;
  message: string;
  remediation: string;
}

export interface SupplyChainOptions {
  expectedHashes?: Record<string, string>;
  deniedLicenses?: string[];
  offlineAdvisoryDb?: Array<{ ecosystem: "python" | "node" | "rust"; pkg: string; advisory: string; severity: "critical" | "high" | "medium" }>;
}

export interface SupplyChainScanResult {
  passed: boolean;
  artifacts: SupplyChainArtifact[];
  findings: SupplyChainFinding[];
  bom: {
    project: string;
    version: string;
    generatedAt: string;
    models: SupplyChainArtifact[];
    datasets: SupplyChainArtifact[];
    manifests: SupplyChainArtifact[];
  };
}

const IGNORED = new Set([".git", "node_modules", ".aide", "dist", "target", "__pycache__", "bundles", "release", "vendor"]);
const MODEL_EXTS = new Set([".pkl", ".pickle", ".pt", ".pth", ".bin", ".safetensors", ".onnx", ".gguf"]);
const SAFE_MODEL_EXTS = new Set([".safetensors", ".onnx", ".gguf"]);
const DATASET_EXTS = new Set([".jsonl", ".csv", ".parquet"]);

// Static byte-level signatures of executable pickle payloads (never executes the file!)
const MALICIOUS_PICKLE_MARKERS = [
  Buffer.from("posix\nsystem"),
  Buffer.from("os\nsystem"),
  Buffer.from("subprocess"),
  Buffer.from("builtins\neval"),
  Buffer.from("builtins\nexec"),
  Buffer.from("nt\nsystem"),
];

const DEFAULT_DENIED_LICENSES = ["AGPL-3.0", "GPL-3.0", "CC-BY-NC-4.0"];

const DEFAULT_OFFLINE_ADVISORIES: NonNullable<SupplyChainOptions["offlineAdvisoryDb"]> = [
  { ecosystem: "python", pkg: "pyyaml==5.3", advisory: "CVE-2020-14343 arbitrary code execution in PyYAML <5.4", severity: "critical" },
  { ecosystem: "python", pkg: "torch==1.12.0", advisory: "CVE-2022-45907 command injection in torch.jit", severity: "high" },
];

function sha256File(absPath: string): { sha256: string; sizeBytes: number; buf: Buffer } {
  const buf = fs.readFileSync(absPath);
  return {
    sha256: crypto.createHash("sha256").update(buf).digest("hex"),
    sizeBytes: buf.length,
    buf,
  };
}

function walkAll(rootDir: string, rel = "", out: string[] = []): string[] {
  const abs = path.join(rootDir, rel);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    if (IGNORED.has(entry.name)) continue;
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walkAll(rootDir, childRel, out);
    else out.push(childRel);
  }
  return out;
}

/**
 * Static Model & Supply-Chain Security Scanner + AI BOM Generator (#96).
 * Never executes model files; inspects binary bytes, verifies SHA-256 hashes,
 * enforces license policies, and audits offline dependency advisories.
 */
export function runSupplyChainScan(
  project: LoadedAideProject,
  options: SupplyChainOptions = {}
): SupplyChainScanResult {
  const files = walkAll(project.rootDir);
  const artifacts: SupplyChainArtifact[] = [];
  const findings: SupplyChainFinding[] = [];
  const expectedHashes = options.expectedHashes ?? {};
  const denied = new Set((options.deniedLicenses ?? DEFAULT_DENIED_LICENSES).map((l) => l.toUpperCase()));
  const advisories = options.offlineAdvisoryDb ?? DEFAULT_OFFLINE_ADVISORIES;

  for (const rel of files) {
    const abs = path.join(project.rootDir, rel);
    const ext = path.extname(rel).toLowerCase();
    const base = path.basename(rel);

    // 1. Model artifacts (static inspection only — never executed)
    if (MODEL_EXTS.has(ext)) {
      const { sha256, sizeBytes, buf } = sha256File(abs);
      const safeFormat = SAFE_MODEL_EXTS.has(ext);
      artifacts.push({ path: rel, kind: "model", format: ext.slice(1), sha256, sizeBytes, safeFormat });

      if (!safeFormat) {
        const hit = MALICIOUS_PICKLE_MARKERS.find((m) => buf.includes(m));
        if (hit) {
          findings.push({
            id: "AIDE-SC-001",
            severity: "critical",
            file: rel,
            message: `Malicious executable pickle payload detected (${hit.toString("utf8").replace(/\n/g, ".")})`,
            remediation: "Quarantine this model file and convert weights to .safetensors or .onnx.",
          });
        } else {
          findings.push({
            id: "AIDE-SC-002",
            severity: "medium",
            file: rel,
            message: `Unsafe pickle-based model format (${ext}); prefer .safetensors or .onnx`,
            remediation: "Re-export model weights in .safetensors format.",
          });
        }
      }

      if (expectedHashes[rel] && expectedHashes[rel].toLowerCase() !== sha256) {
        findings.push({
          id: "AIDE-SC-003",
          severity: "critical",
          file: rel,
          message: `SHA-256 hash mismatch (expected ${expectedHashes[rel].slice(0, 12)}…, got ${sha256.slice(0, 12)}…)`,
          remediation: "Re-verify model provenance and re-download from trusted registry.",
        });
      }
    }

    // 2. Datasets
    if (DATASET_EXTS.has(ext)) {
      const { sha256, sizeBytes } = sha256File(abs);
      artifacts.push({ path: rel, kind: "dataset", format: ext.slice(1), sha256, sizeBytes, safeFormat: true });
      if (expectedHashes[rel] && expectedHashes[rel].toLowerCase() !== sha256) {
        findings.push({
          id: "AIDE-SC-003",
          severity: "critical",
          file: rel,
          message: `Dataset SHA-256 hash mismatch for ${rel}`,
          remediation: "Verify dataset integrity against signed manifest.",
        });
      }
    }

    // 3. Dependency manifests & license checks
    if (base === "package.json" || base === "Cargo.toml" || base === "requirements.txt") {
      const { sha256, sizeBytes, buf } = sha256File(abs);
      const text = buf.toString("utf8");
      let license: string | undefined;

      if (base === "package.json") {
        try {
          const pkg = JSON.parse(text) as { license?: string };
          license = pkg.license;
        } catch {
          // ignore
        }
      } else if (base === "Cargo.toml") {
        const m = text.match(/^\s*license\s*=\s*"([^"]+)"/m);
        if (m) license = m[1];
      }

      artifacts.push({ path: rel, kind: "package-manifest", format: base, sha256, sizeBytes, safeFormat: true, license });

      if (license && denied.has(license.toUpperCase())) {
        findings.push({
          id: "AIDE-SC-004",
          severity: "high",
          file: rel,
          message: `Denied license "${license}" detected in ${rel}`,
          remediation: "Replace dependency or update organization license policy.",
        });
      }

      // Offline vulnerability check
      for (const adv of advisories) {
        if (text.toLowerCase().includes(adv.pkg.toLowerCase())) {
          findings.push({
            id: "AIDE-SC-005",
            severity: adv.severity,
            file: rel,
            message: `Vulnerable dependency "${adv.pkg}": ${adv.advisory}`,
            remediation: "Upgrade to a patched version.",
          });
        }
      }
    }
  }

  const blocking = findings.some((f) => f.severity === "critical" || f.severity === "high");
  return {
    passed: !blocking,
    artifacts,
    findings,
    bom: {
      project: project.manifest.name,
      version: project.manifest.version,
      generatedAt: new Date().toISOString(),
      models: artifacts.filter((a) => a.kind === "model"),
      datasets: artifacts.filter((a) => a.kind === "dataset"),
      manifests: artifacts.filter((a) => a.kind === "package-manifest"),
    },
  };
}
