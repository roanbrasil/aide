import fs from "node:fs";
import path from "node:path";
import {
  loadAideProject,
  createDefaultPluginRegistry,
  addPluginToManifest,
  exportPublishedAppBundle,
  getDeliveryPipelineStatus,
  deliverToTest,
  promoteTestToProduction,
  rollbackDeliveryEnvironment,
  generateCiPipeline,
  generateLocalServiceSpec,
  buildDataLineageGraph,
  findModelsUsingColumn,
  generateA2aAgentCard,
  generateAgentOpenApiSpec,
  generateEmbeddableChatWidget,
  startAgentProtocolServer,
  listSavedHttpRequests,
  executeHttpRequest,
  generateToolFromHttpRequest,
  inspectSqlDdlSchemas,
  SUPPORTED_ACCOUNT_PROVIDERS,
  listConnectedAccounts,
  revokeConnectedAccount,
  checkConnectedAccountHealth,
  listMediaPipelines,
  runMediaPipeline,
  searchHubCatalog,
  installHubItem,
  DEFAULT_A2UI_CATALOG,
  parseA2uiJsonl,
  validateA2uiMessages,
  buildAgentResultA2uiStream,
  serializeA2uiJsonl,
  listStoryboards,
  createStoryboard,
  addSceneToStoryboard,
  probeMediaToolchain,
  installMediaToolPlugin,
  exportStoryboardRenderPlan,
  scaffoldPlugin,
  discoverPlugins,
  discoverAndLoadPlugins,
  pluginPackStatus,
  installPluginFromDir,
  probeCloudTools,
  listCloudTunnels,
  saveCloudTunnel,
  removeCloudTunnel,
  buildTunnelCommand,
  startTunnelProcess,
  stopTunnelProcess,
  listTunnelStatuses,
  EDGE_TARGET_PRESETS,
  buildEdgeDeploymentPackage,
  startHeadlessServer,
  listHeadlessJobs,
  listDvrSessions,
  scrubDvrSession,
  exportDvrMarkdown,
  validateA2UISurface,
  extractA2UIFromText,
  saveA2UISurface,
  listA2UISurfaces,
  exportAirgapBundle,
  importAirgapBundle,
  registerFederatedRepo,
  listFederatedRepos,
  searchFederatedWorkspaces,
  generateCloudflareWorkerTarget,
  startAylluDiscussion,
  listAylluDiscussions,
  rememberAylluFact,
  recallAylluFacts,
  getChaskiStats,
  chaskiSemanticQuery,
  buildAnpAgentCard,
  getAylluOpsSnapshot,
  claimTicketLease,
  handoffTicketLease,
  recordCandidateReview,
  type EdgeTargetPresetId,
  type CloudTunnelSpec,
  type PluginTemplateKind,
  type HubItemCategory,
  packDeployBundle,
  verifyDeployBundle,
  recordDeployApproval,
  runAgentGraph,
} from "@aide-ide/core";
import { NOT_HANDLED, type CommandContext } from "../context.js";

