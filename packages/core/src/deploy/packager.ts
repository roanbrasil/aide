import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { DeployApproval, DeployPackResult, LoadedAideProject } from "../types.js";
import { runEvalSuite } from "../evals/runner.js";
import { runPolicyChecks } from "../policies/engine.js";

const APPROVALS_REL_PATH = path.join(".aide", "deploy-approvals.json");

/**
 * Resolves the current Git HEAD commit SHA for a project directory, or null if not a Git repo.
 */
export function resolveProjectCommitSha(rootDir: string): string | null {
  try {
    const out = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: rootDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return /^[0-9a-f]{7,40}$/i.test(out) ? out : null;
  } catch {
    return null;
  }
}

/**
 * Loads recorded deploy approvals from `.aide/deploy-approvals.json`.
 */
export function loadDeployApprovals(rootDir: string): DeployApproval[] {
  const file = path.join(rootDir, APPROVALS_REL_PATH);
  if (!fs.existsSync(file)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(parsed) ? (parsed as DeployApproval[]) : [];
  } catch {
    return [];
  }
}

const BUNDLE_TOP_DIRS = ["agents", "contracts", "policies", "prompts", "datasets", "wheels"];
const BUNDLE_DEP_FILES = ["aide.yaml", "requirements.txt", "pyproject.toml", "package.json", "package-lock.json"];

/**
 * Returns modified or untracked files that affect the release bundle (ignoring `.aide/` and build caches).
 */
