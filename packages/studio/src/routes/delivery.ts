import {
  loadAideProject,
  generatePublishedAppHtml,
  recordPublishedAppFeedback,
  exportPublishedAppBundle,
  getDeliveryPipelineStatus,
  deliverToTest,
  promoteTestToProduction,
  rollbackDeliveryEnvironment,
  generateCiPipeline,
  generateA2aAgentCard,
  generateAgentOpenApiSpec,
  generateEmbeddableChatWidget,
  SUPPORTED_ACCOUNT_PROVIDERS,
  listConnectedAccounts,
  connectAccount,
  revokeConnectedAccount,
  searchHubCatalog,
  installHubItem,
  scaffoldPlugin,
  discoverPlugins,
  pluginPackStatus,
  installPluginFromSource,
  uninstallPlugin,
  probeCloudTools,
  saveCloudTunnel,
  removeCloudTunnel,
  startTunnelProcess,
  stopTunnelProcess,
  listTunnelStatuses,
  EDGE_TARGET_PRESETS,
  buildEdgeDeploymentPackage,
  generateToolsFromOpenApiSpec,
  generateDockerCompose,
  generateKubernetesManifests,
  generateAideCiWorkflow,
  registerFederatedRepo,
  listFederatedRepos,
  searchFederatedWorkspaces,
  probeBrowserAgentRuntime,
  generateCloudflareWorkerTarget,
  probeCloudflared,
  buildCloudflareTunnelSpec,
  loadEnvironmentsConfig,
  saveEnvironmentTarget,
  setActiveEnvironment,
  probeEnvironmentTarget,
  type EdgeTargetPresetId,
  type CloudTunnelSpec,
  type PluginTemplateKind,
  type HubItemCategory,
  packDeployBundle,
  runAgentGraph,
} from "@aide-ide/core";
import { readBody, sendJson } from "../http.js";
import { NOT_HANDLED, type RouteContext } from "./context.js";