export async function runDeliveryCommand(ctx: CommandContext): Promise<unknown> {
  const { cmd, sub, arg3, positionals, flags, projectDir, asJson } = ctx;

  if (cmd === "deploy" && sub === "approve") {
    const project = loadAideProject(projectDir);
    const targetId = typeof flags.target === "string" ? flags.target : arg3;
    const approver = typeof flags.by === "string" ? flags.by : typeof flags.approver === "string" ? flags.approver : "";
    const note = typeof flags.note === "string" ? flags.note : undefined;
    if (!targetId || !approver) {
      throw new Error("Usage: aide deploy approve --target <id> --by <approver> [--note <text>]");
    }
    const approval = recordDeployApproval(project, targetId, approver, note);
    if (asJson) {
      console.log(JSON.stringify(approval, null, 2));
    } else {
      console.log(`Approved deploy target "${approval.targetId}" at commit ${approval.commitSha.slice(0, 12)} by ${approval.approver} (${approval.timestamp})`);
    }
    return;
  }

  if (cmd === "deploy" && sub === "pack") {
    const project = loadAideProject(projectDir);
    const targetId = typeof flags.target === "string" ? flags.target : undefined;
    const forceReason = typeof flags["force-reason"] === "string" ? flags["force-reason"] : undefined;
    const res = await packDeployBundle(project, targetId, { force: Boolean(flags.force), forceReason });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Deploy Target: ${res.targetId} — ${res.status.toUpperCase()}`);
      for (const g of res.gates) {
        console.log(`  [${g.passed ? (g.simulated ? "SIMULATED" : "PASS") : "BLOCKED"}] ${g.name}: ${g.detail}`);
      }
      if (res.files.length > 0) {
        console.log(`Bundle generated at ${res.bundleDir}: ${res.files.join(", ")}`);
      }
    }
    if (res.status !== "packaged") process.exitCode = 1;
    return;
  }

  if (cmd === "deploy" && sub === "verify") {
    const targetId = typeof flags.target === "string" ? flags.target : undefined;
    let bundlePath =
      typeof flags.bundle === "string"
        ? flags.bundle
        : arg3
        ? arg3
        : targetId
        ? path.join(projectDir, "deploy", "bundles", targetId)
        : path.join(projectDir, "deploy", "bundles");
    if (
      !flags.bundle &&
      !arg3 &&
      targetId &&
      fs.existsSync(bundlePath) &&
      !fs.existsSync(path.join(bundlePath, "release-manifest.json"))
    ) {
      const releases = fs
        .readdirSync(bundlePath, { withFileTypes: true })
        .filter((e) => e.isDirectory() && fs.existsSync(path.join(bundlePath, e.name, "release-manifest.json")))
        .map((e) => ({
          dir: path.join(bundlePath, e.name),
          mtimeMs: fs.statSync(path.join(bundlePath, e.name)).mtimeMs,
        }))
        .sort((a, b) => b.mtimeMs - a.mtimeMs || b.dir.localeCompare(a.dir));
      if (releases.length > 0) {
        bundlePath = releases[0].dir;
      }
    }
    const pubKeyPath = typeof flags["public-key"] === "string" ? flags["public-key"] : undefined;
    const publicKeyPem = pubKeyPath ? fs.readFileSync(pubKeyPath, "utf8") : undefined;
    const res = verifyDeployBundle(bundlePath, { publicKeyPem });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(
        `Bundle Verify (${res.bundleDir}): ${res.valid ? "VALID" : "INVALID"} (${res.checkedFiles} file(s), signed=${res.signed})`
      );
      for (const e of res.errors) console.log(`  ! ${e}`);
    }
    if (!res.valid) process.exitCode = 1;
    return;
  }

  if (cmd === "lineage") {
    const project = loadAideProject(projectDir);
    const graph = buildDataLineageGraph(project);
    if (typeof flags.column === "string") {
      const models = findModelsUsingColumn(graph, flags.column);
      if (asJson) console.log(JSON.stringify({ column: flags.column, models }, null, 2));
      else console.log(`Models using column "${flags.column}": ${models.join(", ") || "(none)"}`);
      return;
    }
    if (asJson) console.log(JSON.stringify(graph, null, 2));
    else {
      console.log(`Data Lineage: ${graph.nodes.length} node(s), ${graph.edges.length} edge(s)`);
      for (const n of graph.nodes) {
        console.log(`  [${n.kind}] ${n.label}${n.piiTags.length ? ` pii=[${n.piiTags.join(",")}]` : ""}${n.versionHash ? ` sha=${n.versionHash.slice(0, 10)}` : ""}`);
      }
    }
    return;
  }

  if (cmd === "deliver") {
    if (sub === "status" || !sub) {
      const st = getDeliveryPipelineStatus(projectDir);
      if (asJson) console.log(JSON.stringify(st, null, 2));
      else {
        for (const env of ["local", "test", "production"] as const) {
          const e = st.environments[env];
          console.log(`  [${env.padEnd(10)}] ${e.status}  artifact=${e.current?.artifactId ?? "none"}${e.approver ? ` (approver=${e.approver})` : ""}`);
        }
      }
      return;
    }
    if (sub === "test") {
      const res = await deliverToTest(loadAideProject(projectDir), {
        targetId: typeof flags.target === "string" ? flags.target : undefined,
        actor: typeof flags.actor === "string" ? flags.actor : "cli",
        skipEvals: Boolean(flags["skip-evals"]),
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.ok ? `Delivered ${res.artifact?.artifactId} to test` : `Blocked: ${res.reason}`);
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (sub === "promote") {
      const approver = typeof flags.approver === "string" ? flags.approver : "";
      const res = promoteTestToProduction(projectDir, approver);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.ok ? `Promoted ${res.artifact?.artifactId} to production (approved by ${approver})` : `Blocked: ${res.reason}`);
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (sub === "rollback" && (arg3 === "test" || arg3 === "production")) {
      const res = rollbackDeliveryEnvironment(projectDir, arg3, typeof flags.actor === "string" ? flags.actor : "cli");
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.ok ? `Rolled back ${arg3} to ${res.restoredArtifact?.artifactId}` : `Failed: ${res.reason}`);
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (sub === "ci" && (arg3 === "github" || arg3 === "gitlab")) {
      const res = generateCiPipeline(loadAideProject(projectDir), arg3, Boolean(flags.write));
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(flags.write ? `Wrote ${res.path}` : res.content);
      return;
    }
    if (sub === "service") {
      const platform = flags.platform === "launchd" ? "launchd" : flags.platform === "systemd" ? "systemd" : undefined;
      const res = generateLocalServiceSpec(loadAideProject(projectDir), { platform });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`# ${res.unitName}\n${res.content}`);
      return;
    }
    throw new Error("Usage: aide deliver status | test | promote --approver <name> | rollback <test|production> | ci <github|gitlab> [--write] | service");
  }

  if (cmd === "publish") {
    const project = loadAideProject(projectDir);
    const res = exportPublishedAppBundle(project, {
      agentId: typeof flags.agent === "string" ? flags.agent : undefined,
      mode: flags.mode === "chat" ? "chat" : "form",
      outDir: typeof flags.out === "string" ? flags.out : undefined,
    });
    if (asJson) console.log(JSON.stringify(res, null, 2));
    else console.log(`Published app bundle for "${res.agentId}" -> ${res.outDir} (${res.files.join(", ")})`);
    return;
  }

  if (cmd === "expose") {
    const sub = positionals[1] ?? "card";
    const project = loadAideProject(projectDir);
    const agentId = typeof flags.agent === "string" ? flags.agent : project.manifest.agents[0]?.id ?? "default";
    const baseUrl = typeof flags.url === "string" ? flags.url : "http://127.0.0.1:4320";
    if (sub === "card") {
      console.log(JSON.stringify(generateA2aAgentCard(project, baseUrl, agentId), null, 2));
      return;
    }
    if (sub === "openapi") {
      console.log(JSON.stringify(generateAgentOpenApiSpec(project, baseUrl, agentId), null, 2));
      return;
    }
    if (sub === "widget") {
      console.log(generateEmbeddableChatWidget(baseUrl, agentId));
      return;
    }
    if (sub === "serve") {
      const port = typeof flags.port === "string" ? Number(flags.port) : 4320;
      const srv = await startAgentProtocolServer(project, {
        agentId,
        port,
        apiKey: typeof flags["api-key"] === "string" ? flags["api-key"] : undefined,
        rateLimitPerMinute: typeof flags["rate-limit"] === "string" ? Number(flags["rate-limit"]) : 120,
      });
      console.log(`AIDE Agent Protocol Server (${srv.agentId}) running at ${srv.url}`);
      console.log(`  A2A Agent Card: ${srv.cardUrl}`);
      console.log(`  OpenAPI 3.1:    ${srv.openApiUrl}`);
      console.log(`  REST Invoke:    ${srv.url}/v1/invoke`);
      console.log(`  AG-UI Stream:   ${srv.url}/v1/ag-ui/stream`);
      console.log(`  A2A JSON-RPC:   ${srv.url}/a2a`);
      return;
    }
    throw new Error("Usage: aide expose <card|openapi|widget|serve> [--agent <id>] [--port 4320]");
  }

  if (cmd === "explorer") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const reqs = listSavedHttpRequests(projectDir);
      if (asJson) console.log(JSON.stringify(reqs, null, 2));
      else {
        console.log(`Saved API Explorer requests (${reqs.length}):`);
        for (const r of reqs) console.log(`  - ${r.id}: ${r.method} ${r.url}`);
      }
      return;
    }
    if (sub === "run") {
      const id = positionals[2];
      const project = loadAideProject(projectDir);
      const req = listSavedHttpRequests(project.rootDir).find((r) => r.id === id);
      if (!req) throw new Error(`Saved request "${id}" not found in .aide/requests/`);
      const res = await executeHttpRequest(project, req);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`${res.method} ${res.url} -> HTTP ${res.status} (${res.latencyMs}ms)`);
      return;
    }
    if (sub === "tool") {
      const id = positionals[2];
      const req = listSavedHttpRequests(projectDir).find((r) => r.id === id);
      if (!req) throw new Error(`Saved request "${id}" not found in .aide/requests/`);
      const lang = flags.lang === "typescript" ? "typescript" : "python";
      console.log(generateToolFromHttpRequest(req, lang));
      return;
    }
    if (sub === "sql") {
      const sqlFile = positionals[2];
      if (!sqlFile) throw new Error("Usage: aide explorer sql <schema.sql>");
      const schemas = inspectSqlDdlSchemas(fs.readFileSync(path.resolve(sqlFile), "utf8"));
      console.log(JSON.stringify(schemas, null, 2));
      return;
    }
    throw new Error("Usage: aide explorer <list|run|tool|sql>");
  }

  if (cmd === "accounts") {
    const sub = positionals[1] ?? "list";
    if (sub === "providers") {
      if (asJson) console.log(JSON.stringify(SUPPORTED_ACCOUNT_PROVIDERS, null, 2));
      else {
        console.log(`Supported Connected Account Providers (${SUPPORTED_ACCOUNT_PROVIDERS.length}):`);
        for (const p of SUPPORTED_ACCOUNT_PROVIDERS) {
          console.log(`  - ${p.id} (${p.name}) [${p.category}, ${p.authType}]`);
        }
      }
      return;
    }
    if (sub === "list") {
      const items = listConnectedAccounts(projectDir);
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`Connected accounts (${items.length}):`);
        for (const a of items) console.log(`  - ${a.id} (${a.provider}, ${a.accountIdentifier}) [${a.status}]`);
      }
      return;
    }
    if (sub === "revoke") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide accounts revoke <accountId>");
      const updated = revokeConnectedAccount(projectDir, id);
      if (asJson) console.log(JSON.stringify(updated, null, 2));
      else console.log(`Revoked account ${updated.id} (${updated.provider}).`);
      return;
    }
    if (sub === "health") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide accounts health <accountId>");
      const res = checkConnectedAccountHealth(projectDir, id);
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    throw new Error("Usage: aide accounts <providers|list|revoke|health>");
  }

  if (cmd === "media") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const pipes = listMediaPipelines(projectDir);
      if (asJson) console.log(JSON.stringify(pipes, null, 2));
      else {
        console.log(`AI Media Studio pipelines (${pipes.length}):`);
        for (const p of pipes) console.log(`  - ${p.id}: ${p.name} (${p.nodes.length} nodes)`);
      }
      return;
    }
    if (sub === "run") {
      const id = positionals[2];
      const spec = listMediaPipelines(projectDir).find((p) => p.id === id);
      if (!spec) throw new Error(`Media pipeline "${id}" not found in media/`);
      const res = runMediaPipeline(projectDir, spec, { prompt: typeof flags.prompt === "string" ? flags.prompt : "" });
      console.log(JSON.stringify(res, null, 2));
      return;
    }
    throw new Error("Usage: aide media <list|run>");
  }

  if (cmd === "hub") {
    const sub = positionals[1] ?? "search";
    if (sub === "search") {
      const query = positionals[2] ?? "";
      const category = typeof flags.category === "string" ? (flags.category as HubItemCategory) : undefined;
      const items = searchHubCatalog({ query, category });
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`AIDE Hub catalog (${items.length} matches):`);
        for (const i of items) console.log(`  - ${i.id} [${i.category}] v${i.version}: ${i.name}`);
      }
      return;
    }
    if (sub === "install") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide hub install <itemId>");
      const res = installHubItem(projectDir, id, { overwrite: Boolean(flags.overwrite) });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Installed ${res.item.id}: written=[${res.writtenFiles.join(", ")}] skipped=[${res.skippedFiles.join(", ")}]`);
      return;
    }
    throw new Error("Usage: aide hub <search|install>");
  }

  if (cmd === "a2ui") {
    const sub = positionals[1] ?? "catalog";
    if (sub === "catalog") {
      if (asJson) console.log(JSON.stringify(DEFAULT_A2UI_CATALOG, null, 2));
      else {
        console.log(`AIDE A2UI v1.0 Approved Component Catalog (${DEFAULT_A2UI_CATALOG.length} widgets):`);
        for (const c of DEFAULT_A2UI_CATALOG) {
          console.log(`  - ${c.name}: ${c.description} [props: ${c.allowedProps.join(", ")}]`);
        }
      }
      return;
    }
    if (sub === "validate") {
      const file = positionals[2];
      if (!file) throw new Error("Usage: aide a2ui validate <stream.jsonl>");
      const msgs = parseA2uiJsonl(fs.readFileSync(path.resolve(file), "utf8"));
      const check = validateA2uiMessages(msgs);
      console.log(JSON.stringify(check, null, 2));
      if (!check.valid) process.exitCode = 1;
      return;
    }
    if (sub === "preview") {
      const project = loadAideProject(projectDir);
      const agentId = typeof flags.agent === "string" ? flags.agent : project.manifest.agents[0]?.id;
      const result = await runAgentGraph(project, agentId, { claim_id: "A2UI-1", amount: 500 });
      const msgs = buildAgentResultA2uiStream(result);
      console.log(serializeA2uiJsonl(msgs).trim());
      return;
    }
    throw new Error("Usage: aide a2ui <catalog|validate|preview>");
  }

  if (cmd === "storyboard") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const boards = listStoryboards(projectDir);
      if (asJson) console.log(JSON.stringify(boards, null, 2));
      else {
        console.log(`AI Studio Storyboards (${boards.length}):`);
        for (const b of boards) {
          const dur = b.scenes.reduce((a, s) => a + s.durationSec, 0);
          console.log(`  - ${b.id}: "${b.title}" (${b.scenes.length} scenes, ${dur}s, video=${b.models.videoModel}, audio=${b.models.audioModel})`);
        }
      }
      return;
    }
    if (sub === "create") {
      const id = positionals[2] ?? `sb-${Date.now()}`;
      const title = typeof flags.title === "string" ? flags.title : id;
      const sb = createStoryboard(projectDir, {
        id,
        title,
        logline: typeof flags.logline === "string" ? flags.logline : undefined,
        videoModel: typeof flags.video === "string" ? flags.video : "wan-2.2",
        imageModel: typeof flags.image === "string" ? flags.image : "flux-local",
        audioModel: typeof flags.audio === "string" ? flags.audio : "voxcpm2",
      });
      if (asJson) console.log(JSON.stringify(sb, null, 2));
      else console.log(`Created storyboard "${sb.title}" (${sb.id}) with ${sb.scenes.length} scene(s).`);
      return;
    }
    if (sub === "add-scene") {
      const sbId = positionals[2];
      const title = typeof flags.title === "string" ? flags.title : "New Scene";
      const visualPrompt = typeof flags.prompt === "string" ? flags.prompt : "";
      if (!sbId || !visualPrompt) throw new Error('Usage: aide storyboard add-scene <id> --title "..." --prompt "..."');
      const updated = addSceneToStoryboard(projectDir, sbId, {
        title,
        visualPrompt,
        narrationText: typeof flags.narration === "string" ? flags.narration : "",
        durationSec: typeof flags.duration === "string" ? Number(flags.duration) : 5,
      });
      console.log(asJson ? JSON.stringify(updated, null, 2) : `Added scene "${title}" to ${sbId} (${updated.scenes.length} scenes total).`);
      return;
    }
    if (sub === "export") {
      const sbId = positionals[2];
      if (!sbId) throw new Error("Usage: aide storyboard export <storyboardId>");
      const plan = exportStoryboardRenderPlan(projectDir, sbId);
      console.log(asJson ? JSON.stringify(plan, null, 2) : `Exported render plan (${plan.totalDurationSec}s):\n  ComfyUI: ${plan.comfyWorkflowPath}\n  FFmpeg:  ${plan.ffmpegScriptPath}\n  Shotlist:${plan.shotlistPath}`);
      return;
    }
    if (sub === "plugins") {
      const statuses = await probeMediaToolchain(projectDir);
      if (asJson) console.log(JSON.stringify(statuses, null, 2));
      else {
        console.log(`AI Studio Media Plugins (${statuses.length}):`);
        for (const s of statuses) {
          const state = s.endpointOnline ? "ONLINE" : s.detectedOnSystem ? "DETECTED" : s.installedInProject ? "INSTALLED" : "available";
          console.log(`  - ${s.plugin.id} (${s.plugin.name}) [${state}] — ${s.plugin.description}`);
        }
      }
      return;
    }
    if (sub === "install-plugin") {
      const pluginId = positionals[2];
      if (!pluginId) throw new Error("Usage: aide storyboard install-plugin <comfyui|wan-2.2|voxcpm2|flux-local|ltx-video|whisper-local|ffmpeg>");
      const res = installMediaToolPlugin(projectDir, pluginId, {
        endpoint: typeof flags.endpoint === "string" ? flags.endpoint : undefined,
      });
      console.log(asJson ? JSON.stringify(res, null, 2) : `Installed plugin ${res.plugin.name}. Setup script: ${res.setupScriptPath}`);
      return;
    }
    throw new Error("Usage: aide storyboard <list|create|add-scene|export|plugins|install-plugin>");
  }

  if (cmd === "plugin") {
    const sub = positionals[1] ?? "list";
    if (sub === "add") {
      const spec = positionals[2];
      if (!spec) throw new Error("Usage: aide plugin add <local-path-or-package>");
      const plugins = addPluginToManifest(projectDir, spec);
      if (asJson) console.log(JSON.stringify({ plugins }, null, 2));
      else console.log(`Added plugin "${spec}" to aide.yaml (${plugins.length} declared).`);
      return;
    }
    if (sub === "init") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide plugin init <name> [--template tool|model|connector|ui]");
      const template = (typeof flags.template === "string" ? flags.template : "tool") as PluginTemplateKind;
      const res = scaffoldPlugin(projectDir, {
        id,
        name: typeof flags.name === "string" ? flags.name : id,
        description: typeof flags.desc === "string" ? flags.desc : undefined,
        template,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Scaffolded plugin "${res.manifest.id}" (${template}) in ${res.dir}`);
      return;
    }
    if (sub === "list") {
      const items = discoverPlugins(projectDir);
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`Installed AIDE Plugins (${items.length}):`);
        for (const p of items) console.log(`  - ${p.manifest.id} v${p.manifest.version} [${p.scope}]: ${p.manifest.description}`);
      }
      return;
    }
    if (sub === "load") {
      const reg = createDefaultPluginRegistry();
      const loaded = await discoverAndLoadPlugins(projectDir, reg);
      if (asJson) console.log(JSON.stringify(loaded, null, 2));
      else {
        for (const p of loaded) {
          console.log(`  [${p.activated ? "OK" : "ERR"}] ${p.manifest.id}${p.error ? ` — ${p.error}` : ""}`);
        }
      }
      return;
    }
    if (sub === "install") {
      const src = positionals[2];
      if (!src) throw new Error("Usage: aide plugin install <path-to-plugin-dir>");
      const installed = installPluginFromDir(projectDir, src);
      console.log(asJson ? JSON.stringify(installed, null, 2) : `Installed plugin ${installed.manifest.id} into ${installed.dir}`);
      return;
    }
    if (sub === "doctor") {
      const rows = pluginPackStatus(projectDir);
      if (asJson) console.log(JSON.stringify(rows, null, 2));
      else {
        console.log("AIDE plugin pack (enable with environment variables, then restart AIDE):");
        for (const r of rows) {
          const state = r.enabled ? (r.ready ? "ON " : "ON!") : "off";
          console.log(`  [${state}] ${r.name.padEnd(26)} ${r.detail}`);
          if (!r.enabled) console.log(`        enable: ${r.enableWith}`);
          else if (!r.ready) console.log(`        enabled but not ready; tools: ${r.tools.join(", ")}`);
        }
      }
      return;
    }
    throw new Error("Usage: aide plugin <init|list|load|install|doctor>");
  }

  if (cmd === "tunnel") {
    const sub = positionals[1] ?? "list";
    if (sub === "tools") {
      const tools = probeCloudTools();
      if (asJson) console.log(JSON.stringify(tools, null, 2));
      else {
        console.log(`Cloud & Tunnel CLIs (${tools.filter((t) => t.installed).length}/${tools.length} detected):`);
        for (const t of tools) console.log(`  [${t.installed ? "OK" : "--"}] ${t.binary} — ${t.name}`);
      }
      return;
    }
    if (sub === "list") {
      const statuses = await listTunnelStatuses(projectDir);
      if (asJson) console.log(JSON.stringify(statuses, null, 2));
      else {
        console.log(`Cloud Database Tunnels (${statuses.length}):`);
        for (const s of statuses) {
          console.log(
            `  - ${s.spec.id} (${s.spec.cloud}/${s.spec.tunnelType}) [${s.localPortOpen ? "OPEN" : s.running ? "STARTING" : "stopped"}] -> ${s.connectionUri}`
          );
        }
      }
      return;
    }
    if (sub === "add") {
      const id = positionals[2];
      const remoteHost = typeof flags.host === "string" ? flags.host : "";
      if (!id || !remoteHost) {
        throw new Error("Usage: aide tunnel add <id> --type ssh|aws_ssm|gcp_iap|kubectl|cloudflared --host <remoteHost> --port <remotePort> --local-port <localPort> [--cloud aws|gcp|azure|kubernetes|cloudflare] [--db postgres|mysql|mongodb|redis] [--bastion <host>] [--instance <id>]");
      }
      const spec: CloudTunnelSpec = {
        id,
        name: typeof flags.name === "string" ? flags.name : id,
        cloud: (typeof flags.cloud === "string" ? flags.cloud : "aws") as CloudTunnelSpec["cloud"],
        tunnelType: (typeof flags.type === "string" ? flags.type : "ssh") as CloudTunnelSpec["tunnelType"],
        databaseType: (typeof flags.db === "string" ? flags.db : "postgres") as CloudTunnelSpec["databaseType"],
        localPort: typeof flags["local-port"] === "string" ? Number(flags["local-port"]) : 15432,
        remoteHost,
        remotePort: typeof flags.port === "string" ? Number(flags.port) : 5432,
        bastionHost: typeof flags.bastion === "string" ? flags.bastion : undefined,
        bastionUser: typeof flags.user === "string" ? flags.user : undefined,
        targetInstance: typeof flags.instance === "string" ? flags.instance : undefined,
        region: typeof flags.region === "string" ? flags.region : undefined,
        gcpProject: typeof flags["gcp-project"] === "string" ? flags["gcp-project"] : undefined,
        gcpZone: typeof flags["gcp-zone"] === "string" ? flags["gcp-zone"] : undefined,
        namespace: typeof flags.namespace === "string" ? flags.namespace : undefined,
        k8sTarget: typeof flags["k8s-target"] === "string" ? flags["k8s-target"] : undefined,
        databaseName: typeof flags["db-name"] === "string" ? flags["db-name"] : undefined,
      };
      saveCloudTunnel(projectDir, spec);
      const cmdInfo = buildTunnelCommand(spec);
      console.log(asJson ? JSON.stringify({ spec, command: cmdInfo }, null, 2) : `Saved tunnel "${id}" -> ${cmdInfo.preview}`);
      return;
    }
    if (sub === "cmd") {
      const id = positionals[2];
      const spec = listCloudTunnels(projectDir).find((t) => t.id === id);
      if (!spec) throw new Error(`Tunnel "${id}" not found.`);
      console.log(buildTunnelCommand(spec).preview);
      return;
    }
    if (sub === "start") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide tunnel start <tunnelId>");
      console.log(JSON.stringify(startTunnelProcess(projectDir, id), null, 2));
      return;
    }
    if (sub === "stop") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide tunnel stop <tunnelId>");
      console.log(JSON.stringify({ stopped: stopTunnelProcess(id) }, null, 2));
      return;
    }
    if (sub === "remove") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide tunnel remove <tunnelId>");
      console.log(JSON.stringify({ removed: removeCloudTunnel(projectDir, id) }, null, 2));
      return;
    }
    throw new Error("Usage: aide tunnel <tools|list|add|cmd|start|stop|remove>");
  }

  if (cmd === "edge") {
    const sub = positionals[1] ?? "presets";
    if (sub === "presets") {
      if (asJson) console.log(JSON.stringify(EDGE_TARGET_PRESETS, null, 2));
      else {
        console.log(`Edge & Embedded Target Presets (${EDGE_TARGET_PRESETS.length}):`);
        for (const p of EDGE_TARGET_PRESETS) {
          console.log(`  - ${p.id} [${p.arch} / ${p.runtime}] maxRAM=${p.maxRamMb}MB quant=${p.recommendedQuant}: ${p.name}`);
        }
      }
      return;
    }
    if (sub === "pack") {
      const targetId = positionals[2] as EdgeTargetPresetId | undefined;
      if (!targetId) throw new Error("Usage: aide edge pack <targetId> [--model <name>]");
      const project = loadAideProject(projectDir);
      const res = buildEdgeDeploymentPackage(project, targetId, {
        modelOverride: typeof flags.model === "string" ? flags.model : undefined,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else {
        console.log(`Edge package built for ${res.targetId} -> ${res.outDir}`);
        console.log(`  RAM estimate: ${res.estimatedRamMb}MB / ${res.maxRamMb}MB (${res.fitsMemoryBudget ? "FITS" : "EXCEEDS BUDGET"})`);
        console.log(`  SHA-256: ${res.bundleSha256}`);
        for (const w of res.warnings) console.log(`  Warning: ${w}`);
      }
      return;
    }
    throw new Error("Usage: aide edge <presets|pack <targetId> [--model <name>]>");
  }

  if (cmd === "serve") {
    const sub = positionals[1];
    if (sub === "jobs") {
      const jobs = listHeadlessJobs(projectDir);
      if (asJson) console.log(JSON.stringify(jobs, null, 2));
      else {
        console.log(`Headless Server Jobs (${jobs.length}):`);
        for (const j of jobs) console.log(`  - ${j.id} [${j.status}] ${j.kind}:${j.targetId} (${j.createdAt})`);
      }
      return;
    }
    const project = loadAideProject(projectDir);
    const port = typeof flags.port === "string" ? Number(flags.port) : 4330;
    const host = typeof flags.host === "string" ? flags.host : "127.0.0.1";
    const apiKey = typeof flags["api-key"] === "string" ? flags["api-key"] : undefined;
    const srv = await startHeadlessServer(project, { host, port, apiKey });
    console.log(`AIDE Production Headless Server listening at ${srv.url}`);
    console.log(`  Health:  ${srv.url}/healthz | ${srv.url}/readyz`);
    console.log(`  Metrics: ${srv.url}/metrics (Prometheus)`);
    console.log(`  Jobs:    POST ${srv.url}/v1/jobs | GET ${srv.url}/v1/jobs`);
    return;
  }

  if (cmd === "dvr") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      console.log(JSON.stringify(listDvrSessions(projectDir), null, 2));
      return;
    }
    if (sub === "scrub" && positionals[2]) {
      const at = typeof flags.at === "string" ? Number(flags.at) : undefined;
      console.log(JSON.stringify(scrubDvrSession(projectDir, positionals[2], at), null, 2));
      return;
    }
    if (sub === "export" && positionals[2]) {
      console.log(exportDvrMarkdown(projectDir, positionals[2]));
      return;
    }
    throw new Error("Usage: aide dvr <list | scrub <sessionId> [--at <frame>] | export <sessionId>>");
  }

  if (cmd === "a2ui") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      console.log(JSON.stringify(listA2UISurfaces(projectDir), null, 2));
      return;
    }
    if (sub === "validate" && positionals[2]) {
      const raw = JSON.parse(fs.readFileSync(path.resolve(positionals[2]), "utf8"));
      const res = validateA2UISurface(raw);
      console.log(JSON.stringify(res, null, 2));
      if (!res.valid) process.exitCode = 1;
      return;
    }
    if (sub === "extract" && positionals[2]) {
      const text = fs.readFileSync(path.resolve(positionals[2]), "utf8");
      const res = extractA2UIFromText(text);
      const saved = flags.save ? res.surfaces.map((s) => saveA2UISurface(projectDir, s)) : res.surfaces;
      console.log(JSON.stringify({ surfaces: saved, errors: res.errors }, null, 2));
      return;
    }
    throw new Error("Usage: aide a2ui <list | validate <surface.json> | extract <transcript.md> [--save]>");
  }

  if (cmd === "bundle") {
    const sub = positionals[1];
    if (sub === "export" && positionals[2]) {
      console.log(JSON.stringify(exportAirgapBundle(projectDir, positionals[2]), null, 2));
      return;
    }
    if (sub === "import" && positionals[2]) {
      const res = importAirgapBundle(positionals[2], projectDir);
      console.log(JSON.stringify(res, null, 2));
      if (!res.verified) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide bundle <export <out.json> | import <bundle.json>> [--project <dir>]");
  }

  if (cmd === "federate") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      console.log(JSON.stringify(listFederatedRepos(projectDir), null, 2));
      return;
    }
    if (sub === "add" && positionals[2]) {
      console.log(JSON.stringify(registerFederatedRepo(projectDir, positionals[2], typeof flags.name === "string" ? flags.name : undefined), null, 2));
      return;
    }
    if (sub === "search") {
      const q = positionals.slice(2).join(" ").trim();
      console.log(JSON.stringify(searchFederatedWorkspaces(projectDir, q), null, 2));
      return;
    }
    throw new Error('Usage: aide federate <list | add <repoDir> | search "<query>">');
  }

  if (cmd === "deploy-cf") {
    console.log(JSON.stringify(generateCloudflareWorkerTarget(projectDir), null, 2));
    return;
  }

  if (cmd === "ayllu") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      console.log(JSON.stringify(listAylluDiscussions(projectDir), null, 2));
      return;
    }
    if (sub === "discuss") {
      const topic = positionals.slice(2).join(" ").trim();
      console.log(JSON.stringify(startAylluDiscussion(projectDir, { topic }), null, 2));
      return;
    }
    if (sub === "remember" && positionals[2]) {
      console.log(JSON.stringify(rememberAylluFact(projectDir, { key: positionals[2], value: positionals.slice(3).join(" ") }), null, 2));
      return;
    }
    if (sub === "recall") {
      console.log(JSON.stringify(recallAylluFacts(projectDir, positionals.slice(2).join(" ")), null, 2));
      return;
    }
    if (sub === "ops") {
      console.log(JSON.stringify(getAylluOpsSnapshot(projectDir), null, 2));
      return;
    }
    if (sub === "claim" && positionals[2]) {
      const owner = typeof flags.owner === "string" ? flags.owner : "operator";
      const sessionId = typeof flags.session === "string" ? flags.session : `cli_${Date.now()}`;
      console.log(JSON.stringify(claimTicketLease(projectDir, { ticketId: positionals[2], owner, sessionId }), null, 2));
      return;
    }
    if (sub === "handoff" && positionals[2]) {
      console.log(
        JSON.stringify(
          handoffTicketLease(projectDir, {
            ticketId: positionals[2],
            fromOwner: String(flags.from ?? ""),
            fromSessionId: String(flags["from-session"] ?? ""),
            toOwner: String(flags.to ?? ""),
            toSessionId: String(flags["to-session"] ?? ""),
            nextAction: String(flags.next ?? "Continue ticket"),
            acknowledged: Boolean(flags.ack),
          }),
          null,
          2
        )
      );
      return;
    }
    if (sub === "review" && positionals[2]) {
      const sha = typeof flags.sha === "string" ? flags.sha : getAylluOpsSnapshot(projectDir).candidate.commitSha;
      const reviewer = typeof flags.reviewer === "string" ? flags.reviewer : "reviewer";
      const verdict = (positionals[2] === "reject" ? "reject" : "approve") as "approve" | "reject";
      console.log(JSON.stringify(recordCandidateReview(projectDir, { candidateSha: sha, reviewer, verdict, note: typeof flags.note === "string" ? flags.note : undefined }), null, 2));
      return;
    }
    throw new Error('Usage: aide ayllu <list | discuss "<topic>" | remember <key> <value> | recall <query> | ops | claim <ticket> --owner <o> --session <s> | handoff <ticket> --from <o> --from-session <s> --to <o> --to-session <s> --ack | review <approve|reject> --reviewer <r> [--sha <sha>]>');
  }

  if (cmd === "chaski") {
    const sub = positionals[1] ?? "stats";
    if (sub === "stats") {
      console.log(JSON.stringify(await getChaskiStats(projectDir), null, 2));
      return;
    }
    if (sub === "query") {
      const query = positionals.slice(2).join(" ").trim();
      console.log(JSON.stringify(chaskiSemanticQuery(projectDir, { query }), null, 2));
      return;
    }
    throw new Error('Usage: aide chaski <stats | query "<text>">');
  }

  if (cmd === "anp") {
    console.log(JSON.stringify(buildAnpAgentCard({ projectName: path.basename(projectDir) }), null, 2));
    return;
  }

  return NOT_HANDLED;
}