export function collectDirtyBundleFiles(rootDir: string): string[] {
  try {
    const out = execFileSync("git", ["--no-pager", "status", "--porcelain=v1", "-uall", "--", "."], {
      cwd: rootDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const dirty = new Set<string>();
    for (const rawLine of out.split(/\r?\n/)) {
      if (rawLine.length < 4) continue;
      let file = rawLine.slice(3).trim();
      const arrow = file.indexOf(" -> ");
      if (arrow !== -1) file = file.slice(arrow + 4);
      file = file.replace(/^"|"$/g, "").replace(/\\/g, "/");
      if (
        !file ||
        file.startsWith(".aide/") ||
        file === ".aide" ||
        file.startsWith("deploy/bundles/") ||
        file.includes("/node_modules/") ||
        file.startsWith("node_modules/") ||
        file.includes("/__pycache__/") ||
        file.startsWith("__pycache__/")
      ) {
        continue;
      }
      dirty.add(file);
    }
    return [...dirty].sort();
  } catch {
    return [];
  }
}

/**
 * Computes a deterministic SHA-256 content digest across bundle-relevant files.
 * Used to bind human release approvals when the project is outside Git (#324).
 */
export function computeProjectContentDigest(rootDir: string): string {
  const hash = crypto.createHash("sha256");
  const relFiles: string[] = [];
  const walk = (absDir: string, relPrefix: string): void => {
    if (!fs.existsSync(absDir)) return;
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name === "node_modules" || entry.name === ".git" || entry.name === "__pycache__" || entry.name === "bundles") {
        continue;
      }
      const childAbs = path.join(absDir, entry.name);
      const childRel = `${relPrefix}/${entry.name}`;
      if (entry.isDirectory()) walk(childAbs, childRel);
      else if (entry.isFile()) relFiles.push(childRel);
    }
  };
  for (const f of BUNDLE_DEP_FILES) {
    if (fs.existsSync(path.join(rootDir, f))) relFiles.push(f);
  }
  for (const d of BUNDLE_TOP_DIRS) {
    walk(path.join(rootDir, d), d);
  }
  relFiles.sort();
  for (const rel of relFiles) {
    hash.update(rel);
    hash.update("\0");
    hash.update(fs.readFileSync(path.join(rootDir, rel)));
    hash.update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}

/**
 * Records a human release approval for a deploy target bound to the current commit SHA
 * (or a SHA-256 content digest when outside Git).
 */
export function recordDeployApproval(
  project: LoadedAideProject,
  targetId: string,
  approver: string,
  note?: string
): DeployApproval {
  const target = project.deployTargets.find((t) => t.id === targetId);
  if (!target) {
    throw new Error(`Deploy target "${targetId}" not found in deploy/`);
  }
  const cleanApprover = approver.trim();
  if (!cleanApprover) {
    throw new Error("Approver identity is required (use --by <name-or-email>).");
  }
  const commitSha = resolveProjectCommitSha(project.rootDir) ?? computeProjectContentDigest(project.rootDir);
  const approval: DeployApproval = {
    targetId,
    approver: cleanApprover,
    commitSha,
    timestamp: new Date().toISOString(),
    ...(note && note.trim() ? { note: note.trim() } : {}),
  };

  const file = path.join(project.rootDir, APPROVALS_REL_PATH);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const existing = loadDeployApprovals(project.rootDir);
  existing.push(approval);
  fs.writeFileSync(file, JSON.stringify(existing, null, 2), "utf8");
  return approval;
}

/**
 * Finds the latest valid approval matching `targetId` and the current `commitSha`.
 */
export function findValidDeployApproval(
  rootDir: string,
  targetId: string,
  commitSha: string | null
): DeployApproval | undefined {
  const approvals = loadDeployApprovals(rootDir);
  const expectedSha = commitSha ?? computeProjectContentDigest(rootDir);
  for (let i = approvals.length - 1; i >= 0; i--) {
    const a = approvals[i];
    if (a.targetId === targetId && a.commitSha === expectedSha) {
      return a;
    }
  }
  return undefined;
}

/**
 * Validates deployment gates (policies, every eval suite, and human approval) and packages
 * an air-gap-ready deployment bundle (vendored app, hardened Dockerfile, strategy-specific
 * manifests/Helm/Terraform/binary launcher, CycloneDX 1.5 SBOM, SHA-256 checksums, and optional
 * Ed25519 signature).
 */
export async function packDeployBundle(
  project: LoadedAideProject,
  targetId?: string,
  options: { force?: boolean; forceReason?: string; signingKeyPem?: string } = {}
): Promise<DeployPackResult> {
  const target = targetId
    ? project.deployTargets.find((t) => t.id === targetId)
    : project.deployTargets[0];

  if (!target) {
    throw new Error(
      targetId
        ? `Deploy target "${targetId}" not found in deploy/`
        : `No deploy targets found in ${project.rootDir}/deploy/`
    );
  }

  const commitSha = resolveProjectCommitSha(project.rootDir);
  const gates: DeployPackResult["gates"] = [];
  const evalRunIds: string[] = [];

  // Gate 1: Policies
  const policyRes = runPolicyChecks(project);
  if (target.gates?.requirePoliciesPass !== false) {
    gates.push({
      name: "policies",
      passed: policyRes.passed,
      detail: policyRes.passed
        ? `All ${policyRes.checkedRules} guardrail rules passed`
        : `${policyRes.errors} policy error(s), ${policyRes.warnings} warning(s)`,
    });
  }

  // Gate 2: Evals — every suite must pass; requiring evals with none defined fails closed
  if (target.gates?.requireEvalsPass !== false) {
    if (project.evals.length === 0 && target.gates?.requireEvalsPass === true) {
      gates.push({ name: "evals", passed: false, detail: "Evals are required but evals/ has no suite" });
    }
    for (const suite of project.evals) {
      const evalRes = await runEvalSuite(project, suite.id);
      evalRunIds.push(evalRes.runId);
      const minRate = Math.max(evalRes.passThreshold, target.gates?.minEvalPassRate ?? 0);
      const rawRate = evalRes.total > 0 ? evalRes.passed / evalRes.total : 0;
      gates.push({
        name: project.evals.length > 1 ? `evals:${suite.id}` : "evals",
        // A simulated run never executed the agent, so it cannot release anything.
        // Enforce the stricter of suite & deploy thresholds using raw unrounded counts (#329).
        passed: !evalRes.simulated && evalRes.total > 0 && rawRate >= minRate,
        simulated: evalRes.simulated,
        detail: `Suite "${evalRes.suiteId}": ${evalRes.passed}/${evalRes.total} passed (${Math.round(
          rawRate * 100
        )}%, required >= ${Math.round(minRate * 100)}%)${evalRes.simulated ? " — SIMULATED, the agent was not executed" : ""}${evalRes.statusReason ? ` — ${evalRes.statusReason}` : ""}`,
      });
    }
  }

  // Gate 3: Human approval bound to targetId + current commit SHA (or content digest outside Git)
  // AND clean working tree for bundle-relevant files (#324).
  const dirtyFiles = commitSha ? collectDirtyBundleFiles(project.rootDir) : [];
  let approval: DeployApproval | undefined;
  if (target.gates?.requireHumanApproval === true) {
    approval = findValidDeployApproval(project.rootDir, target.id, commitSha);
    const shaLabel = commitSha ? commitSha.slice(0, 12) : computeProjectContentDigest(project.rootDir).slice(0, 19);
    const dirtyBlocked = Boolean(approval && dirtyFiles.length > 0);
    gates.push({
      name: "human_approval",
      passed: Boolean(approval) && !dirtyBlocked,
      detail: dirtyBlocked
        ? `Working tree differs from approved commit ${shaLabel}: ${dirtyFiles.slice(0, 10).join(", ")}${dirtyFiles.length > 10 ? ", ..." : ""}`
        : approval
        ? `Approved by ${approval.approver} at ${approval.timestamp} for ${commitSha ? "commit" : "digest"} ${shaLabel}`
        : `Missing human approval for target "${target.id}" at ${commitSha ? "commit" : "digest"} ${shaLabel} (run: aide deploy approve --target ${target.id} --by <name>)`,
    });
  }

  const allPassed = gates.every((g) => g.passed);
  const timestamp = new Date().toISOString();
  const safeVersion =
    (project.manifest.version || "0.0.0")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "0.0.0";
  const releaseStamp = timestamp.replace(/[:.]/g, "-");
  const releaseNonce = crypto.randomBytes(4).toString("hex");
  const bundleDir = path.join(
    project.rootDir,
    "deploy",
    "bundles",
    target.id,
    `${safeVersion}-${releaseStamp}-${releaseNonce}`
  );
  const forced = Boolean(options.force && !allPassed);
  const forceReason = forced ? (options.forceReason?.trim() || "unspecified") : undefined;

  if (!allPassed && !options.force) {
    return {
      targetId: target.id,
      bundleDir,
      status: "blocked_by_gates",
      commitSha: commitSha ?? undefined,
      evalRunIds,
      approval,
      gates,
      files: [],
      timestamp,
    };
  }

  fs.mkdirSync(bundleDir, { recursive: true });
  const generatedFiles: string[] = [];

  const copyDirIfExists = (relDir: string, destDir: string): void => {
    const src = path.join(project.rootDir, relDir);
    if (!fs.existsSync(src)) return;
    fs.cpSync(src, destDir, {
      recursive: true,
      filter: (p) => {
        const base = path.basename(p);
        return base !== "node_modules" && base !== ".git" && base !== "__pycache__" && base !== "bundles";
      },
    });
  };

  // 0. Vendor project artifacts into bundle/app/
  const appDir = path.join(bundleDir, "app");
  fs.mkdirSync(appDir, { recursive: true });
  fs.copyFileSync(path.join(project.rootDir, "aide.yaml"), path.join(appDir, "aide.yaml"));
  for (const dir of ["agents", "contracts", "policies", "prompts", "datasets", "wheels"]) {
    copyDirIfExists(dir, path.join(appDir, dir));
  }
  for (const depFile of ["requirements.txt", "pyproject.toml", "package.json", "package-lock.json"]) {
    const abs = path.join(project.rootDir, depFile);
    if (fs.existsSync(abs)) fs.copyFileSync(abs, path.join(appDir, depFile));
  }

  const imageRef = `${target.registry ?? "registry.client.internal"}/${project.manifest.name}:${project.manifest.version}`;
  const networkMode = project.manifest.network?.mode ?? "closed";
  const otlpEndpoint = target.observability?.otlpEndpoint ?? "http://otel-collector.internal:4318";
  const primaryAgent = project.manifest.agents[0];
  const hasWheels = fs.existsSync(path.join(appDir, "wheels"));
  const hasReqs = fs.existsSync(path.join(appDir, "requirements.txt"));
  const hasPkgJson = fs.existsSync(path.join(appDir, "package.json"));

  // 1. Hardened non-root Dockerfile with offline dependency hooks
  const dockerfile =
    primaryAgent?.runtime === "python"
      ? [
          "FROM python:3.11-slim",
          "RUN groupadd -r aide && useradd -r -g aide aide",
          "WORKDIR /app",
          "COPY app/ ./",
          hasReqs && hasWheels
            ? "RUN pip install --no-cache-dir --no-index --find-links=/app/wheels -r requirements.txt"
            : hasReqs
            ? "# Offline note: mount or copy /app/wheels before building in an air-gapped environment\nRUN if [ -d /app/wheels ]; then pip install --no-cache-dir --no-index --find-links=/app/wheels -r requirements.txt; fi"
            : "# No requirements.txt declared",
          `ENV AIDE_NETWORK_MODE=${networkMode} PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1`,
          "USER aide",
          `HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import os; assert os.path.exists('${primaryAgent.entry}')"`,
          `CMD ["python", "${primaryAgent.entry}"]`,
          "",
        ].join("\n")
      : [
          "FROM node:20-alpine",
          "RUN addgroup -S aide && adduser -S aide -G aide",
          "WORKDIR /app",
          "COPY app/ ./",
          hasPkgJson
            ? "RUN if [ -f package-lock.json ] && [ -d /root/.npm ]; then npm ci --omit=dev --offline; fi"
            : "# No package.json declared",
          `ENV AIDE_NETWORK_MODE=${networkMode} NODE_ENV=production`,
          "USER aide",
          `HEALTHCHECK --interval=30s --timeout=5s CMD node -e "require('fs').accessSync('${primaryAgent?.entry ?? "agents/index.js"}')"`,
          `CMD ["node", "${primaryAgent?.entry ?? "agents/index.js"}"]`,
          "",
        ].join("\n");
  fs.writeFileSync(path.join(bundleDir, "Dockerfile"), dockerfile, "utf8");
  generatedFiles.push("Dockerfile");

  // 2. Hardened Kubernetes Deployment Manifest (probes, resources, securityContext, secretRef)
  const k8sManifest = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: ${project.manifest.name}
  namespace: ${target.namespace ?? "aide-agents"}
  labels:
    app.kubernetes.io/managed-by: aide
    aide.dev/target: ${target.id}
spec:
  replicas: 2
  selector:
    matchLabels:
      app: ${project.manifest.name}
  template:
    metadata:
      labels:
        app: ${project.manifest.name}
    spec:
      securityContext:
        runAsNonRoot: true
        runAsUser: 10001
        fsGroup: 10001
      containers:
        - name: agent
          image: ${imageRef}
          imagePullPolicy: IfNotPresent
          securityContext:
            allowPrivilegeEscalation: false
            readOnlyRootFilesystem: true
            capabilities:
              drop: ["ALL"]
          resources:
            requests:
              cpu: "250m"
              memory: "256Mi"
            limits:
              cpu: "1000m"
              memory: "1Gi"
          livenessProbe:
            exec:
              command: ["sh", "-c", "test -f /app/aide.yaml"]
            initialDelaySeconds: 10
            periodSeconds: 30
          readinessProbe:
            exec:
              command: ["sh", "-c", "test -f /app/aide.yaml"]
            initialDelaySeconds: 5
            periodSeconds: 15
          envFrom:
            - secretRef:
                name: ${project.manifest.name}-secrets
                optional: true
          env:
            - name: AIDE_NETWORK_MODE
              value: "${networkMode}"
            - name: OTEL_EXPORTER_OTLP_ENDPOINT
              value: "${otlpEndpoint}"
`;
  fs.writeFileSync(path.join(bundleDir, "deployment.yaml"), k8sManifest, "utf8");
  generatedFiles.push("deployment.yaml");

  // 2b. Strategy-specific deployment artifacts
  if (target.strategy === "helm-chart") {
    const chartDir = path.join(bundleDir, "chart");
    fs.mkdirSync(path.join(chartDir, "templates"), { recursive: true });
    fs.writeFileSync(
      path.join(chartDir, "Chart.yaml"),
      `apiVersion: v2\nname: ${project.manifest.name}\ndescription: AIDE air-gap agent chart\ntype: application\nversion: ${project.manifest.version}\nappVersion: "${project.manifest.version}"\n`,
      "utf8"
    );
    fs.writeFileSync(
      path.join(chartDir, "values.yaml"),
      `replicaCount: 2\nimage:\n  repository: ${target.registry ?? "registry.client.internal"}/${project.manifest.name}\n  tag: "${project.manifest.version}"\n  pullPolicy: IfNotPresent\nnetworkMode: "${networkMode}"\notlpEndpoint: "${otlpEndpoint}"\n`,
      "utf8"
    );
    fs.writeFileSync(path.join(chartDir, "templates", "deployment.yaml"), k8sManifest, "utf8");
    fs.writeFileSync(
      path.join(chartDir, "templates", "service.yaml"),
      `apiVersion: v1\nkind: Service\nmetadata:\n  name: ${project.manifest.name}\nspec:\n  selector:\n    app: ${project.manifest.name}\n  ports:\n    - port: 8080\n      targetPort: 8080\n`,
      "utf8"
    );
    generatedFiles.push("chart/Chart.yaml", "chart/values.yaml", "chart/templates/deployment.yaml", "chart/templates/service.yaml");
  } else if (target.strategy === "terraform") {
    const tfDir = path.join(bundleDir, "terraform");
    fs.mkdirSync(tfDir, { recursive: true });
    fs.writeFileSync(
      path.join(tfDir, "variables.tf"),
      `variable "namespace" {\n  type    = string\n  default = "${target.namespace ?? "aide-agents"}"\n}\nvariable "image" {\n  type    = string\n  default = "${imageRef}"\n}\n`,
      "utf8"
    );
    fs.writeFileSync(
      path.join(tfDir, "main.tf"),
      `terraform {\n  required_version = ">= 1.5.0"\n}\nresource "kubernetes_deployment" "agent" {\n  metadata {\n    name      = "${project.manifest.name}"\n    namespace = var.namespace\n  }\n  spec {\n    replicas = 2\n    selector {\n      match_labels = { app = "${project.manifest.name}" }\n    }\n    template {\n      metadata {\n        labels = { app = "${project.manifest.name}" }\n      }\n      spec {\n        container {\n          name  = "agent"\n          image = var.image\n        }\n      }\n    }\n  }\n}\n`,
      "utf8"
    );
    generatedFiles.push("terraform/variables.tf", "terraform/main.tf");
  } else if (target.strategy === "binary") {
    const runCmd =
      primaryAgent?.runtime === "python"
        ? `exec python3 "$DIR/app/${primaryAgent.entry}" "$@"`
        : `exec node "$DIR/app/${primaryAgent?.entry ?? "agents/index.js"}" "$@"`;
    fs.writeFileSync(
      path.join(bundleDir, "run.sh"),
      `#!/usr/bin/env bash\nset -euo pipefail\nDIR="$(cd "$(dirname "$0")" && pwd)"\nexport AIDE_NETWORK_MODE="${networkMode}"\n${runCmd}\n`,
      { encoding: "utf8", mode: 0o755 }
    );
    fs.writeFileSync(
      path.join(bundleDir, "install.sh"),
      `#!/usr/bin/env bash\nset -euo pipefail\nDEST="\${1:-/opt/${project.manifest.name}}"\nmkdir -p "$DEST"\ncp -r "$(dirname "$0")/." "$DEST/"\nchmod +x "$DEST/run.sh"\necho "Installed ${project.manifest.name} into $DEST"\n`,
      { encoding: "utf8", mode: 0o755 }
    );
    generatedFiles.push("run.sh", "install.sh");
  }

  // 3. CycloneDX 1.5 SBOM from real project dependencies
  const sbomComponents: Array<Record<string, unknown>> = [];
  if (hasReqs) {
    const lines = fs.readFileSync(path.join(appDir, "requirements.txt"), "utf8").split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.split("#")[0].trim();
      if (!line) continue;
      const m = line.match(/^([A-Za-z0-9._-]+)\s*(?:==|>=|<=|~=)?\s*([^\s;]+)?/);
      if (m) {
        sbomComponents.push({
          type: "library",
          name: m[1],
          version: m[2] ?? "unpinned",
          purl: `pkg:pypi/${m[1].toLowerCase()}${m[2] ? `@${m[2]}` : ""}`,
        });
      }
    }
  }
  if (hasPkgJson) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(appDir, "package.json"), "utf8")) as Record<string, Record<string, string>>;
      for (const [name, version] of Object.entries(pkg.dependencies ?? {})) {
        sbomComponents.push({
          type: "library",
          name,
          version,
          purl: `pkg:npm/${encodeURIComponent(name)}@${version.replace(/^[\^~]/, "")}`,
        });
      }
    } catch {
      // ignore malformed package.json
    }
  }
  const sbom = {
    bomFormat: "CycloneDX",
    specVersion: "1.5",
    serialNumber: `urn:uuid:${crypto.randomUUID()}`,
    version: 1,
    metadata: {
      timestamp,
      component: {
        type: "application",
        name: project.manifest.name,
        version: project.manifest.version,
      },
    },
    components: sbomComponents,
  };
  fs.writeFileSync(path.join(bundleDir, "sbom.cdx.json"), JSON.stringify(sbom, null, 2), "utf8");
  generatedFiles.push("sbom.cdx.json");

  // 4. Air-gap release manifest
  const releaseManifest = {
    project: project.manifest.name,
    version: project.manifest.version,
    target: target.id,
    environment: target.environment,
    strategy: target.strategy,
    networkMode,
    image: imageRef,
    commitSha: commitSha ?? undefined,
    evalRunIds,
    approval: approval ?? undefined,
    forced,
    ...(forceReason ? { forceReason } : {}),
    workingTreeDirty: dirtyFiles.length > 0,
    ...(dirtyFiles.length > 0 ? { dirtyFiles } : {}),
    evalsSimulated: gates.some((g) => g.simulated),
    sbomComponents: sbomComponents.length,
    gates,
    generatedAt: timestamp,
  };
  fs.writeFileSync(
    path.join(bundleDir, "release-manifest.json"),
    JSON.stringify(releaseManifest, null, 2),
    "utf8"
  );
  generatedFiles.push("release-manifest.json");

  // 5. SHA-256 checksums for every file in the bundle
  const allBundleFiles: string[] = [];
  const walkBundle = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) walkBundle(abs);
      else if (entry.isFile()) {
        allBundleFiles.push(path.relative(bundleDir, abs).replace(/\\/g, "/"));
      }
    }
  };
  walkBundle(bundleDir);

  const checksumLines = allBundleFiles.map((rel) => {
    const hash = crypto.createHash("sha256").update(fs.readFileSync(path.join(bundleDir, rel))).digest("hex");
    return `${hash}  ${rel}`;
  });
  const checksumText = `${checksumLines.join("\n")}\n`;
  fs.writeFileSync(path.join(bundleDir, "checksums.sha256"), checksumText, "utf8");
  generatedFiles.push("checksums.sha256");

  // 6. Optional Ed25519 signature over checksums.sha256 (or unsigned SHA-256 integrity seal)
  const checksumDigest = crypto.createHash("sha256").update(checksumText).digest("hex");
  if (options.signingKeyPem) {
    const sig = crypto.sign(null, Buffer.from(checksumText, "utf8"), options.signingKeyPem).toString("base64");
    const pubPem = crypto.createPublicKey(options.signingKeyPem).export({ type: "spki", format: "pem" }).toString();
    fs.writeFileSync(
      path.join(bundleDir, "signature.json"),
      JSON.stringify(
        { algorithm: "ed25519", signed: true, checksumsSha256: checksumDigest, signature: sig, publicKeyPem: pubPem, signedAt: timestamp },
        null,
        2
      ),
      "utf8"
    );
  } else {
    fs.writeFileSync(
      path.join(bundleDir, "signature.json"),
      JSON.stringify(
        { algorithm: "sha256-digest", signed: false, checksumsSha256: checksumDigest, createdAt: timestamp },
        null,
        2
      ),
      "utf8"
    );
  }
  generatedFiles.push("signature.json");

  return {
    targetId: target.id,
    bundleDir,
    status: "packaged",
    commitSha: commitSha ?? undefined,
    evalRunIds,
    approval,
    ...(forceReason ? { forceReason } : {}),
    gates,
    files: generatedFiles,
    timestamp,
  };
}

