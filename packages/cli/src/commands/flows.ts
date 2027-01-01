import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  loadAideProject,
  ApprovalQueue,
  createDefaultPluginRegistry,
  loadProjectPlugins,
  loadHooksOutbox,
  installGitHook,
  runBuilderTask,
  applyBuilderProposal,
  listCheckpoints,
  rollbackCheckpoint,
  loadBoard,
  addBoardTask,
  claimBoardTask,
  moveBoardTask,
  commentBoardTask,
  listClaimableTasks,
  startAutopilotRun,
  listAutopilotRuns,
  loadAutopilotRun,
  pauseAutopilotRun,
  takeOverAutopilotRun,
  handBackAutopilotRun,
  publishEvent,
  readTopicEvents,
  listEventTopics,
  dispatchEventToFlows,
  replayEventsThroughEval,
  COWORKER_TEMPLATES,
  loadCoworkerState,
  setCoworkerPaused,
  configureBoardSource,
  syncBoardFromExternal,
  loadWebhooksConfig,
  registerOutboundWebhook,
  registerInboundWebhook,
  dispatchOutboundWebhooks,
  listWebhookDeliveries,
  listSchedules,
  saveSchedule,
  removeSchedule,
  getNextCronRun,
  runScheduleNow,
  createSignedWebhookPayload,
  inspectLiveEvents,
  type BoardExternalSource,
  type BoardColumn,
  runFlow,
  resumeFlow,
  explainFlow,
  triggerHooks,
  checkConnections,
  auditEnterpriseConnectorHub,
  ENTERPRISE_CONNECTOR_CATALOG,
  flowToBpmnXml,
  agentGraphToBpmnXml,
  bpmnXmlToFlow,
  bpmnXmlToMermaid,
  bpmnXmlToRunbookMarkdown,
  simulateBpmnXml,
  bpmnCodegen,
  specToBpmnXml,
  diffBpmnXml,
  lintBpmnXml,
  BPMN_TEMPLATES,
  createBpmnTemplateXml,
  probeNotebookRuntimes,
  planCoworkerGoal,
  runCoworkerPipeline,
  type HookEventName,
} from "@aide-ide/core";
import { NOT_HANDLED, type CommandContext } from "../context.js";

