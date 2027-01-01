import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  loadAideProject,
  buildFactoryStatus,
  createBpmnTemplateXml,
  validateAideProject,
  migrateApiVersion,
  runSecurityScan,
  runValidation,
  toSarif,
  searchProject,
  CodebaseIndex,
  loadProjectRules,
  importWorkflowFile,
  PROJECT_MODES,
  inferProjectModes,
  resolveEffectiveModeConfig,
  setProjectMode,
  snapshotFile,
  listLocalHistory,
  restoreFileSnapshot,
  inspectDevEnvironment,
  initDevContainer,
  discoverInteropInstructions,
  exportAgentsMd,
  generateDiagnosticsBundle,
  profileAgentExecution,
  generateGitReleaseNotes,
  runEnvironmentPreflight,
  generateProjectArchitectureDiagram,
  createWorkspaceBackup,
  verifyWorkspaceBackup,
  listEnvironmentProfiles,
  saveEnvironmentProfile,
  resolveEnvironmentProfile,
  analyzeProjectHealth,
  generateToolsFromOpenApiFile,
  generateDockerCompose,
  generateKubernetesManifests,
  generateAideCiWorkflow,
  explainCronExpression,
  findAvailablePort,
  validateJsonlDataset,
  parseCsvRecords,
  profileColumns,
  computeGitHotspots,
  computeContributorStats,
  listStaleBranches,
  lintConventionalCommit,
  recommendSemverFromGit,
  generateEnvExample,
  analyzeProjectTree,
  convertStructuredConfig,
  PROJECT_TYPE_CATALOG,
  evaluateOnboardingReadiness,
  scanClientSystemDiscovery,
  scaffoldProjectFromIdea,
  loadEnvironmentsConfig,
  probeEnvironmentTarget,
  probeLanguageServers,
  listCustomTemplates,
  type ProjectModeId,
  type ImportFormat,
  type SecuritySeverity,
  TEMPLATES,
  lintFile,
  listProjectTree,
  checkToolchain,
  SNIPPETS,
  addSnippet,
  runFile,
  type FileNode,
} from "@aide-ide/core";
import { startStudioServer } from "@aide-ide/studio";
import { initAideProject } from "./init.js";
import { NOT_HANDLED, type CommandContext } from "../context.js";