export interface BundleVerificationResult {
  valid: boolean;
  bundleDir: string;
  checkedFiles: number;
  missingFiles: string[];
  mismatchedFiles: string[];
  signatureValid: boolean | null;
  signed: boolean;
  errors: string[];
}

/**
 * Verifies an air-gap deployment bundle's SHA-256 checksums, SBOM/manifest presence,
 * and optional Ed25519 signature.
 */
export function verifyDeployBundle(
  bundleDir: string,
  options: { publicKeyPem?: string } = {}
): BundleVerificationResult {
  const resolved = path.resolve(bundleDir);
  const errors: string[] = [];
  const missingFiles: string[] = [];
  const mismatchedFiles: string[] = [];
  let checkedFiles = 0;
  let signed = false;
  let signatureValid: boolean | null = null;

  for (const required of ["release-manifest.json", "sbom.cdx.json", "checksums.sha256", "signature.json"]) {
    if (!fs.existsSync(path.join(resolved, required))) {
      missingFiles.push(required);
      errors.push(`Missing required bundle file: ${required}`);
    }
  }

  const checksumPath = path.join(resolved, "checksums.sha256");
  if (fs.existsSync(checksumPath)) {
    const checksumText = fs.readFileSync(checksumPath, "utf8");
    const lines = checksumText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    for (const line of lines) {
      const m = line.match(/^([0-9a-f]{64})\s{2}(.+)$/i);
      if (!m) {
        errors.push(`Malformed checksum line: ${line}`);
        continue;
      }
      const [, expectedHash, relPath] = m;
      const abs = path.join(resolved, relPath);
      if (!fs.existsSync(abs)) {
        missingFiles.push(relPath);
        errors.push(`File listed in checksums.sha256 is missing: ${relPath}`);
        continue;
      }
      checkedFiles++;
      const actualHash = crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex");
      if (actualHash !== expectedHash.toLowerCase()) {
        mismatchedFiles.push(relPath);
        errors.push(`Checksum mismatch for ${relPath}`);
      }
    }

    const sigPath = path.join(resolved, "signature.json");
    if (fs.existsSync(sigPath)) {
      const sigDoc = JSON.parse(fs.readFileSync(sigPath, "utf8")) as {
        algorithm?: string;
        signed?: boolean;
        checksumsSha256?: string;
        signature?: string;
        publicKeyPem?: string;
      };
      signed = Boolean(sigDoc.signed);
      const actualDigest = crypto.createHash("sha256").update(checksumText).digest("hex");
      if (sigDoc.checksumsSha256 !== actualDigest) {
        signatureValid = false;
        errors.push("checksums.sha256 digest does not match signature.json");
      } else if (signed && sigDoc.signature) {
        const pub = options.publicKeyPem ?? sigDoc.publicKeyPem;
        if (!pub) {
          signatureValid = false;
          errors.push("Signed bundle requires a publicKeyPem to verify");
        } else {
          const ok = crypto.verify(
            null,
            Buffer.from(checksumText, "utf8"),
            pub,
            Buffer.from(sigDoc.signature, "base64")
          );
          signatureValid = ok;
          if (!ok) errors.push("Ed25519 signature verification failed");
        }
      } else {
        signatureValid = true;
      }
    }
  }

  return {
    valid: errors.length === 0,
    bundleDir: resolved,
    checkedFiles,
    missingFiles,
    mismatchedFiles,
    signatureValid,
    signed,
    errors,
  };
}