export async function runFlowsCommand(ctx: CommandContext): Promise<unknown> {
  const { cmd, sub, arg3, positionals, flags, projectDir, asJson } = ctx;

  if (cmd === "approvals") {
    const queue = new ApprovalQueue(projectDir);
    if (sub === "list") {
      const items = queue.listApprovals();
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`Approvals (${items.length}):`);
        for (const a of items) console.log(`  [${a.status.toUpperCase()}] ${a.id} · ${a.agentId}/${a.nodeId} — ${a.reason}`);
      }
      return;
    }
    if ((sub === "approve" || sub === "reject") && arg3) {
      const reviewer = typeof flags.reviewer === "string" ? flags.reviewer : "cli-user";
      const comment = typeof flags.comment === "string" ? flags.comment : undefined;
      const updated = queue.decideApproval(arg3, {
        decision: sub === "approve" ? "approved" : "rejected",
        reviewer,
        comment,
      });
      console.log(`Approval ${updated.id} -> ${updated.status.toUpperCase()} by ${reviewer}`);
      return;
    }
    throw new Error("Usage: aide approvals list | approve <id> | reject <id>");
  }

  if (cmd === "flow" && sub === "explain") {
    if (!arg3 || flags.model === true) throw new Error("Usage: aide flow explain <runId> [--model <id>]");
    const explanation = await explainFlow(loadAideProject(projectDir), arg3,
      typeof flags.model === "string" ? flags.model : undefined);
    if (asJson) console.log(JSON.stringify(explanation, null, 2));
    else {
      console.log(explanation.hint);
      if (explanation.advice) console.log(explanation.advice);
      if ("warning" in explanation) console.log(explanation.warning);
    }
    return;
  }

  if (cmd === "flow" && (sub === "run" || sub === "resume")) {
    const flowId = arg3;
    if (!flowId) throw new Error("Usage: aide flow run <flowId> | resume <approvalId>");
    const project = loadAideProject(projectDir);
    const payload = flags.payload === undefined ? {} : JSON.parse(String(flags.payload));
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new Error("--payload expects a JSON object");
    }
    const res = sub === "resume"
      ? resumeFlow(project, flowId)
      : runFlow(project, flowId, payload, { simulate: flags.simulate === true, queueApprovals: true });
    if (res.approvalId) {
      process.exitCode = 2;
      if (!asJson) console.log(`Review ${res.approvalId}, then run aide flow resume ${res.approvalId}`);
    }
    if (res.status === "failed") process.exitCode = 1;
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Flow: ${res.flowName} (${res.flowId}) — ${res.status.toUpperCase()} — ${res.runId}`);
      for (const step of res.steps) {
        console.log(`  #${step.step} [${step.type}] ${step.label} (${step.durationMs}ms) -> ${step.status}${step.error ? " " + step.error : ""}`);
      }
    }
    return;
  }

  if (cmd === "flow" && sub === "approve") {
    const approvalId = arg3;
    const reviewer = typeof flags.by === "string" ? flags.by : "";
    const decision = flags.decision === "reject" ? "rejected" : "approved";
    const note = typeof flags.note === "string" ? flags.note : undefined;
    if (!approvalId || !reviewer) {
      throw new Error("Usage: aide flow approve <approvalId> --by <reviewer> [--decision approve|reject] [--note <text>]");
    }
    const queue = new ApprovalQueue(projectDir);
    const updated = queue.decideApproval(approvalId, { decision, reviewer, comment: note });
    if (asJson) console.log(JSON.stringify(updated, null, 2));
    else console.log(`Flow approval ${approvalId} -> ${decision.toUpperCase()} by ${reviewer}`);
    return;
  }

  if (cmd === "hooks" && sub === "trigger") {
    const event = arg3 as HookEventName;
    if (!event) throw new Error("Usage: aide hooks trigger <event> [--payload '<json>'] [--dry-run]");
    const project = loadAideProject(projectDir);
    const registry = createDefaultPluginRegistry();
    await loadProjectPlugins(project, registry);
    const payload =
      typeof flags.payload === "string"
        ? (JSON.parse(flags.payload) as Record<string, unknown>)
        : { source: "cli" };
    const results = await triggerHooks(project, event, payload, registry, {
      dryRun: Boolean(flags["dry-run"]),
    });
    if (asJson) {
      console.log(JSON.stringify(results, null, 2));
    } else {
      for (const r of results) {
        console.log(`[${r.status}] (${r.hookId}) ${r.message}`);
      }
      if (results.length === 0) {
        console.log(`No hooks matched event "${event}".`);
      }
    }
    return;
  }

  if (cmd === "hooks" && sub === "outbox") {
    const entries = loadHooksOutbox(projectDir);
    if (asJson) console.log(JSON.stringify(entries, null, 2));
    else {
      console.log(`Hooks offline outbox (${entries.length}):`);
      for (const e of entries) console.log(`  [${e.reason}] ${e.id} (${e.event} -> ${e.actionType})`);
    }
    return;
  }

  if (cmd === "hooks" && sub === "install-git-hook") {
    const hookName = arg3 === "pre-commit" ? "pre-commit" : "pre-push";
    const command = typeof flags.command === "string" ? flags.command : undefined;
    const hookPath = installGitHook(projectDir, hookName, command);
    if (asJson) console.log(JSON.stringify({ hookName, hookPath }, null, 2));
    else console.log(`Installed Git hook: ${hookPath}`);
    return;
  }

  if (cmd === "bpmn") {
    const project = loadAideProject(projectDir);
    if (sub === "export-flow") {
      const flowId = arg3 ?? project.flows[0]?.id;
      const flow = project.flows.find((f) => f.id === flowId);
      if (!flow) throw new Error(`Flow "${flowId ?? ""}" not found in flows/`);
      const xml = flowToBpmnXml(flow);
      const outRel = typeof flags.out === "string" ? flags.out : `processes/${flow.id}.bpmn`;
      const outAbs = path.resolve(projectDir, outRel);
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, xml, "utf8");
      if (asJson) console.log(JSON.stringify({ mode: "flow", id: flow.id, out: outRel, bytes: xml.length }, null, 2));
      else console.log(`Exported flow "${flow.id}" -> ${outRel} (${xml.length} bytes)`);
      return;
    }
    if (sub === "export-agent") {
      const agentId = arg3 ?? project.graphs[0]?.agentId;
      const graph = project.graphs.find((g) => g.agentId === agentId);
      if (!graph) throw new Error(`Agent graph "${agentId ?? ""}" not found`);
      const xml = agentGraphToBpmnXml(graph);
      const outRel = typeof flags.out === "string" ? flags.out : `processes/${graph.agentId}.bpmn`;
      const outAbs = path.resolve(projectDir, outRel);
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, xml, "utf8");
      if (asJson) console.log(JSON.stringify({ mode: "agent", id: graph.agentId, out: outRel, bytes: xml.length }, null, 2));
      else console.log(`Exported agent "${graph.agentId}" -> ${outRel} (${xml.length} bytes)`);
      return;
    }
    if (sub === "import") {
      if (!arg3) throw new Error("Usage: aide bpmn import <file.bpmn> [--out flows/<id>.yaml]");
      const srcAbs = path.resolve(projectDir, arg3);
      const xml = fs.readFileSync(srcAbs, "utf8");
      const base = path.basename(srcAbs, path.extname(srcAbs));
      const flow = bpmnXmlToFlow(xml, base, base);
      const outRel = typeof flags.out === "string" ? flags.out : `flows/${flow.id}.yaml`;
      const outAbs = path.resolve(projectDir, outRel);
      const yamlMod = await import("yaml");
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, yamlMod.stringify(flow), "utf8");
      if (asJson) console.log(JSON.stringify({ mode: "import", id: flow.id, out: outRel, nodes: flow.nodes.length, edges: flow.edges.length }, null, 2));
      else console.log(`Imported BPMN "${arg3}" -> ${outRel} (${flow.nodes.length} nodes, ${flow.edges.length} edges)`);
      return;
    }
    if (sub === "lint") {
      if (!arg3) throw new Error("Usage: aide bpmn lint <file.bpmn> [--json]");
      const srcAbs = path.resolve(projectDir, arg3);
      const xml = fs.readFileSync(srcAbs, "utf8");
      const agents = project.manifest.agents.map((a) => a.id);
      const report = lintBpmnXml(xml, agents);
      if (asJson) console.log(JSON.stringify(report, null, 2));
      else {
        console.log(`BPMN Lint (${arg3}): ${report.valid ? "OK" : "FAILED"} (${report.errors} error(s), ${report.warnings} warning(s))`);
        for (const i of report.issues) console.log(`  [${i.severity}] (${i.rule}) ${i.elementId ? i.elementId + ": " : ""}${i.message}`);
      }
      if (!report.valid) process.exitCode = 1;
      return;
    }
    if (sub === "templates") {
      if (asJson) console.log(JSON.stringify({ templates: BPMN_TEMPLATES }, null, 2));
      else for (const t of BPMN_TEMPLATES) console.log(`  ${t.id.padEnd(20)} [${t.category}] ${t.name} — ${t.description}`);
      return;
    }
    if (sub === "new") {
      const tpl = BPMN_TEMPLATES.find((t) => t.id === (arg3 ?? "hitl-review"));
      if (!tpl) {
        throw new Error(`Unknown BPMN template "${arg3}". Choose: ${BPMN_TEMPLATES.map((t) => t.id).join(", ")}`);
      }
      const agentId = typeof flags.agent === "string" ? flags.agent : project.manifest.agents[0]?.id ?? "primary-agent";
      const xml = createBpmnTemplateXml(tpl.id, agentId);
      const outRel = typeof flags.out === "string" ? flags.out : `processes/${tpl.id}.bpmn`;
      const outAbs = path.resolve(projectDir, outRel);
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, xml, "utf8");
      if (asJson) console.log(JSON.stringify({ template: tpl.id, agentId, out: outRel, bytes: xml.length }, null, 2));
      else console.log(`Created BPMN template "${tpl.id}" (${tpl.category}) -> ${outRel} (agent=${agentId})`);
      return;
    }
    if (sub === "mermaid") {
      if (!arg3) throw new Error("Usage: aide bpmn mermaid <file.bpmn> [--out <diagram.mmd>]");
      const srcAbs = path.resolve(projectDir, arg3);
      const xml = fs.readFileSync(srcAbs, "utf8");
      const mmd = bpmnXmlToMermaid(xml);
      if (typeof flags.out === "string") {
        const outAbs = path.resolve(projectDir, flags.out);
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        fs.writeFileSync(outAbs, mmd, "utf8");
        if (asJson) console.log(JSON.stringify({ out: flags.out, bytes: mmd.length }, null, 2));
        else console.log(`Exported Mermaid diagram -> ${flags.out}`);
      } else if (asJson) {
        console.log(JSON.stringify({ mermaid: mmd }, null, 2));
      } else {
        process.stdout.write(mmd);
      }
      return;
    }
    if (sub === "diff") {
      if (!arg3 || typeof flags.against !== "string" || !flags.against.trim()) {
        throw new Error("Usage: aide bpmn diff <file.bpmn> --against <other.bpmn|git-ref> [--json]");
      }
      const targetAbs = path.resolve(projectDir, arg3);
      const targetXml = fs.readFileSync(targetAbs, "utf8");
      const against = flags.against.trim();
      const candidatePath = path.resolve(projectDir, against);
      let baseXml: string;
      if (fs.existsSync(candidatePath) && fs.statSync(candidatePath).isFile()) {
        baseXml = fs.readFileSync(candidatePath, "utf8");
      } else {
        if (against.startsWith("-") || against.includes("..") || against.includes("@{") || !/^[A-Za-z0-9._/~^-]+$/.test(against)) {
          throw new Error(`Invalid Git ref "${against}"`);
        }
        const prefix = execFileSync("git", ["rev-parse", "--show-prefix"], { cwd: projectDir, encoding: "utf8" }).replace(/\r?\n$/, "");
        const relPath = path.relative(projectDir, targetAbs).replace(/\\/g, "/");
        baseXml = execFileSync("git", ["--no-pager", "--literal-pathspecs", "show", `${against}:${prefix}${relPath}`], {
          cwd: projectDir,
          encoding: "utf8",
          maxBuffer: 4 * 1024 * 1024,
        });
      }
      const diff = diffBpmnXml(baseXml, targetXml);
      if (asJson) {
        console.log(JSON.stringify({ file: arg3, against, ...diff }, null, 2));
      } else if (diff.equal) {
        console.log(`No semantic BPMN changes between ${against} and ${arg3}.`);
      } else {
        const s = diff.summary;
        console.log(
          `BPMN diff (${against} → ${arg3}): nodes +${s.addedNodes}/-${s.removedNodes}/~${s.modifiedNodes}, edges +${s.addedEdges}/-${s.removedEdges}/~${s.modifiedEdges}`
        );
        for (const n of diff.nodes) {
          const sym = n.change === "added" ? "+" : n.change === "removed" ? "-" : "~";
          const extra = n.details?.length ? ` (${n.details.join("; ")})` : "";
          console.log(`  ${sym} [${n.tag}] ${n.id}${n.name ? ` "${n.name}"` : ""}${extra}`);
        }
        for (const e of diff.edges) {
          const sym = e.change === "added" ? "+" : e.change === "removed" ? "-" : "~";
          const extra = e.details?.length ? ` (${e.details.join("; ")})` : "";
          console.log(`  ${sym} [sequenceFlow] ${e.id} ${e.source}→${e.target}${e.name ? ` "${e.name}"` : ""}${extra}`);
        }
      }
      return;
    }
    if (sub === "runbook") {
      if (!arg3) throw new Error("Usage: aide bpmn runbook <file.bpmn> [--out <runbook.md>] [--json]");
      const srcAbs = path.resolve(projectDir, arg3);
      const xml = fs.readFileSync(srcAbs, "utf8");
      const knownAgents = project.manifest.agents.map((a) => a.id);
      const md = bpmnXmlToRunbookMarkdown(xml, undefined, knownAgents);
      if (typeof flags.out === "string") {
        const outAbs = path.resolve(projectDir, flags.out);
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        fs.writeFileSync(outAbs, md, "utf8");
        if (asJson) console.log(JSON.stringify({ out: flags.out, bytes: md.length }, null, 2));
        else console.log(`Exported BPMN runbook -> ${flags.out}`);
      } else if (asJson) {
        console.log(JSON.stringify({ markdown: md }, null, 2));
      } else {
        process.stdout.write(md);
      }
      return;
    }
    if (sub === "simulate") {
      if (!arg3) throw new Error("Usage: aide bpmn simulate <file.bpmn> [--branch <idx>] [--trigger-error] [--max-steps <n>] [--json]");
      const srcAbs = path.resolve(projectDir, arg3);
      const xml = fs.readFileSync(srcAbs, "utf8");
      const result = simulateBpmnXml(xml, {
        branchIndex: typeof flags.branch === "string" ? Number(flags.branch) : 0,
        triggerError: flags["trigger-error"] === true,
        maxSteps: typeof flags["max-steps"] === "string" ? Number(flags["max-steps"]) : 50,
      });
      if (asJson) {
        console.log(JSON.stringify(result, null, 2));
      } else {
        console.log(`Simulation ${result.completed ? "COMPLETED" : "STOPPED"} in ${result.steps} step(s):`);
        for (const line of result.trace) console.log(`  - ${line}`);
      }
      if (!result.completed) process.exitCode = 1;
      return;
    }
    if (sub === "codegen") {
      const target = typeof flags.target === "string" ? flags.target.trim().toLowerCase() : "";
      const validTargets = ["gha", "asyncapi", "openapi", "langgraph", "k8s", "chaski", "terraform", "crewai", "temporal"];
      if (!arg3 || !validTargets.includes(target)) {
        throw new Error(`Usage: aide bpmn codegen <file.bpmn> --target <${validTargets.join("|")}> [--out <path>] [--json]`);
      }
      const srcAbs = path.resolve(projectDir, arg3);
      const xml = fs.readFileSync(srcAbs, "utf8");
      const gen = bpmnCodegen(xml, target as "gha" | "asyncapi" | "openapi" | "langgraph" | "k8s" | "chaski" | "terraform" | "crewai" | "temporal");
      if (typeof flags.out === "string") {
        const outAbs = path.resolve(projectDir, flags.out);
        fs.mkdirSync(path.dirname(outAbs), { recursive: true });
        fs.writeFileSync(outAbs, gen.yaml, "utf8");
        if (asJson) console.log(JSON.stringify({ target: gen.target, out: flags.out, bytes: gen.yaml.length }, null, 2));
        else console.log(`Generated ${gen.target} spec -> ${flags.out}`);
      } else if (asJson) {
        console.log(JSON.stringify(gen, null, 2));
      } else {
        process.stdout.write(gen.yaml);
      }
      return;
    }
    if (sub === "import-spec") {
      if (!arg3) throw new Error("Usage: aide bpmn import-spec <openapi-or-asyncapi.yaml> [--out <file.bpmn>] [--json]");
      const srcAbs = path.resolve(projectDir, arg3);
      const raw = fs.readFileSync(srcAbs, "utf8");
      const imported = specToBpmnXml(raw);
      const outRel = typeof flags.out === "string" ? flags.out : `processes/${path.basename(srcAbs, path.extname(srcAbs))}.bpmn`;
      const outAbs = path.resolve(projectDir, outRel);
      fs.mkdirSync(path.dirname(outAbs), { recursive: true });
      fs.writeFileSync(outAbs, imported.xml, "utf8");
      if (asJson) console.log(JSON.stringify({ kind: imported.kind, out: outRel, lint: imported.lint, bytes: imported.xml.length }, null, 2));
      else console.log(`Imported ${imported.kind.toUpperCase()} spec -> ${outRel} (valid=${imported.lint.valid})`);
      return;
    }
    if (sub === "bundle") {
      if (!arg3) throw new Error("Usage: aide bpmn bundle <file.bpmn> [--out <dir>] [--json]");
      const srcAbs = path.resolve(projectDir, arg3);
      const xml = fs.readFileSync(srcAbs, "utf8");
      const baseName = path.basename(srcAbs, path.extname(srcAbs));
      const outRel = typeof flags.out === "string" ? flags.out : `dist/bpmn-bundle/${baseName}`;
      const outAbs = path.resolve(projectDir, outRel);
      const specsDir = path.join(outAbs, "specs");
      fs.mkdirSync(specsDir, { recursive: true });

      const knownAgents = project.manifest.agents.map((a) => a.id);
      const lint = lintBpmnXml(xml, knownAgents);
      const simulation = simulateBpmnXml(xml);
      const mermaid = bpmnXmlToMermaid(xml);
      const runbook = bpmnXmlToRunbookMarkdown(xml, undefined, knownAgents);

      const filesWritten: string[] = [];
      const write = (rel: string, content: string) => {
        const dest = path.join(outAbs, rel);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, content, "utf8");
        filesWritten.push(rel);
      };

      write("diagram.mmd", mermaid);
      write("runbook.md", runbook);
      write("lint.json", JSON.stringify(lint, null, 2) + "\n");
      write("simulation.json", JSON.stringify(simulation, null, 2) + "\n");

      const targets = ["gha", "k8s", "terraform", "openapi", "asyncapi", "chaski", "langgraph", "crewai", "temporal"] as const;
      for (const target of targets) {
        const gen = bpmnCodegen(xml, target);
        write(`specs/${gen.filename}`, gen.yaml);
      }

      if (asJson) {
        console.log(JSON.stringify({ out: outRel, count: filesWritten.length, files: filesWritten, lintValid: lint.valid, simCompleted: simulation.completed }, null, 2));
      } else {
        console.log(`Generated BPMN bundle (${filesWritten.length} artifacts) -> ${outRel}`);
        for (const f of filesWritten) console.log(`  - ${f}`);
      }
      return;
    }
    throw new Error("Usage: aide bpmn <export-flow [id]|export-agent [id]|import <file.bpmn>|import-spec <spec.yaml>|lint <file.bpmn>|mermaid <file.bpmn>|runbook <file.bpmn>|simulate <file.bpmn>|codegen <file.bpmn> --target <target>|bundle <file.bpmn> [--out <dir>]|diff <file.bpmn> --against <file|ref>|templates|new <tpl>> [--out <path>]");
  }

  if (cmd === "toolbox") {
    const project = loadAideProject(projectDir);
    const runtimes = probeNotebookRuntimes();
    const sheet = {
      version: "1.0.0",
      project: project.manifest.name,
      networkMode: project.manifest.network?.mode ?? "closed",
      counts: {
        agents: project.manifest.agents.length,
        flows: project.flows.length,
        evals: project.evals.length,
        policies: project.policies.length,
        contracts: project.contracts.length,
        deployTargets: project.deployTargets.length,
      },
      runtimes,
      cheatsheet: [
        { label: "Validate schemas & cross-refs", cmd: "aide validate" },
        { label: "Whole-project PII/secret scan (SARIF)", cmd: "aide policy check --sarif" },
        { label: "Run real agent evals", cmd: "aide eval run" },
        { label: "Compare eval run vs baseline", cmd: "aide eval baseline check --format markdown" },
        { label: "Export flow to BPMN 2.0", cmd: `aide bpmn export-flow ${project.flows[0]?.id ?? "<flowId>"}` },
        { label: "Export agent graph to BPMN 2.0", cmd: `aide bpmn export-agent ${project.graphs[0]?.agentId ?? "<agentId>"}` },
        { label: "Run FDE Coworker readiness audit", cmd: "aide coworker run" },
        { label: "Audit enterprise connectors", cmd: "aide integrations audit" },
        { label: "Approve & pack air-gap bundle", cmd: `aide deploy approve --target ${project.deployTargets[0]?.id ?? "<target>"} --by <name> && aide deploy pack` },
        { label: "Verify air-gap bundle checksums/SBOM", cmd: `aide deploy verify --target ${project.deployTargets[0]?.id ?? "<target>"}` },
        { label: "Launch Studio Web IDE", cmd: "aide studio --port 4310" },
      ],
    };
    if (asJson) {
      console.log(JSON.stringify(sheet, null, 2));
    } else {
      console.log(`AIDE Swiss-Army Toolbox (v${sheet.version}) — ${sheet.project} [network=${sheet.networkMode}]`);
      console.log(`  Agents: ${sheet.counts.agents} | Flows: ${sheet.counts.flows} | Evals: ${sheet.counts.evals} | Policies: ${sheet.counts.policies} | Contracts: ${sheet.counts.contracts}`);
      console.log(`  Runtimes: Python=${runtimes.python ? "ok" : "missing"} | evcxr=${runtimes.evcxr ? "ok" : "-"} | Jupyter=${runtimes.jupyter ? "ok" : "-"}`);
      console.log("\nQuick Commands:");
      for (const item of sheet.cheatsheet) console.log(`  ${item.label.padEnd(40)} ${item.cmd}`);
    }
    return;
  }

  if (cmd === "coworker") {
    const goal = typeof flags.prompt === "string" ? flags.prompt : arg3 ?? "Verify release readiness";
    if (sub === "plan") {
      const plan = planCoworkerGoal(goal);
      if (asJson) console.log(JSON.stringify({ goal, steps: plan }, null, 2));
      else {
        console.log(`Coworker Plan (${plan.length} steps):`);
        for (const s of plan) console.log(`  [${s.role}] ${s.title}${s.requiresHumanApproval ? " (approval required)" : ""}`);
      }
      return;
    }
    const project = loadAideProject(projectDir);
    const report = runCoworkerPipeline(project, goal);
    if (asJson) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`Coworker Run ${report.runId}: ${report.readiness.toUpperCase()}`);
      for (const s of report.steps) console.log(`  [${s.status}] ${s.role}: ${s.title}`);
    }
    return;
  }

  if (cmd === "integrations") {
    if (sub === "list") {
      if (asJson) console.log(JSON.stringify(ENTERPRISE_CONNECTOR_CATALOG, null, 2));
      else {
        console.log(`Enterprise Connector Hub (${ENTERPRISE_CONNECTOR_CATALOG.length}):`);
        for (const c of ENTERPRISE_CONNECTOR_CATALOG) {
          console.log(`  - ${c.id.padEnd(12)} [${c.category}] ${c.airGapSafe ? "airgap-safe" : "remote     "} — ${c.name}`);
        }
      }
      return;
    }
    const project = loadAideProject(projectDir);
    const audit = auditEnterpriseConnectorHub(project);
    if (asJson) console.log(JSON.stringify(audit, null, 2));
    else {
      console.log(`Integrations Audit (network=${audit.networkMode}, catalog=${audit.totalCatalog}):`);
      for (const r of audit.rows.filter((x) => x.declared)) {
        console.log(`  [${r.status}] ${r.id} (missingEnv=${r.missingEnv.join(",") || "none"})`);
      }
    }
    return;
  }

  if (cmd === "connect" && sub === "check") {
    const results = await checkConnections(loadAideProject(projectDir));
    if (asJson) console.log(JSON.stringify(results, null, 2));
    else for (const r of results) console.log(`[${r.status}] ${r.id} (${r.kind}) ${r.endpoint} ${r.detail}`);
    return;
  }

  if (cmd === "coworker") {
    if (sub === "templates") {
      if (asJson) console.log(JSON.stringify({ templates: COWORKER_TEMPLATES }, null, 2));
      else for (const [id, t] of Object.entries(COWORKER_TEMPLATES)) console.log(`  ${id.padEnd(20)} [${t.defaultLevel}] ${t.name} — ${t.description}`);
      return;
    }
    if (sub === "pause") {
      const st = setCoworkerPaused(projectDir, true, Boolean(flags.revoke));
      console.log(asJson ? JSON.stringify(st, null, 2) : `Co-worker automations paused${flags.revoke ? " & access revoked" : ""}.`);
      return;
    }
    if (sub === "resume") {
      const st = setCoworkerPaused(projectDir, false);
      console.log(asJson ? JSON.stringify(st, null, 2) : "Co-worker automations resumed.");
      return;
    }
    const st = loadCoworkerState(projectDir);
    if (asJson) console.log(JSON.stringify(st, null, 2));
    else console.log(`Co-worker status: ${st.paused ? "PAUSED" : "ACTIVE"} · digests=${st.digests.length} · lastRun=${st.lastRunAt ?? "never"}`);
    return;
  }

  if (cmd === "events") {
    const project = loadAideProject(projectDir);
    if (sub === "topics" || !sub) {
      const topics = await listEventTopics(project);
      if (asJson) console.log(JSON.stringify({ topics }, null, 2));
      else if (topics.length === 0) console.log("No event topics under .aide/runs/events/.");
      else for (const t of topics) console.log(`  ${t}`);
      return;
    }
    if (sub === "publish" && arg3) {
      const rawPayload = positionals.slice(3).join(" ").trim() || "{}";
      let payload: unknown = rawPayload;
      try { payload = JSON.parse(rawPayload); } catch { /* keep string */ }
      const env = await publishEvent(project, arg3, payload, {
        source: typeof flags.source === "string" ? flags.source : "cli",
      });
      if (asJson) console.log(JSON.stringify(env, null, 2));
      else console.log(`Published ${env.id} to topic "${env.topic}"`);
      return;
    }
    if (sub === "tail" && arg3) {
      const limit = typeof flags.limit === "string" ? Number(flags.limit) : 20;
      const events = await readTopicEvents(project, arg3, { limit });
      if (asJson) console.log(JSON.stringify({ topic: arg3, events }, null, 2));
      else for (const e of events) console.log(`[${e.ts}] (${e.source}) ${JSON.stringify(e.payload)}`);
      return;
    }
    if (sub === "dispatch" && arg3) {
      const rawPayload = positionals.slice(3).join(" ").trim() || "{}";
      let payload: unknown = rawPayload;
      try { payload = JSON.parse(rawPayload); } catch { /* keep string */ }
      const res = await dispatchEventToFlows(project, arg3, payload, {
        contractId: typeof flags.contract === "string" ? flags.contract : undefined,
        source: typeof flags.source === "string" ? flags.source : "cli",
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else if (!res.ok) console.error(`Contract check failed: ${res.contractCheck?.errors.join("; ")}`);
      else console.log(`Dispatched ${res.event?.id} on "${res.topic}" -> triggered ${res.triggeredFlows.length} flow(s)`);
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (sub === "replay" && arg3) {
      const report = await replayEventsThroughEval(project, arg3, {
        agentId: typeof flags.agent === "string" ? flags.agent : undefined,
        limit: typeof flags.limit === "string" ? Number(flags.limit) : undefined,
      });
      if (asJson) console.log(JSON.stringify(report, null, 2));
      else console.log(`Event Replay (${report.source} -> ${report.agentId}): ${report.passed}/${report.total} passed (${Math.round(report.passRate * 100)}%, avg ${report.avgLatencyMs}ms, policyViolations=${report.policyViolations})`);
      if (report.total === 0) console.error(`No events to replay in ${report.source}.`);
      if (report.failed > 0 || report.total === 0) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide events topics | publish <topic> '<json>' | tail <topic> | dispatch <topic> '<json>' [--contract <id>] | replay <topic-or-jsonl>");
  }

  if (cmd === "autopilot") {
    const project = loadAideProject(projectDir);
    if (sub === "list" || !sub) {
      const runs = listAutopilotRuns(project.rootDir);
      if (asJson) console.log(JSON.stringify({ runs }, null, 2));
      else if (runs.length === 0) console.log("No Autopilot runs recorded under .aide/autopilot/.");
      else for (const r of runs) console.log(`  ${r.runId} [${r.status}] branch=${r.targetBranch} spec=${r.specPath}`);
      return;
    }
    if (sub === "start") {
      const reqText = positionals.slice(2).join(" ").trim();
      if (!reqText) throw new Error('Usage: aide autopilot start "<requirement>" [--squad <id>] [--json]');
      const run = startAutopilotRun(project, reqText, {
        squadId: typeof flags.squad === "string" ? flags.squad : undefined,
      });
      if (asJson) console.log(JSON.stringify(run, null, 2));
      else console.log(`Autopilot started: ${run.runId}\n  Spec: ${run.specPath}\n  Target branch: ${run.targetBranch} (never pushes to main)`);
      return;
    }
    if (sub === "status" && arg3) {
      console.log(JSON.stringify(loadAutopilotRun(project.rootDir, arg3), null, 2));
      return;
    }
    if (sub === "pause" && arg3) {
      const r = pauseAutopilotRun(project.rootDir, arg3);
      console.log(asJson ? JSON.stringify(r, null, 2) : `Paused ${r.runId}`);
      return;
    }
    if (sub === "takeover" && arg3) {
      const r = takeOverAutopilotRun(project.rootDir, arg3);
      console.log(asJson ? JSON.stringify(r, null, 2) : `Human take-over active on ${r.runId}`);
      return;
    }
    if (sub === "handback" && arg3) {
      const r = handBackAutopilotRun(project.rootDir, arg3, typeof flags.notes === "string" ? flags.notes : undefined);
      console.log(asJson ? JSON.stringify(r, null, 2) : `Handed back ${r.runId} to Autopilot`);
      return;
    }
    throw new Error('Usage: aide autopilot start "<requirement>" | list | status <id> | pause <id> | takeover <id> | handback <id>');
  }

  if (cmd === "board") {
    if (sub === "list" || !sub) {
      const board = loadBoard(projectDir);
      if (asJson) console.log(JSON.stringify(board, null, 2));
      else {
        console.log(`AIDE Board (squad=${board.squadId ?? "default"}, ${board.tasks.length} task(s)):`);
        for (const t of board.tasks) {
          console.log(`  [${t.column}] ${t.id} (${t.priority ?? "medium"}) ${t.title}${t.assignee ? ` @${t.assignee}` : ""}${t.dependsOn?.length ? ` deps=[${t.dependsOn.join(",")}]` : ""}`);
        }
      }
      return;
    }
    if (sub === "next") {
      const claimable = listClaimableTasks(projectDir, typeof flags.agent === "string" ? flags.agent : undefined);
      if (asJson) console.log(JSON.stringify({ tasks: claimable }, null, 2));
      else for (const t of claimable) console.log(`  ${t.id} ${t.title}`);
      return;
    }
    if (sub === "connect") {
      const provider = (positionals[2] ?? "local") as BoardExternalSource["provider"];
      const target = typeof flags.target === "string" ? flags.target : positionals[3];
      const board = configureBoardSource(projectDir, {
        provider,
        target,
        baseUrl: typeof flags["base-url"] === "string" ? flags["base-url"] : undefined,
        accountId: typeof flags.account === "string" ? flags.account : undefined,
        labelFilter: typeof flags.label === "string" ? flags.label : undefined,
      });
      if (asJson) console.log(JSON.stringify(board.source, null, 2));
      else console.log(`Connected board to ${provider}${target ? ` (${target})` : ""}.`);
      return;
    }
    if (sub === "sync") {
      const project = loadAideProject(projectDir);
      const res = await syncBoardFromExternal(project, {
        token: typeof flags.token === "string" ? flags.token : undefined,
      });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else {
        console.log(
          `Synced board from ${res.provider} (${res.target}): +${res.imported} imported, ${res.updated} updated, ${res.totalTasks} total.`
        );
      }
      return;
    }
    if (sub === "add" && arg3) {
      const task = addBoardTask(projectDir, {
        title: positionals.slice(2).join(" "),
        column: typeof flags.column === "string" ? (flags.column as BoardColumn) : "ready",
        dependsOn: typeof flags.depends === "string" ? flags.depends.split(",").map((s) => s.trim()).filter(Boolean) : undefined,
        actor: typeof flags.actor === "string" ? flags.actor : "human",
      });
      if (asJson) console.log(JSON.stringify(task, null, 2));
      else console.log(`Created ${task.id} in [${task.column}]: ${task.title}`);
      return;
    }
    if (sub === "claim" && arg3) {
      const actor = typeof flags.agent === "string" ? flags.agent : "aide-assistant";
      const res = claimBoardTask(projectDir, arg3, actor);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(res.ok ? `Claimed ${arg3} for @${actor}` : `Conflict: ${res.reason}`);
      if (!res.ok) process.exitCode = 1;
      return;
    }
    if (sub === "move" && arg3 && positionals[3]) {
      const actor = typeof flags.agent === "string" ? flags.agent : "human";
      const task = moveBoardTask(projectDir, arg3, positionals[3] as BoardColumn, actor, {
        handoffTo: typeof flags.handoff === "string" ? flags.handoff : undefined,
        detail: typeof flags.detail === "string" ? flags.detail : undefined,
      });
      if (asJson) console.log(JSON.stringify(task, null, 2));
      else console.log(`Moved ${task.id} -> [${task.column}]`);
      return;
    }
    if (sub === "comment" && arg3) {
      const actor = typeof flags.agent === "string" ? flags.agent : "human";
      const text = positionals.slice(3).join(" ").trim();
      const task = commentBoardTask(projectDir, arg3, actor, text);
      if (asJson) console.log(JSON.stringify(task, null, 2));
      else console.log(`Commented on ${task.id}`);
      return;
    }
    throw new Error("Usage: aide board list | next | add <title> | claim <id> [--agent <id>] | move <id> <column> | comment <id> <text>");
  }

  if (cmd === "build-task") {
    const project = loadAideProject(projectDir);
    if (sub === "checkpoints") {
      const cps = listCheckpoints(project.rootDir);
      if (asJson) console.log(JSON.stringify({ checkpoints: cps }, null, 2));
      else if (cps.length === 0) console.log("No checkpoints recorded under .aide/runs/checkpoints/.");
      else for (const cp of cps) console.log(`  ${cp.id}  (${cp.createdAt})  ${cp.label}  [${Object.keys(cp.originalFiles).length} file(s)]`);
      return;
    }
    if (sub === "rollback" && arg3) {
      const res = rollbackCheckpoint(project.rootDir, arg3);
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Rolled back checkpoint ${res.checkpointId}: restored ${res.restoredFiles.length}, deleted ${res.deletedFiles.length}`);
      return;
    }
    if (sub === "apply" && arg3) {
      const acceptHunks = typeof flags.hunks === "string" ? flags.hunks.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
      const acceptFiles = typeof flags.files === "string" ? flags.files.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
      const res = applyBuilderProposal(project, arg3, { acceptFiles, acceptHunks });
      if (asJson) console.log(JSON.stringify(res, null, 2));
      else console.log(`Applied ${res.appliedFiles.length} file(s) (checkpoint=${res.checkpointId}, security=${res.securityPassed ? "PASSED" : "FAILED"})`);
      return;
    }
    const goal = positionals.slice(1).join(" ").trim();
    if (!goal) throw new Error('Usage: aide build-task "<goal>" [--model <id>] [--yes] [--json] | apply <taskId> | rollback <checkpointId> | checkpoints');
    const proposal = await runBuilderTask(project, goal, {
      modelId: typeof flags.model === "string" ? flags.model : undefined,
      autoAccept: Boolean(flags.yes),
    });
    if (asJson) {
      console.log(JSON.stringify(proposal, null, 2));
    } else {
      console.log(`Builder Task: ${proposal.taskId} (${proposal.applied ? "APPLIED" : "PROPOSED — review diff before applying"})`);
      for (const s of proposal.plan) console.log(`  [plan] ${s.id}: ${s.description}`);
      for (const e of proposal.edits) {
        console.log(`\n${e.unifiedDiff || `(${e.action} ${e.filePath})`}`);
        if (e.policyBlocked) console.log(`  [BLOCKED BY POLICY] ${e.policyReason}`);
      }
      if (!proposal.applied) console.log(`\nRun \`aide build-task apply ${proposal.taskId}\` to accept changes.`);
    }
    return;
  }

  if (cmd === "webhook") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const cfg = loadWebhooksConfig(projectDir);
      if (asJson) console.log(JSON.stringify(cfg, null, 2));
      else {
        console.log(`Outbound webhooks (${cfg.outbound.length}):`);
        for (const w of cfg.outbound) console.log(`  - ${w.id} -> ${w.url} [events: ${w.events.join(", ")}]`);
        console.log(`Inbound webhooks (${cfg.inbound.length}):`);
        for (const w of cfg.inbound) console.log(`  - ${w.id} -> flow=${w.targetFlowId ?? "(none)"} (POST /api/webhooks/in/${w.id})`);
      }
      return;
    }
    if (sub === "add") {
      const id = positionals[2];
      const url = typeof flags.url === "string" ? flags.url : "";
      if (!id || !url) throw new Error("Usage: aide webhook add <id> --url <url> [--events eval.failed,deploy.promoted] [--secret <sec>]");
      const events = typeof flags.events === "string" ? flags.events.split(",").map((s) => s.trim()).filter(Boolean) : ["*"];
      const secret = typeof flags.secret === "string" ? flags.secret : undefined;
      const cfg = registerOutboundWebhook(projectDir, { id, url, events }, secret);
      console.log(asJson ? JSON.stringify(cfg, null, 2) : `Registered outbound webhook "${id}" -> ${url}`);
      return;
    }
    if (sub === "add-inbound") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide webhook add-inbound <id> [--flow <flowId>] [--secret <sec>]");
      const cfg = registerInboundWebhook(
        projectDir,
        { id, targetFlowId: typeof flags.flow === "string" ? flags.flow : undefined },
        typeof flags.secret === "string" ? flags.secret : undefined
      );
      console.log(asJson ? JSON.stringify(cfg, null, 2) : `Registered inbound webhook "${id}" (POST /api/webhooks/in/${id})`);
      return;
    }
    if (sub === "trigger") {
      const event = positionals[2] ?? "eval.failed";
      const project = loadAideProject(projectDir);
      const deliveries = await dispatchOutboundWebhooks(project, event, { triggeredBy: "cli" });
      console.log(JSON.stringify(deliveries, null, 2));
      return;
    }
    if (sub === "deliveries") {
      console.log(JSON.stringify(listWebhookDeliveries(projectDir), null, 2));
      return;
    }
    throw new Error("Usage: aide webhook <list|add|add-inbound|trigger|deliveries>");
  }

  if (cmd === "schedule") {
    const sub = positionals[1] ?? "list";
    if (sub === "list") {
      const items = listSchedules(projectDir);
      if (asJson) console.log(JSON.stringify(items, null, 2));
      else {
        console.log(`Scheduled Runs (${items.length}):`);
        for (const s of items) {
          const next = getNextCronRun(s.cron).toISOString();
          console.log(`  - ${s.id} [${s.enabled ? "ON" : "OFF"}] "${s.cron}" -> ${s.kind}:${s.targetId} (next UTC: ${next})`);
        }
      }
      return;
    }
    if (sub === "add") {
      const id = positionals[2];
      const cron = typeof flags.cron === "string" ? flags.cron : "";
      const targetId = typeof flags.target === "string" ? flags.target : "";
      const kind = flags.kind === "flow" ? "flow" : "agent";
      if (!id || !cron || !targetId) throw new Error('Usage: aide schedule add <id> --cron "0 9 * * *" --target <agentOrFlowId> [--kind agent|flow]');
      const saved = saveSchedule(projectDir, {
        id,
        name: typeof flags.name === "string" ? flags.name : id,
        cron,
        kind,
        targetId,
        enabled: true,
      });
      console.log(asJson ? JSON.stringify(saved, null, 2) : `Saved schedule "${saved.id}" (next UTC: ${getNextCronRun(saved.cron).toISOString()})`);
      return;
    }
    if (sub === "remove") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide schedule remove <id>");
      const ok = removeSchedule(projectDir, id);
      console.log(asJson ? JSON.stringify({ removed: ok }) : ok ? `Removed schedule "${id}"` : `Schedule "${id}" not found`);
      return;
    }
    if (sub === "run-now") {
      const id = positionals[2];
      if (!id) throw new Error("Usage: aide schedule run-now <id>");
      const project = loadAideProject(projectDir);
      const rec = await runScheduleNow(project, id);
      if (asJson) {
        console.log(JSON.stringify(rec, null, 2));
      } else {
        console.log(
          `Schedule "${id}" run ${rec.runId}: status=${rec.status} ok=${rec.ok}${rec.approvalId ? ` approvalId=${rec.approvalId}` : ""}${rec.error ? ` err=${rec.error}` : ""}`
        );
        if (rec.status === "waiting_approval" && rec.approvalId) {
          console.log(`Review ${rec.approvalId}, then run aide flow resume ${rec.approvalId}`);
        }
      }
      if (rec.status === "waiting_approval") process.exitCode = 2;
      else if (!rec.ok) process.exitCode = 1;
      return;
    }
    throw new Error("Usage: aide schedule <list|add|remove|run-now>");
  }

  if (cmd === "webhook-sign") {
    const payload = positionals[1] ?? "{}";
    const secret = typeof flags.secret === "string" ? flags.secret : "dev-secret";
    console.log(JSON.stringify(createSignedWebhookPayload(payload, secret), null, 2));
    return;
  }

  if (cmd === "events-inspect") {
    const query = typeof flags.query === "string" ? flags.query : "";
    console.log(JSON.stringify(inspectLiveEvents(projectDir, { query }), null, 2));
    return;
  }

  return NOT_HANDLED;
}