export async function deliveryRoutes(ctx: RouteContext): Promise<unknown> {
  const { req, res, urlObj, pathname, projectDir, port } = ctx;

  if (pathname === "/api/delivery/status" && req.method === "GET") {
    return sendJson(res, 200, getDeliveryPipelineStatus(projectDir));
  }

  if (pathname === "/api/delivery/test" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { targetId?: string; actor?: string; skipEvals?: boolean };
    const result = await deliverToTest(loadAideProject(projectDir), body);
    return sendJson(res, result.ok ? 200 : 422, result);
  }

  if (pathname === "/api/delivery/promote" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { approver?: string };
    const result = promoteTestToProduction(projectDir, body.approver ?? "");
    return sendJson(res, result.ok ? 200 : 400, result);
  }

  if (pathname === "/api/delivery/rollback" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { env?: "test" | "production"; actor?: string };
    if (body.env !== "test" && body.env !== "production") {
      return sendJson(res, 400, { error: 'env must be "test" or "production"' });
    }
    const result = rollbackDeliveryEnvironment(projectDir, body.env, body.actor);
    return sendJson(res, result.ok ? 200 : 400, result);
  }

  if (pathname === "/api/delivery/ci" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { provider?: "github" | "gitlab"; write?: boolean };
    const provider = body.provider === "gitlab" ? "gitlab" : "github";
    return sendJson(res, 200, generateCiPipeline(loadAideProject(projectDir), provider, body.write === true));
  }

  if (pathname === "/app" && req.method === "GET") {
    const mode = urlObj.searchParams.get("mode") === "chat" ? "chat" : "form";
    const agentId = urlObj.searchParams.get("agent") ?? undefined;
    const { html } = generatePublishedAppHtml(loadAideProject(projectDir), { agentId, mode });
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
    return;
  }

  if (pathname === "/api/publish/run" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { agentId?: string; input?: Record<string, unknown> };
    const result = await runAgentGraph(loadAideProject(projectDir), body.agentId, body.input ?? {});
    return sendJson(res, 200, result);
  }

  if (pathname === "/api/publish/feedback" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as {
      agentId?: string;
      input?: unknown;
      output?: unknown;
      rating?: "positive" | "negative";
      note?: string;
    };
    const item = recordPublishedAppFeedback(projectDir, {
      agentId: body.agentId ?? "default",
      input: body.input ?? {},
      output: body.output ?? {},
      rating: body.rating === "negative" ? "negative" : "positive",
      note: body.note,
    });
    return sendJson(res, 201, item);
  }

  if (pathname === "/api/publish/export" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { agentId?: string; mode?: "form" | "chat"; outDir?: string };
    return sendJson(res, 200, exportPublishedAppBundle(loadAideProject(projectDir), body));
  }

  if (pathname === "/api/deploy/pack" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as {
      targetId?: string;
      force?: boolean;
    };
    const project = loadAideProject(projectDir);
    const result = await packDeployBundle(project, body.targetId, {
      force: body.force,
    });
    return sendJson(res, 200, result);
  }

  // --- Agent Interoperability Protocols (A2A, AG-UI, OpenAPI) (#110) ---
  if (pathname === "/api/protocols/card" && req.method === "GET") {
    const project = loadAideProject(projectDir);
    const agentId = urlObj.searchParams.get("agent") ?? undefined;
    return sendJson(res, 200, generateA2aAgentCard(project, `http://127.0.0.1:${port}`, agentId));
  }

  if (pathname === "/api/protocols/openapi" && req.method === "GET") {
    const project = loadAideProject(projectDir);
    const agentId = urlObj.searchParams.get("agent") ?? undefined;
    return sendJson(res, 200, generateAgentOpenApiSpec(project, `http://127.0.0.1:${port}`, agentId));
  }

  if (pathname === "/api/protocols/widget" && req.method === "GET") {
    const project = loadAideProject(projectDir);
    const agentId = urlObj.searchParams.get("agent") ?? project.manifest.agents[0]?.id ?? "default";
    return sendJson(res, 200, { html: generateEmbeddableChatWidget(`http://127.0.0.1:${port}`, agentId) });
  }

  // --- Connected Accounts Hub (#138) ---
  if (pathname === "/api/accounts/providers" && req.method === "GET") {
    return sendJson(res, 200, { providers: SUPPORTED_ACCOUNT_PROVIDERS });
  }

  if (pathname === "/api/accounts" && req.method === "GET") {
    return sendJson(res, 200, { accounts: listConnectedAccounts(projectDir) });
  }

  if (pathname === "/api/accounts/connect" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as {
      id: string; provider: string; label: string; accountIdentifier: string; scopes?: string[]; token: string;
    };
    return sendJson(res, 200, connectAccount(projectDir, body));
  }

  if (pathname === "/api/accounts/revoke" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { accountId: string };
    return sendJson(res, 200, revokeConnectedAccount(projectDir, body.accountId));
  }

  // --- AIDE Hub & Marketplace (#114) ---
  if (pathname === "/api/hub/search" && req.method === "GET") {
    const query = urlObj.searchParams.get("q") ?? "";
    const category = (urlObj.searchParams.get("category") ?? undefined) as HubItemCategory | undefined;
    return sendJson(res, 200, { items: searchHubCatalog({ query, category }) });
  }

  if (pathname === "/api/hub/install" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { itemId: string; overwrite?: boolean };
    return sendJson(res, 200, installHubItem(projectDir, body.itemId, { overwrite: body.overwrite }));
  }

  // --- Plugin SDK & Extension Loader ---
  if (pathname === "/api/plugins/pack" && req.method === "GET") {
    return sendJson(res, 200, { pack: pluginPackStatus(projectDir) });
  }

  if (pathname === "/api/plugins" && req.method === "GET") {
    return sendJson(res, 200, { plugins: discoverPlugins(projectDir) });
  }

  if (pathname === "/api/plugins/init" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as {
      id: string; name?: string; description?: string; template?: PluginTemplateKind;
    };
    if (!body.id) return sendJson(res, 400, { error: "id is required" });
    return sendJson(res, 201, scaffoldPlugin(projectDir, body));
  }

  if (pathname === "/api/plugins/install" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { source?: string };
    if (!body.source) return sendJson(res, 400, { error: "source (local path or git URL) is required" });
    return sendJson(res, 201, installPluginFromSource(projectDir, body.source));
  }

  if (pathname === "/api/plugins/uninstall" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { id?: string };
    if (!body.id) return sendJson(res, 400, { error: "id is required" });
    return sendJson(res, 200, { removed: uninstallPlugin(projectDir, body.id) });
  }

  // --- Cloud & Database Tunnels (SSH, AWS SSM, GCP IAP, K8s, Cloudflare) ---
  if (pathname === "/api/tunnels/tools" && req.method === "GET") {
    return sendJson(res, 200, { tools: probeCloudTools() });
  }

  if (pathname === "/api/tunnels" && req.method === "GET") {
    return sendJson(res, 200, { tunnels: await listTunnelStatuses(projectDir) });
  }

  if (pathname === "/api/tunnels/add" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as CloudTunnelSpec;
    return sendJson(res, 201, { tunnels: saveCloudTunnel(projectDir, body) });
  }

  if (pathname === "/api/tunnels/start" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { tunnelId: string };
    return sendJson(res, 200, startTunnelProcess(projectDir, body.tunnelId));
  }

  if (pathname === "/api/tunnels/stop" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { tunnelId: string };
    return sendJson(res, 200, { stopped: stopTunnelProcess(body.tunnelId) });
  }

  if (pathname === "/api/tunnels/remove" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as { tunnelId: string };
    return sendJson(res, 200, { removed: removeCloudTunnel(projectDir, body.tunnelId) });
  }

  // --- Edge Deployment, Support Diagnostics & Headless Jobs (#115, #116, #117) ---
  if (pathname === "/api/edge/presets" && req.method === "GET") {
    return sendJson(res, 200, { presets: EDGE_TARGET_PRESETS });
  }

  if (pathname === "/api/edge/pack" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const targetId = String(body.targetId ?? "") as EdgeTargetPresetId;
    const project = loadAideProject(projectDir);
    return sendJson(
      res,
      200,
      buildEdgeDeploymentPackage(project, targetId, {
        modelOverride: typeof body.model === "string" ? body.model : undefined,
      })
    );
  }

  if (pathname === "/api/protocols/openapi-tools" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, generateToolsFromOpenApiSpec(String(body.spec ?? "{}")));
  }

  if (pathname === "/api/infra/compose" && req.method === "GET") {
    const project = loadAideProject(projectDir);
    return sendJson(res, 200, { yaml: generateDockerCompose(project, { includeOllama: true }) });
  }

  if (pathname === "/api/infra/k8s" && req.method === "GET") {
    const project = loadAideProject(projectDir);
    return sendJson(res, 200, { yaml: generateKubernetesManifests(project) });
  }

  if (pathname === "/api/infra/ci" && req.method === "GET") {
    const project = loadAideProject(projectDir);
    return sendJson(res, 200, { yaml: generateAideCiWorkflow(project.manifest.name) });
  }

  // --- v0.9.0 Wave 4: Multi-Repo Federation & Regression Watchdog ---
  if (pathname === "/api/federation" && req.method === "GET") {
    return sendJson(res, 200, { repos: listFederatedRepos(projectDir) });
  }

  if (pathname === "/api/federation" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(
      res,
      200,
      registerFederatedRepo(projectDir, String(body.path ?? ""), typeof body.name === "string" ? body.name : undefined)
    );
  }

  if (pathname === "/api/federation/search" && req.method === "GET") {
    const q = urlObj.searchParams.get("q") ?? "";
    return sendJson(res, 200, { hits: searchFederatedWorkspaces(projectDir, q) });
  }

  if (pathname === "/api/browser/probe" && req.method === "GET") {
    return sendJson(res, 200, probeBrowserAgentRuntime());
  }

  if (pathname === "/api/deploy/cloudflare" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    return sendJson(res, 200, generateCloudflareWorkerTarget(projectDir, { workerName: typeof body.workerName === "string" ? body.workerName : undefined }));
  }

  if (pathname === "/api/remote/tunnel" && req.method === "GET") {
    return sendJson(res, 200, { probe: probeCloudflared(), spec: buildCloudflareTunnelSpec(port) });
  }

  // --- Environments (#58), MLOps/LLMOps/AIOps Scorecard (#57), ML Experiments (#47), Harness Sessions (#37), LSP Probe (#46) & Custom Templates (#50) ---
  if (pathname === "/api/environments" && req.method === "GET") {
    return sendJson(res, 200, loadEnvironmentsConfig(projectDir));
  }

  if (pathname === "/api/environments" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    try {
      if (typeof body.activeEnv === "string" && !body.baseUrl) {
        return sendJson(res, 200, setActiveEnvironment(projectDir, body.activeEnv));
      }
      return sendJson(res, 200, saveEnvironmentTarget(projectDir, body as never));
    } catch (err) {
      return sendJson(res, 400, { error: (err as Error).message });
    }
  }

  if (pathname === "/api/environments/probe" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    try {
      return sendJson(res, 200, await probeEnvironmentTarget(projectDir, typeof body.envId === "string" ? body.envId : undefined));
    } catch (err) {
      return sendJson(res, 400, { error: (err as Error).message });
    }
  }

  return NOT_HANDLED;
}