export async function runProjectCommand(ctx: CommandContext): Promise<unknown> {
  const { cmd, sub, arg3, positionals, flags, projectDir, asJson } = ctx;
  const target = sub;

  if (cmd === "init") {
    const target = sub ?? ".";
    initAideProject(
      target,
      typeof flags.name === "string" ? flags.name : undefined,
      typeof flags.template === "string" ? flags.template : undefined
    );
    console.log(`Initialized AIDE project at ${path.resolve(target)}`);
    return;
  }

  if (cmd === "lint") {
    const walk = (nodes: FileNode[]): string[] =>
      nodes.flatMap((n) => (n.type === "dir" ? walk(n.children ?? []) : [n.path]));
    let errors = 0;
    for (const file of walk(listProjectTree(projectDir))) {
      for (const i of lintFile(file, fs.readFileSync(path.join(projectDir, file), "utf8"))) {
        if (i.severity === "error") errors++;
        console.log(`${file}:${i.line}:${i.column} [${i.severity}] ${i.message}`);
      }
    }
    console.log(errors ? `${errors} error(s)` : "No errors");
    if (errors) process.exitCode = 1;
    return;
  }

  if (cmd === "doctor") {
    const tools = checkToolchain(projectDir);
    if (asJson) {
      console.log(JSON.stringify({ version: "1.0.0", projectDir, node: process.version, tools }, null, 2));
    } else {
      for (const t of tools) {
        console.log(`${t.version ? "ok     " : t.required ? "MISSING" : "-      "} ${t.language.padEnd(7)}${t.label}: ${t.version ?? t.hint}`);
      }
    }
    return;
  }

  if (cmd === "snippets") {
    for (const s of SNIPPETS) console.log(`${s.id.padEnd(20)}${s.category.padEnd(17)}${s.name}`);
    return;
  }

  if (cmd === "add" && target) {
    console.log(`Created ${addSnippet(projectDir, target)}`);
    return;
  }

  if (cmd === "run" && target) {
    const result = await runFile(projectDir, target);
    process.stdout.write(result.stdout);
    process.stderr.write(result.stderr);
    process.exitCode = result.code ?? 1;
    return;
  }

  if (cmd === "templates") {
    for (const t of TEMPLATES) console.log(`${t.id.padEnd(12)}${t.description}`);
    return;
  }

  if (cmd === "validate") {
    const res = validateAideProject(projectDir);
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(
        `Validated ${res.checkedFiles} file(s): ${res.valid ? "OK" : "FAILED"}`
      );
      for (const issue of res.issues) {
        console.log(`  [${issue.severity.toUpperCase()}] ${issue.file}: ${issue.message}`);
      }
    }
    if (!res.valid) process.exitCode = 1;
    return;
  }

  if (cmd === "discover" && sub === "list") {
    const project = loadAideProject(projectDir);
    if (asJson) {
      console.log(JSON.stringify(project.discovery, null, 2));
      return;
    }
    for (const d of project.discovery) {
      console.log(`Client: ${d.client} (${d.systems.length} systems, ref: ${d.ticketRef ?? "—"})`);
      for (const s of d.systems) {
        console.log(`  - ${s.name} [${s.kind}] access=${s.access}${s.pii ? " PII" : ""}`);
      }
    }
    return;
  }

  if (cmd === "graph" && sub === "inspect") {
    const project = loadAideProject(projectDir);
    if (asJson) {
      console.log(JSON.stringify(project.graphs, null, 2));
      return;
    }
    for (const g of project.graphs) {
      console.log(`Agent Graph: ${g.agentId} (${g.entryFile}, ${g.runtime})`);
      console.log(`  Nodes: ${g.nodes.map((n) => `${n.id}[${n.kind}]@L${n.line}`).join(" -> ")}`);
      console.log(`  Edges: ${g.edges.map((e) => `${e.from}->${e.to}`).join(", ")}`);
    }
    return;
  }

  if (cmd === "index") {
    const idx = new CodebaseIndex(projectDir);
    if (sub === "build") {
      const stats = idx.build();
      if (asJson) console.log(JSON.stringify(stats, null, 2));
      else console.log(`Index built: ${stats.totalFiles} files (${stats.updatedFiles} updated), ${stats.totalSymbols} symbols`);
      return;
    }
    if (sub === "query" && arg3) {
      const hits = idx.query(arg3);
      if (asJson) console.log(JSON.stringify(hits, null, 2));
      else {
        console.log(`Index hits for "${arg3}" (${hits.length}):`);
        for (const h of hits) console.log(`  ${h.file} (score=${h.score}, symbols=${h.symbols.length})`);
      }
      return;
    }
    throw new Error("Usage: aide index build | query <text>");
  }

  if (cmd === "rules" && sub === "list") {
    const activeFile = typeof flags.file === "string" ? flags.file : undefined;
    const rules = loadProjectRules(projectDir, { activeFile });
    if (asJson) console.log(JSON.stringify(rules, null, 2));
    else {
      console.log(`Active rules (${rules.length}):`);
      for (const r of rules) console.log(`  - ${r.id} [${r.origin}] ${r.file} (globs=${r.globs.join(",") || "*"})`);
    }
    return;
  }

  if (cmd === "search") {
    const query = sub ?? "";
    if (!query) throw new Error("Usage: aide search <query> [--regex] [--case-sensitive]");
    const res = searchProject(projectDir, query, {
      regex: Boolean(flags.regex),
      caseSensitive: Boolean(flags["case-sensitive"]),
      includeGlob: typeof flags.include === "string" ? flags.include : undefined,
      excludeGlob: typeof flags.exclude === "string" ? flags.exclude : undefined,
    });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Found ${res.totalMatches} match(es) across ${res.filesMatched} file(s) (${res.filesSearched} searched):`);
      for (const m of res.matches.slice(0, 100)) {
        console.log(`  ${m.file}:${m.line}:${m.column}  ${m.preview}`);
      }
    }
    return;
  }

  if (cmd === "verify") {
    const project = loadAideProject(projectDir);
    const res = await runValidation(project, {
      profile: flags.profile === "regulated" ? "regulated" : "standard",
      skipEvals: Boolean(flags["skip-evals"]),
    });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Validation (${res.profile}): ${res.passed ? "PASSED" : "FAILED"}`);
      for (const c of res.checks) {
        console.log(`  [${c.status.toUpperCase()}] ${c.group}/${c.id}: ${c.detail}`);
      }
      console.log(
        `${res.summary.passed} passed, ${res.summary.failed} failed, ${res.summary.skipped} skipped, ${res.summary.not_available} planned`
      );
    }
    if (!res.passed) process.exitCode = 1;
    return;
  }

  if (cmd === "scan") {
    const project = loadAideProject(projectDir);
    const failOn = (typeof flags["fail-on"] === "string" ? flags["fail-on"] : "high") as SecuritySeverity;
    const format = typeof flags.format === "string" ? flags.format : asJson ? "json" : "text";
    const res = runSecurityScan(project, { failOn });
    if (format === "sarif") {
      console.log(JSON.stringify(toSarif(res), null, 2));
    } else if (format === "json") {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(
        `Security Scan: ${res.passed ? "PASSED" : "FAILED"} (${res.scannedFiles} files, ${res.findings.length} finding(s), ${res.suppressions.length} suppressed, ${res.unanalyzedFiles.length} unanalyzed, debt: ${res.techDebtMinutes}m)`
      );
      for (const f of res.findings) {
        console.log(`  ${f.file}:${f.line}:${f.column} [${f.severity.toUpperCase()}] (${f.ruleId} · ${f.owasp}) ${f.message}`);
        console.log(`    Fix: ${f.fixSuggestion}`);
      }
      for (const u of res.unanalyzedFiles) {
        console.log(`  ${u.file} [UNANALYZED:${u.kind}] ${u.reason}`);
      }
      if (res.unanalyzedFiles.some((u) => u.kind === "missing_interpreter")) {
        console.log(`  Hint: Install Python 3 or set AIDE_PYTHON=/path/to/python3 so AST security checks can run.`);
      }
    }
    if (!res.passed) process.exitCode = 1;
    return;
  }

  if (cmd === "migrate") {
    const to = typeof flags.to === "string" ? flags.to : "aide/v1";
    const from = typeof flags.from === "string" ? flags.from : undefined;
    const dryRun = Boolean(flags["dry-run"]);
    const res = migrateApiVersion(projectDir, { to, from, dryRun });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Migrate apiVersion -> ${res.targetVersion}${dryRun ? " (dry-run)" : ""}: ${res.updatedFiles.length} updated, ${res.unchangedFiles} unchanged`);
      for (const u of res.updatedFiles) {
        console.log(`  ${u.file}: ${u.from} -> ${u.to}`);
      }
    }
    return;
  }

  if (cmd === "devenv") {
    const project = loadAideProject(projectDir);
    if (sub === "init") {
      const res = initDevContainer(project, {
        registry: typeof flags.registry === "string" ? flags.registry : undefined,
        write: true,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Generated ${res.path} (image=${res.config.image})`);
      return;
    }
    const info = inspectDevEnvironment(project);
    if (asJson) console.log(JSON.stringify(info, null, 2));
    else console.log(`DevEnv: runtime=${info.runtime} · devcontainer=${info.hasDevContainer ? info.configPath : "none"} · airGap=${info.airGapClosed} · lockfiles=${Object.keys(info.lockfileHashes).length}`);
    return;
  }

  if (cmd === "history") {
    if (sub === "list" || !sub) {
      const entries = listLocalHistory(projectDir, arg3);
      if (asJson) console.log(JSON.stringify({ entries }, null, 2));
      else if (entries.length === 0) console.log("No local history snapshots recorded.");
      else for (const e of entries.slice(0, 40)) console.log(`  ${e.id}  ${e.ts}  ${e.relPath}  (${e.reason}, ${e.bytes}B)`);
      return;
    }
    if (sub === "snapshot" && arg3) {
      const res = snapshotFile(projectDir, arg3, typeof flags.reason === "string" ? flags.reason : "manual");
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.stored ? `Snapshotted ${arg3} -> ${res.entry?.id}` : `Skipped (${res.reason})`);
      return;
    }
    if (sub === "restore" && arg3) {
      const res = restoreFileSnapshot(projectDir, arg3);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Restored ${res.restoredPath} from ${res.snapshotId} (${res.bytes}B)`);
      return;
    }
    throw new Error("Usage: aide history list [file] | snapshot <file> [--reason <text>] | restore <snapshotId>");
  }

  if (cmd === "mode") {
    if (sub === "list") {
      const list = Object.values(PROJECT_MODES);
      if (asJson) console.log(JSON.stringify({ modes: list }, null, 2));
      else for (const m of list) console.log(`  ${m.id.padEnd(11)} ${m.name} — ${m.description}`);
      return;
    }
    if (sub === "set" && arg3) {
      const ids = arg3.split(",").map((s) => s.trim()) as ProjectModeId[];
      const saved = setProjectMode(projectDir, ids);
      const effective = resolveEffectiveModeConfig(saved);
      if (asJson) console.log(JSON.stringify(effective, null, 2));
      else console.log(`Project mode set to: ${saved.join(", ")} (workspaces: ${effective.workspaces.join(", ")})`);
      return;
    }
    const project = loadAideProject(projectDir);
    const modes = inferProjectModes(project);
    const effective = resolveEffectiveModeConfig(modes, { showAll: Boolean(flags["show-all"]) });
    if (asJson) console.log(JSON.stringify(effective, null, 2));
    else console.log(`Active mode(s): ${effective.modes.join(", ")}\nWorkspaces: ${effective.workspaces.join(", ")}\nCanvas: ${effective.showAgentCanvas ? "on" : "off"} · Flows: ${effective.showFlows ? "on" : "off"}`);
    return;
  }

  if (cmd === "import") {
    const fileArg = sub;
    if (!fileArg) throw new Error("Usage: aide import <workflow.json> [--format n8n|flowise] [--write] [--json]");
    const report = importWorkflowFile(projectDir, fileArg, {
      format: typeof flags.format === "string" ? (flags.format as ImportFormat) : undefined,
      id: typeof flags.id === "string" ? flags.id : undefined,
      write: Boolean(flags.write),
    });
    if (asJson) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`Imported ${report.format} workflow "${report.sourceName}": ${report.converted.length} converted, ${report.approximated.length} approximated, ${report.unsupported.length} unsupported`);
      if (report.requiredCredentials.length > 0) {
        console.log(`  Credentials NOT imported (configure in SecretStore/env): ${report.requiredCredentials.join(", ")}`);
      }
      if (report.reviewRequired) {
        console.log("  Note: Review generated code/stubs before executing.");
      }
      for (const f of report.generatedFiles) {
        console.log(`  ${flags.write ? "Wrote" : "Preview"}: ${f.path}`);
      }
    }
    return;
  }

  if (cmd === "agents-md") {
    const sub = positionals[1] ?? "inspect";
    if (sub === "inspect") {
      const summary = discoverInteropInstructions(projectDir);
      if (asJson) console.log(JSON.stringify(summary, null, 2));
      else {
        console.log(`Interoperable Instruction & Skill Files (${summary.files.length} files, ${summary.skillsCount} skills):`);
        for (const f of summary.files) console.log(`  - [${f.kind}] ${f.relPath} (${f.content.length} chars)`);
      }
      return;
    }
    if (sub === "export") {
      const project = loadAideProject(projectDir);
      const outPath = typeof flags.out === "string" ? flags.out : undefined;
      const res = exportAgentsMd(project, outPath);
      console.log(asJson ? JSON.stringify({ filePath: res.filePath, bytes: res.content.length }, null, 2) : `Exported AGENTS.md -> ${res.filePath}`);
      return;
    }
    throw new Error("Usage: aide agents-md <inspect|export> [--out <path>]");
  }

  if (cmd === "support") {
    const sub = positionals[1] ?? "bundle";
    if (sub === "bundle") {
      const project = loadAideProject(projectDir);
      const res = generateDiagnosticsBundle(project, {
        userDescription: typeof flags.desc === "string" ? flags.desc : undefined,
        extraLogs: typeof flags.logs === "string" ? flags.logs : undefined,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else {
        console.log(`Sanitized diagnostics bundle: ${res.jsonPath}`);
        console.log(`Issue report template:        ${res.issueReportPath}`);
        console.log(`Redactions applied:           ${res.bundle.redactionsApplied} (SHA-256: ${res.bundle.sha256.slice(0, 16)}...)`);
      }
      return;
    }
    throw new Error("Usage: aide support bundle [--desc \"...\"]");
  }

  if (cmd === "profile") {
    const project = loadAideProject(projectDir);
    const report = await profileAgentExecution(project, {
      agentId: typeof flags.agent === "string" ? flags.agent : undefined,
      input: typeof flags.input === "string" ? JSON.parse(flags.input) : {},
    });
    if (asJson) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`Agent Profile (${report.agentId}): total=${report.totalDurationMs}ms bottleneck=${report.bottleneckNodeId ?? "none"}`);
      for (const n of report.nodes) console.log(`  - ${n.nodeId}: ${n.durationMs}ms (${n.sharePct}%)`);
    }
    return;
  }

  if (cmd === "changelog") {
    const res = generateGitReleaseNotes(projectDir, {
      since: typeof flags.since === "string" ? flags.since : undefined,
      maxCount: typeof flags.max === "string" ? Number(flags.max) : 30,
    });
    console.log(asJson ? JSON.stringify(res, null, 2) : res.markdown);
    return;
  }

  if (cmd === "preflight") {
    const report = await runEnvironmentPreflight();
    if (asJson) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`Environment Preflight Score: ${report.readyScorePct}%`);
      for (const c of report.checks) console.log(`  [${c.ok ? "OK" : "MISSING"}] ${c.label}: ${c.detail}`);
    }
    return;
  }

  if (cmd === "diagram") {
    const project = loadAideProject(projectDir);
    const res = generateProjectArchitectureDiagram(project, typeof flags.out === "string" ? flags.out : undefined);
    console.log(asJson ? JSON.stringify(res, null, 2) : `Generated Mermaid architecture diagram (${res.nodeCount} nodes) -> ${res.outPath}`);
    return;
  }

  if (cmd === "backup") {
    const sub = positionals[1] ?? "create";
    if (sub === "create") {
      const res = createWorkspaceBackup(projectDir);
      console.log(asJson ? JSON.stringify({ backupPath: res.backupPath, fileCount: res.snapshot.fileCount, sha256: res.snapshot.manifestSha256 }, null, 2) : `Backup created (${res.snapshot.fileCount} files, SHA-256 ${res.snapshot.manifestSha256.slice(0, 12)}) -> ${res.backupPath}`);
      return;
    }
    if (sub === "verify") {
      const file = positionals[2];
      if (!file) throw new Error("Usage: aide backup verify <backup.json>");
      const v = verifyWorkspaceBackup(file);
      console.log(JSON.stringify(v, null, 2));
      if (!v.valid) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide backup <create|verify <backup.json>>");
  }

  if (cmd === "env") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      console.log(JSON.stringify(listEnvironmentProfiles(projectDir), null, 2));
      return;
    }
    if (sub === "resolve") {
      const name = positionals[2] ?? "dev";
      console.log(JSON.stringify(resolveEnvironmentProfile(projectDir, name), null, 2));
      return;
    }
    if (sub === "set") {
      const name = positionals[2];
      if (!name) throw new Error("Usage: aide env set <dev|staging|prod> [--network closed]");
      const saved = saveEnvironmentProfile(projectDir, {
        name,
        networkMode: (typeof flags.network === "string" ? flags.network : "closed") as "airgap" | "closed" | "allowlist" | "open",
        defaultModel: typeof flags.model === "string" ? flags.model : undefined,
        variables: {},
      });
      console.log(JSON.stringify(saved, null, 2));
      return;
    }
    throw new Error("Usage: aide env <list|set|resolve>");
  }

  if (cmd === "health") {
    const project = loadAideProject(projectDir);
    const metrics = analyzeProjectHealth(project);
    if (asJson) console.log(JSON.stringify(metrics, null, 2));
    else {
      console.log(`Project Health (${metrics.projectName}): ${metrics.healthScore}/100`);
      console.log(`  Agents: ${metrics.agentCount} | Nodes: ${metrics.totalNodes} | Edges: ${metrics.totalEdges} | Evals: ${metrics.evalSuiteCount} | Policies: ${metrics.policyCount}`);
      for (const f of metrics.findings) console.log(`  - Finding: ${f}`);
    }
    return;
  }

  if (cmd === "openapi-tools") {
    const specFile = positionals[1];
    if (!specFile) throw new Error("Usage: aide openapi-tools <openapi.json|yaml>");
    const bundle = generateToolsFromOpenApiFile(specFile);
    console.log(asJson ? JSON.stringify(bundle, null, 2) : bundle.aideYamlToolsSnippet);
    return;
  }

  if (cmd === "infra") {
    const sub = positionals[1] ?? "compose";
    const project = loadAideProject(projectDir);
    if (sub === "compose") {
      console.log(generateDockerCompose(project, { includeOllama: Boolean(flags.ollama), includePgvector: Boolean(flags.pgvector) }));
      return;
    }
    if (sub === "k8s") {
      console.log(generateKubernetesManifests(project, { replicas: flags.replicas ? Number(flags.replicas) : 2 }));
      return;
    }
    if (sub === "ci") {
      console.log(generateAideCiWorkflow(project.manifest.name, Boolean(flags.regulated)));
      return;
    }
    throw new Error("Usage: aide infra <compose|k8s|ci> [--ollama] [--pgvector] [--regulated]");
  }

  if (cmd === "cron-explain") {
    const expr = positionals.slice(1).join(" ");
    if (!expr) throw new Error('Usage: aide cron-explain "0 9 * * 1-5"');
    console.log(JSON.stringify(explainCronExpression(expr, 3), null, 2));
    return;
  }

  if (cmd === "port-find") {
    const start = positionals[1] ? Number(positionals[1]) : 4310;
    const port = await findAvailablePort(start);
    console.log(asJson ? JSON.stringify({ port }) : String(port));
    return;
  }

  if (cmd === "jsonl-check") {
    const file = positionals[1];
    if (!file) throw new Error("Usage: aide jsonl-check <dataset.jsonl> [--require id,input]");
    const required = typeof flags.require === "string" ? flags.require.split(",").map((s) => s.trim()).filter(Boolean) : [];
    const rep = validateJsonlDataset(fs.readFileSync(file, "utf8"), required);
    console.log(JSON.stringify(rep, null, 2));
    if (!rep.valid) process.exitCode = 1;
    return;
  }

  if (cmd === "csv-profile") {
    const file = positionals[1];
    if (!file) throw new Error("Usage: aide csv-profile <data.csv>");
    const rows = parseCsvRecords(fs.readFileSync(file, "utf8"));
    const profiles = profileColumns(rows);
    if (asJson) console.log(JSON.stringify({ rows: rows.length, columns: profiles }, null, 2));
    else {
      console.log(`CSV profile: ${rows.length} rows, ${profiles.length} columns`);
      for (const p of profiles) {
        console.log(`  - ${p.column} [${p.inferredType}] nulls=${p.nullCount} unique=${p.uniqueCount}${p.mean !== undefined ? ` min=${p.min} max=${p.max} mean=${p.mean}` : ""}`);
      }
    }
    return;
  }

  if (cmd === "git-insights") {
    const sub = positionals[1] ?? "hotspots";
    if (sub === "hotspots") {
      console.log(JSON.stringify(computeGitHotspots(projectDir, { top: flags.top ? Number(flags.top) : 10 }), null, 2));
      return;
    }
    if (sub === "contributors") {
      console.log(JSON.stringify(computeContributorStats(projectDir), null, 2));
      return;
    }
    if (sub === "stale-branches") {
      console.log(JSON.stringify(listStaleBranches(projectDir, flags.days ? Number(flags.days) : 30), null, 2));
      return;
    }
    throw new Error("Usage: aide git-insights <hotspots|contributors|stale-branches>");
  }

  if (cmd === "commit-lint") {
    const msg = positionals.slice(1).join(" ");
    if (!msg) throw new Error('Usage: aide commit-lint "feat(core): add thing"');
    const res = lintConventionalCommit(msg);
    console.log(JSON.stringify(res, null, 2));
    if (!res.valid) process.exitCode = 1;
    return;
  }

  if (cmd === "semver-suggest") {
    const pkgPath = path.join(projectDir, "package.json");
    const current = typeof flags.current === "string"
      ? flags.current
      : fs.existsSync(pkgPath) ? String(JSON.parse(fs.readFileSync(pkgPath, "utf8")).version ?? "0.0.0") : "0.0.0";
    const rec = recommendSemverFromGit(projectDir, current, typeof flags.since === "string" ? flags.since : undefined);
    console.log(JSON.stringify({ ...rec, note: "Advisory only — AIDE never edits package.json versions automatically." }, null, 2));
    return;
  }

  if (cmd === "env-example") {
    const res = generateEnvExample(projectDir);
    console.log(asJson ? JSON.stringify(res, null, 2) : res.content);
    return;
  }

  if (cmd === "tree-stats") {
    console.log(JSON.stringify(analyzeProjectTree(projectDir), null, 2));
    return;
  }

  if (cmd === "convert") {
    const file = positionals[1];
    const to = (typeof flags.to === "string" ? flags.to : "json") as "json" | "yaml";
    if (!file) throw new Error("Usage: aide convert <file.yaml|json> --to json|yaml");
    console.log(convertStructuredConfig(fs.readFileSync(file, "utf8"), to));
    return;
  }

  if (cmd === "catalog") {
    console.log(JSON.stringify(PROJECT_TYPE_CATALOG, null, 2));
    return;
  }

  if (cmd === "onboarding") {
    console.log(JSON.stringify(evaluateOnboardingReadiness(projectDir), null, 2));
    return;
  }

  if (cmd === "discover") {
    console.log(JSON.stringify(scanClientSystemDiscovery(projectDir), null, 2));
    return;
  }

  if (cmd === "idea") {
    const idea = positionals.slice(1).join(" ").trim();
    const targetDir = typeof flags.out === "string" ? path.resolve(flags.out) : path.resolve(projectDir);
    if (!idea) throw new Error('Usage: aide idea "<project idea>" --out <targetDir>');
    console.log(JSON.stringify(scaffoldProjectFromIdea({ idea, targetDir }), null, 2));
    return;
  }

  if (cmd === "env") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      console.log(JSON.stringify(loadEnvironmentsConfig(projectDir), null, 2));
      return;
    }
    if (sub === "probe") {
      const rep = await probeEnvironmentTarget(projectDir, positionals[2]);
      console.log(JSON.stringify(rep, null, 2));
      if (!rep.reachable) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide env <list | probe [envId]> [--project <dir>]");
  }

  if (cmd === "lsp-probe") {
    console.log(JSON.stringify(probeLanguageServers(), null, 2));
    return;
  }

  if (cmd === "custom-templates") {
    console.log(JSON.stringify(listCustomTemplates(projectDir), null, 2));
    return;
  }

  if (cmd === "factory") {
    if (sub === "init") {
      const project = loadAideProject(projectDir);
      const overwrite = Boolean(flags.force);
      const created: string[] = [];
      const skipped: string[] = [];
      const boardPath = path.join(projectDir, "board.yaml");
      if (!fs.existsSync(boardPath) || overwrite) {
        const agentId = project.manifest.agents[0]?.id ?? "primary-agent";
        const boardYaml = [
          "apiVersion: aide/v1",
          "cards:",
          `  - id: T01`,
          `    title: "Isolate worktree & validate specs"`,
          `    column: done`,
          `    owner: ${agentId}`,
          `  - id: T02`,
          `    title: "Implement feature with TDD"`,
          `    column: in_progress`,
          `    owner: ${agentId}`,
          `  - id: T03`,
          `    title: "Verify 4/4 gates (verify, BPMN, security, evals)"`,
          `    column: pending`,
          `    owner: reviewer`,
          `  - id: T04`,
          `    title: "Human approval & release pack"`,
          `    column: deferred`,
          `    owner: release-manager`,
          "",
        ].join("\n");
        fs.writeFileSync(boardPath, boardYaml, "utf8");
        created.push("board.yaml");
      } else {
        skipped.push("board.yaml");
      }
      const bpmnRel = "processes/factory-delivery.bpmn";
      const bpmnPath = path.join(projectDir, bpmnRel);
      if (!fs.existsSync(bpmnPath) || overwrite) {
        const agentId = project.manifest.agents[0]?.id ?? "primary-agent";
        fs.mkdirSync(path.dirname(bpmnPath), { recursive: true });
        fs.writeFileSync(bpmnPath, createBpmnTemplateXml("factory-delivery", agentId), "utf8");
        created.push(bpmnRel);
      } else {
        skipped.push(bpmnRel);
      }
      if (asJson) {
        console.log(JSON.stringify({ ok: true, created, skipped }, null, 2));
      } else {
        console.log(`Factory init: ${created.length} created (${created.join(", ") || "none"}), ${skipped.length} skipped (${skipped.join(", ") || "none"})`);
      }
      return;
    }
    const status = buildFactoryStatus(projectDir);
    if (asJson) {
      console.log(JSON.stringify(status, null, 2));
      return;
    }
    console.log(`Factory · ${status.project} (${status.branch} @ ${status.headSha}, ${status.worktrees} worktree(s))`);
    console.log(`  Progress : ${status.progress.completed}/${status.progress.total} done · ${status.progress.pending} pending · ${status.progress.deferred} deferred`);
    console.log(`  Gates    : ${status.gateSummary.approved}/${status.gateSummary.total} approved (${status.gateSummary.readyToDeliver ? "READY" : "WAITING"})`);
    for (const g of status.gates) {
      console.log(`    - [${g.status === "passed" ? "OK" : "!!"}] ${g.label}: ${g.score} (${g.detail})`);
    }
    console.log(`  Context  : ${status.context.usedPct}% (${status.context.zone}, ${status.context.sessions} session(s), ${status.context.resumed} resumed)`);
    console.log(`  Active   : ${status.activeTask.id} — ${status.activeTask.title}`);
    return;
  }

  if (cmd === "studio") {
    const port = typeof flags.port === "string" ? Number(flags.port) : 4310;
    const { url } = await startStudioServer({ projectDir, port });
    console.log(`AIDE Studio running at ${url}`);
    console.log(`Project root: ${projectDir}`);
    if (!flags["no-open"]) {
      const opener =
        process.platform === "darwin"
          ? "open"
          : process.platform === "win32"
          ? "cmd"
          : "xdg-open";
      const args =
        process.platform === "win32" ? ["/c", "start", "", url] : [url];
      try {
        const child = spawn(opener, args, { detached: true, stdio: "ignore" });
        child.unref();
        console.log(`Opening ${url} in your default browser...`);
      } catch {
        console.log(`Open ${url} in your browser to launch AIDE Studio.`);
      }
    }
    return;
  }

  return NOT_HANDLED;
}
