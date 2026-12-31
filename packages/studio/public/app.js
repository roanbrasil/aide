import { aylluPage } from "./ayllu.js";
import { openGit } from "./git.js";
import { $, h, icon, tool, button, api, toast, jsonTree, dialog, ask, confirmDialog, dismissOverlay, KINDS, kindChip } from "./ui.js";
import { homePage, evalsPage, guardPage, shipPage, boardPage, aiStudioPage, pluginsPage } from "./pages.js";
import { renderNotebook } from "./notebook.js";
import { renderCanvas } from "./canvas.js";
import { initRealtimeCollab } from "./collab.js";
import { initIdeUx } from "./ide-ux.js";
import { missionOfficePage } from "./office.js";
import { arenaLabPage } from "./arena.js";
import { ecosystemPage } from "./ecosystem.js";
import { coworkerPage } from "./coworker.js";
import { factoryPage } from "./factory.js";

const INITIAL_WORKSPACE = new URLSearchParams(location.search).get("workspace");
const GRAPH = "view:graph";
const FLOW = "view:flow";

const state = {
  data: null,
  tree: [],
  expanded: new Set(["agents", "evals", "flows"]),
  selected: null, // selected tree entry
  tabs: [],
  active: null,
  workspace: new URLSearchParams(location.search).get("workspace") || "build",
  view: "visual", // visual | split | code
  canvas: "graph", // graph | flow
  suiteId: null,
  caseId: null,
  evalFilter: "all",
  recentRuns: [],
  lint: new Map(), // path -> issues
  files: new Map(), // path -> { model, saved }
  agentId: null,
  flowId: null,
  runConfig: "flow",
  left: true,
  right: "assistant",
  bottom: "run",
  run: null, // { title, status, steps: [{name, status, meta, input, output, error, nodeId}] }
  step: 0,
  evalRun: null,
  deploy: null,
  log: ["AIDE terminal — runs `aide` commands for this project. Type `help`."],
  history: [],
  chat: [],
  chatBusy: false,
  chatSessionId: null,
  chatSessions: [],
  chatImages: [],
  chatAbort: null,
  modelId: null,
  useTools: true,
  modelStatus: new Map(),
  connections: null,
  busy: false,
};

const project = () => state.data.project;
const graph = () => project().graphs.find((g) => g.agentId === state.agentId) ?? project().graphs[0];
const flow = () => project().flows.find((f) => f.id === state.flowId) ?? project().flows[0];
const isView = () => false;
const dirty = (path) => {
  const file = state.files.get(path);
  return Boolean(file && file.model.getValue() !== file.saved);
};
const guard = (fn) => async (...args) => {
  try {
    await fn(...args);
  } catch (err) {
    toast(err.message, "err");
  }
};

// ---------------------------------------------------------------- editor

let monaco;
let editor;

function loadMonaco() {
  return new Promise((resolve, reject) => {
    window.require.config({ paths: { vs: "/monaco/vs" } });
    window.require(["vs/editor/editor.main"], () => resolve(window.monaco), reject);
  });
}

const LANGUAGES = { rs: "rust", toml: "ini", csv: "plaintext", py: "python", ts: "typescript", js: "javascript", json: "json", jsonl: "json", yaml: "yaml", yml: "yaml", md: "markdown", sh: "shell" };

// id -> [menu label, editor theme]. "dark" (ink) is the default.
const THEMES = { dark: ["Ink (default)", "aide-dark"], black: ["Black", "aide-black"], light: ["White", "vs"] };

function applyTheme(theme) {
  if (!THEMES[theme]) theme = "dark";
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("aide.theme", theme);
  monaco?.editor.setTheme(THEMES[theme][1]);
}

async function fileModel(path) {
  let file = state.files.get(path);
  if (!file) {
    const { content } = await api(`/api/file?path=${encodeURIComponent(path)}`);
    const model = monaco.editor.createModel(content, LANGUAGES[path.split(".").pop()] ?? "plaintext");
    file = { model, saved: content };
    state.files.set(path, file);
    model.onDidChangeContent(() => {
      scheduleAutoSave(path);
      lint(path, 400);
      renderTabs();
      renderStatus();
    });
  }
  return file;
}

async function openFile(path, line) {
  await fileModel(path);
  if (!state.tabs.includes(path)) state.tabs.push(path);
  state.workspace = "build";
  if (state.view === "visual") state.view = "code";
  await activate(path);
  if (line) {
    editor.revealLineInCenter(line);
    editor.setPosition({ lineNumber: line, column: 1 });
    editor.focus();
  }
}

async function activate(path) {
  state.active = path;
  const notebook = Boolean(path?.endsWith(".ipynb"));
  $("view-code").hidden = !path || notebook;
  $("view-notebook").hidden = !notebook;
  $("view-empty").hidden = Boolean(path);
  if (path) {
    const { model } = await fileModel(path);
    if (notebook) renderNotebook($("view-notebook"), path, model, () => state.modelId);
    else {
      editor.setModel(model);
      markDiagnostics();
      lint(path);
    }
  }
  layout();
}

async function closeTab(tab) {
  if (dirty(tab)) {
    const discard = await confirmDialog("Unsaved changes", `Discard your changes to ${tab}?`, "Discard");
    if (!discard) return;
  }
  const index = state.tabs.indexOf(tab);
  state.tabs.splice(index, 1);
  state.files.get(tab)?.model.dispose();
  state.files.delete(tab);
  state.lint.delete(tab);
  if (state.active === tab) await activate(state.tabs[Math.max(0, index - 1)] ?? null);
  else renderTabs();
}

/** Opens the Build workspace on a canvas. */
async function openView(which) {
  state.canvas = which === FLOW ? "flow" : "graph";
  state.workspace = "build";
  if (state.view === "code") state.view = "visual";
  layout();
}

function setView(view) {
  state.view = view;
  state.workspace = "build";
  if (view !== "visual" && !state.active) {
    const entry = state.canvas === "flow" ? flow()?.filePath : graph()?.entryFile;
    if (entry) return openFile(entry);
  }
  layout();
}

function go(workspace) {
  state.workspace = workspace;
  layout();
}

/** Applies the current workspace and view to the page. */
function layout() {
  const build = state.workspace === "build";
  $("build").hidden = !build;
  $("page").hidden = build;
  $("canvas-pane").hidden = state.view === "code";
  $("code-pane").hidden = state.view === "visual";
  document.querySelector('[data-sash="split"]').hidden = state.view !== "split";
  renderBuildBar();
  renderToolbar();
  renderRail();
  renderTabs();
  renderLeft();
  renderBottom();
  renderStatus();
  if (build) drawCanvas();
  else renderPage();
}

let pageSeq = 0;
async function renderPage() {
  const seq = ++pageSeq;
  const workspace = state.workspace;
  const ctx = {
    project: project(),
    policy: state.data.policy,
    state,
    actions: {
      go,
      refresh,
      openFile: guard(openFile),
      redraw: guard(renderPage),
      runEval: guard((id) => commands.eval(id)),
      runPolicy: guard(() => commands.policy()),
      pack: guard(() => commands.deploy(false)),
      forcePack: guard(async () => (await confirmDialog("Force pack", "Package even if quality gates fail?", "Force pack")) && commands.deploy(true)),
    },
  };
  const page = { home: homePage, evals: evalsPage, guard: guardPage, ship: shipPage, board: boardPage, aistudio: aiStudioPage, plugins: pluginsPage, ayllu: aylluPage, ecosystem: ecosystemPage, coworker: coworkerPage, factory: factoryPage, mission: missionOfficePage, arena: arenaLabPage }[workspace];
  if (!page) return;
  const content = await page(ctx);
  if (seq !== pageSeq || workspace !== state.workspace) return;
  const scroll = $("page").scrollTop;
  $("page").replaceChildren(...content.flat().filter(Boolean));
  $("page").scrollTop = scroll;
}

// ---------------------------------------------------------------- validation

let lintTimer;
function lint(path, delay = 0) {
  clearTimeout(lintTimer);
  lintTimer = setTimeout(async () => {
    const file = state.files.get(path);
    if (!file) return;
    const content = file.model.getValue();
    const res = await api("/api/lint", { path, content }).catch(() => null);
    if (!res || file.model.isDisposed() || file.model.getValue() !== content) return;
    state.lint.set(path, res.issues);
    markDiagnostics();
    renderTabs();
    renderStatus();
    renderBottom();
  }, delay);
}

const formatCurrent = guard(async () => {
  const path = state.active;
  if (!path) return;
  const file = state.files.get(path);
  const res = await api("/api/format", { path, content: file.model.getValue() });
  if (res.content === file.model.getValue()) return toast("Already formatted");
  file.model.pushEditOperations([], [{ range: file.model.getFullModelRange(), text: res.content }], () => null);
  toast("Formatted");
});

const autoSaveTimers = new Map();
const autoSaveOn = () => localStorage.getItem("aide.autosave") === "on";

function scheduleAutoSave(path) {
  clearTimeout(autoSaveTimers.get(path));
  if (autoSaveOn()) autoSaveTimers.set(path, setTimeout(guard(() => state.files.has(path) && dirty(path) && save(path, true)), 1200));
}

function toggleAutoSave() {
  localStorage.setItem("aide.autosave", autoSaveOn() ? "off" : "on");
  toast(`Auto Save ${autoSaveOn() ? "on" : "off"}`);
  if (autoSaveOn()) for (const path of state.files.keys()) scheduleAutoSave(path);
}

const absolutePath = (relPath) => `${project().rootDir.replace(/\/$/, "")}/${relPath}`;

async function save(path = state.active, quiet = false) {
  if (!path) return;
  const file = state.files.get(path);
  const content = file.model.getValue();
  await api("/api/file", { path, content }, "PUT");
  file.saved = content;
  await refresh();
  if (!quiet) toast(`Saved ${path}`);
}

async function saveAll() {
  for (const path of [...state.files.keys()]) if (dirty(path)) await save(path);
}

/** Re-reads files that changed on disk (canvas sync, model settings) unless the user has edits. */
async function reloadCleanFiles() {
  for (const [path, file] of state.files) {
    if (dirty(path)) continue;
    const res = await api(`/api/file?path=${encodeURIComponent(path)}`).catch(() => null);
    if (res && res.content !== file.saved) {
      file.saved = res.content;
      file.model.setValue(res.content);
    }
  }
}

const allProblems = () => {
  const open = [...state.lint].flatMap(([file, issues]) => issues.map((i) => ({ ...i, file })));
  const seen = new Set(open.map((i) => `${i.file}:${i.message}`));
  const project_ = [
    ...state.data.validation.issues.map((i) => ({ severity: i.severity, file: i.file, line: 1, column: 1, message: i.message })),
    ...state.data.policy.diagnostics,
  ].filter((i) => !seen.has(`${i.file}:${i.message}`));
  return [...open, ...project_];
};

function markDiagnostics() {
  const file = state.files.get(state.active);
  if (!file) return;
  const markers = allProblems()
    .filter((d) => d.file === state.active)
    .map((d) => ({
      startLineNumber: d.line,
      endLineNumber: d.line,
      startColumn: d.column,
      endColumn: d.column + 40,
      message: d.ruleId ? `${d.ruleId}: ${d.message}` : d.message,
      severity: d.severity === "error" ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
    }));
  monaco.editor.setModelMarkers(file.model, "aide", markers);
}

// ---------------------------------------------------------------- data

async function refresh() {
  const [data, tree] = await Promise.all([api("/api/project"), api("/api/tree")]);
  state.data = data;
  state.recentRuns = data.recentRuns;
  state.tree = tree.tree;
  state.agentId ??= data.project.graphs[0]?.agentId;
  state.flowId ??= data.project.flows[0]?.id;
  const modelKey = `aide.model.${data.project.manifest.name}`;
  const savedModel = localStorage.getItem(modelKey);
  if (!state.modelId && savedModel && data.project.manifest.models?.some((m) => m.id === savedModel)) {
    state.modelId = savedModel;
  }
  if (!data.project.manifest.models?.some((m) => m.id === state.modelId)) {
    state.modelId = data.project.manifest.models?.[0]?.id ?? null;
  }
  await reloadCleanFiles();
  renderAll();
}

// ---------------------------------------------------------------- commands

const RUN_CONFIGS = {
  file: "Run current file",
  flow: "Run automation flow",
  agent: "Run agent (Python)",
  eval: "Run eval suite",
  policy: "Check guardrails",
  deploy: "Pack release",
};

function showRun(run) {
  state.run = run;
  state.step = Math.max(0, run.steps.findIndex((s) => s.status === "err"));
  // Pages already show their results; keep the dock for Build.
  if (state.workspace === "build") state.bottom = "run";
  renderBottom();
  drawCanvas();
}

function log(...lines) {
  state.log.push(...lines);
  if (state.log.length > 500) state.log.splice(0, state.log.length - 500);
  if (state.bottom === "terminal") renderBottom();
}

/** Runs a file or crate check and shows its console output. */
const runTool = guard(async (verb, url, path) => {
  if (dirty(path)) await save(path);
  toast(`${verb} ${path}…`);
  showConsole(await api(url, { path }));
});

function showConsole(res) {
  state.run = { kind: "text", title: `${res.command} — ${res.code === 0 ? "ok" : `exit ${res.code}`} in ${(res.durationMs / 1000).toFixed(1)}s`, status: res.code === 0 ? "ok" : "err", steps: [], out: res.stdout, err: res.stderr };
  state.workspace = "build";
  state.bottom = "run";
  layout();
}

/** Waits for a run while the canvas shows activity. */
async function whileRunning(work) {
  stopReplay();
  state.running = true;
  drawCanvas();
  try {
    return await work;
  } finally {
    state.running = false;
    drawCanvas();
  }
}

let replayTimer;
function stopReplay() {
  clearInterval(replayTimer);
  state.replay = null;
}

/** Walks the canvas through the executed steps, one at a time. */
function replayRun() {
  stopReplay();
  const steps = state.run?.steps.filter((s) => s.nodeId).length ?? 0;
  if (!steps || matchMedia("(prefers-reduced-motion: reduce)").matches) return drawCanvas();
  state.replay = 0;
  drawCanvas();
  replayTimer = setInterval(() => {
    if (state.replay === null || ++state.replay >= steps) stopReplay();
    drawCanvas();
  }, 800);
}

const isAgentFile = (path) => project().manifest.agents.find((a) => a.entry === path);

const commands = {
  file(path = state.active) {
    // An agent file only defines blocks; running it means running its graph.
    const agent = isAgentFile(path);
    if (agent) {
      state.agentId = agent.id;
      return commands.agent();
    }
    return /\.(py|rs)$/.test(path ?? "") ? runTool("Running", "/api/run-file", path) : toast("Open a .py or .rs file first", "err");
  },
  check: (path) => runTool("Checking", "/api/crate-check", path),
  async flow(id = state.flowId) {
    const res = await whileRunning(api("/api/flow/run", { flowId: id, simulate: true, payload: { failed: state.evalRun?.failed ?? 1, suiteId: state.evalRun?.suiteId ?? project().evals[0]?.id } }));
    state.flowId = res.flowId;
    if (res.status === "waiting_approval") toast("Flow paused for approval. Decide it in Guard.");
    log(`flow ${res.flowId}: ${res.status}, ${res.steps.length} step(s)`);
    await openView(FLOW);
    showRun({
      kind: "flow",
      title: `Flow: ${res.flowName} — ${res.status} (actions are simulated)`,
      steps: res.steps.map((s) => ({ nodeId: s.nodeId, name: s.label, meta: `${s.type} · ${s.durationMs} ms`, status: s.status === "ok" ? "ok" : "err", input: s.input, output: s.output, error: s.error })),
    });
    replayRun();
  },
  async agent() {
    const input = await askJson("Run agent graph", "Initial state (JSON)", localStorage.getItem("aide.input") ?? '{\n  "policy_id": "POL-20001",\n  "claim_type": "auto",\n  "amount": 12500\n}');
    if (input === null) return;
    await saveAll();
    const res = await whileRunning(api("/api/agent/run", { agentId: state.agentId, input }));
    log(`agent ${res.agentId}: ${res.status}${res.error ? ` — ${res.error}` : ""}`, ...(res.logs ? [res.logs] : []));
    await openView(GRAPH);
    showRun({
      kind: "agent",
      title: `Agent: ${res.agentId} — ${res.status}`,
      steps: res.steps.length
        ? res.steps.map((s) => ({ nodeId: s.nodeId, name: s.nodeId, meta: `${s.durationMs} ms`, status: s.status === "ok" ? "ok" : "err", input: s.input, output: s.output, error: s.error }))
        : [{ name: "runner", meta: "", status: "err", input, output: res.logs, error: res.error ?? "No nodes were executed" }],
    });
    replayRun();
  },
  async eval(suiteId) {
    await saveAll();
    const run = await api("/api/eval/run", { suiteId: suiteId ?? project().evals[0]?.id });
    state.evalRun = run;
    log(`eval ${run.suiteId}: ${run.passed}/${run.total} passed${run.simulated ? " (simulated)" : ""}`);
    state.evalFilter = run.failed ? "failed" : "all";
    state.caseId = null;
    await refresh();
    const ordered = [...run.cases].sort((a, b) => Number(a.passed) - Number(b.passed));
    showRun({
      kind: "eval",
      title: `Eval: ${run.suiteName} — ${run.passed}/${run.total} passed${run.simulated ? " (simulated: agent code was not executed)" : ""}`,
      steps: ordered.map((c) => ({ name: c.caseId, meta: c.failedNode ?? "passed", status: c.passed ? "ok" : "err", input: c.input, output: c.output, error: c.failureReason })),
    });
  },
  async policy() {
    await saveAll();
    state.data.policy = await api("/api/policy/check", {});
    const p = state.data.policy;
    log(`policy check: ${p.passed ? "passed" : "failed"} (${p.errors} error(s), ${p.warnings} warning(s))`);
    if (state.workspace === "build") state.bottom = "problems";
    else if (state.workspace === "guard") renderPage();
    markDiagnostics();
    renderBottom();
    renderStatus();
    toast(`Guardrails ${p.passed ? "passed" : "failed"} — ${p.checkedRules} rules`);
  },
  async deploy(force = false) {
    await saveAll();
    const res = await api("/api/deploy/pack", { targetId: project().deployTargets[0]?.id, force });
    state.deploy = res;
    log(`deploy ${res.targetId}: ${res.status}`);
    await refresh();
    showRun({
      kind: "deploy",
      title: `Release: ${res.targetId} — ${res.status}`,
      steps: res.gates.map((g) => ({ name: g.name, meta: g.passed ? (g.simulated ? "simulated" : "passed") : "blocked", status: g.passed ? "ok" : "err", input: { gate: g.name }, output: { detail: g.detail, bundle: res.files.length ? res.bundleDir : null, files: res.files } })),
    });
  },
};

const runSelected = guard(async () => {
  if (state.busy) return;
  state.busy = true;
  renderToolbar();
  try {
    await commands[state.runConfig]();
  } finally {
    state.busy = false;
    renderToolbar();
  }
});

function askJson(title, label, initial) {
  return dialog(title, (done) => {
    const input = h("textarea", { rows: 9, class: "mono", value: initial, spellcheck: "false" });
    const error = h("div", { class: "err small" });
    const submit = () => {
      try {
        const value = JSON.parse(input.value || "{}");
        localStorage.setItem("aide.input", input.value);
        done(value);
      } catch (err) {
        error.textContent = err.message;
      }
    };
    return {
      body: [h("label", { class: "field" }, h("span", {}, label), input), h("div", { class: "dim small" }, "This executes the agent's Python handlers on this machine."), error],
      actions: [button("Cancel", () => done(null)), button("Run", submit, "primary")],
      focus: input,
    };
  });
}

async function terminal(line) {
  const text = line.trim().replace(/^aide\s+/, "");
  if (!text) return;
  state.history.push(line);
  log(`$ aide ${text}`);
  const [cmd, sub, arg] = text.split(/\s+/);
  if (cmd === "clear") {
    state.log = [];
    renderBottom();
  } else if (cmd === "eval") await commands.eval(text.match(/--suite\s+(\S+)/)?.[1]);
  else if (cmd === "policy") await commands.policy();
  else if (cmd === "flow") await commands.flow(arg ?? state.flowId);
  else if (cmd === "deploy") await commands.deploy(text.includes("--force"));
  else if (cmd === "agent") await commands.agent();
  else if (cmd === "models") await testModels();
  else if (cmd === "connect") await checkConnections();
  else if (cmd === "validate") {
    await refresh();
    const v = state.data.validation;
    log(`validated ${v.checkedFiles} file(s): ${v.valid ? "OK" : "FAILED"}`, ...v.issues.map((i) => `  ${i.file}: ${i.message}`));
  } else if (cmd === "help") {
    log("validate · eval run [--suite id] · policy check · flow run <id> · agent run · deploy pack [--force] · models test · connect check · clear");
  } else log(`Not an aide command: ${cmd}. This terminal only runs aide commands — type help.`);
}

// ---------------------------------------------------------------- context menus

const contextMenu = (e, items) => {
  e.preventDefault();
  e.stopPropagation();
  popupMenu(e.clientX, e.clientY, items);
};
const copyText = (text) => navigator.clipboard.writeText(text).then(() => toast("Copied"), () => toast("Clipboard is not available", "err"));

async function runContextGit(action, filePath) {
  const status = await api("/api/git/panel", { action: "status" });
  if (action === "fileHistory") {
    const res = await api("/api/git/panel", { action: "fileHistory", file: filePath });
    const rows = res.history ?? [];
    await dialog(`Git History — ${filePath}`, (done) => ({
      body: rows.length
        ? h("div", { class: "stack", style: "gap:6px;max-height:55vh;overflow:auto;" }, rows.map(([hash, author, when, msg]) =>
            h("div", { class: "row", style: "gap:10px;font-size:12px;border-bottom:1px solid var(--border);padding:4px 0;" },
              h("code", {}, hash),
              h("span", { style: "flex:1;" }, msg),
              h("span", { class: "dim" }, `${author} · ${when}`)
            )
          ))
        : h("div", { class: "dim small" }, "No commits yet for this file."),
      actions: button("Close", () => done(true), "primary"),
    }));
    return;
  }
  if (action === "diff") {
    const res = await api("/api/git/panel", { action: "diff", file: filePath, revision: status.revision });
    await dialog(`Git Diff — ${filePath}`, (done) => ({
      body: h("pre", { style: "max-height:60vh;overflow:auto;font-size:12px;margin:0;" }, res.diff || "No unstaged changes."),
      actions: button("Close", () => done(true), "primary"),
    }));
    return;
  }
  if (action === "restore") {
    const ok = await confirmDialog("Discard Git Changes", `Revert "${filePath}" back to HEAD? Uncommitted edits will be lost.`, "Discard");
    if (!ok) return;
  }
  await api("/api/git/panel", { action, file: filePath, revision: status.revision });
  toast(`Git ${action}: ${filePath}`);
  await refresh();
}

function entryMenu(node) {
  const p = project();
  const items = [];
  if (!node) {
    return [
      ["New file…", () => newEntry("newFile")],
      ["New folder…", () => newEntry("newFolder")],
      ["New from algorithm…", () => newFromAlgorithm()],
      "-",
      ["Git: Changes & History…", () => showGit("Changes and history")],
      ["Git: Commit…", () => showGit("Commit…")],
      ["Git: Pull", () => showGit("Pull")],
      ["Git: Push", () => showGit("Push")],
      "-",
      ["Open in Terminal", () => { state.bottom = "terminal"; renderBottom(); }],
      ["Validate Project", guard(() => terminal("validate"))],
      ["Check Policies", guard(() => commands.policy())],
      ["Open Coworker & Hub", () => go("coworker")],
      ["Open Agentic Factory Control Tower", () => go("factory")],
      "-",
      ["Collapse all", () => { state.expanded.clear(); renderLeft(); }],
      ["Reload from disk", guard(refresh)],
    ];
  }
  if (node.type === "file") {
    items.push(["Open", guard(() => openFile(node.path))]);
    const agent = p.manifest.agents.find((a) => a.entry === node.path);
    const flowSpec = p.flows.find((x) => x.filePath === node.path);
    const suite = p.evals.find((x) => x.filePath === node.path);
    if (agent) items.push(["Run agent", guard(() => { state.agentId = agent.id; return commands.agent(); })], ["Show agent graph", () => { state.agentId = agent.id; openView(GRAPH); }], ["Export Agent to BPMN 2.0…", guard(async () => { const r = await api("/api/bpmn/convert", { mode: "agent", id: agent.id }); toast(`Exported ${r.outPath}`); await refresh(); await editProcess(r.outPath); })]);
    if (flowSpec) items.push(["Run flow", guard(() => commands.flow(flowSpec.id))], ["Show flow canvas", () => { state.flowId = flowSpec.id; openView(FLOW); }], ["Export Flow to BPMN 2.0…", guard(async () => { const r = await api("/api/bpmn/convert", { mode: "flow", id: flowSpec.id }); toast(`Exported ${r.outPath}`); await refresh(); await editProcess(r.outPath); })]);
    if (node.path.endsWith(".bpmn")) items.push(["Open BPMN Editor", guard(() => editProcess(node.path))], ["Convert BPMN to Flow YAML…", guard(async () => { const r = await api("/api/bpmn/convert", { mode: "import", filePath: node.path }); toast(`Created ${r.outPath}`); await refresh(); await openFile(r.outPath); })]);
    if (suite) items.push(["Run this eval suite", guard(() => commands.eval(suite.id))]);
    items.push("-");
  }
  if (node.type === "file" && /\.(py|rs)$/.test(node.path)) items.push(["Run file", () => commands.file(node.path)], "-");
  if (node.type === "dir") items.push(["New from algorithm…", () => newFromAlgorithm(node.path)], "-");
  items.push(["New file…", () => newEntry("newFile")], ["New folder…", () => newEntry("newFolder")], "-", ["Rename…", renameEntry, "F2"]);
  if (node.type === "file") items.push(["Duplicate…", duplicateEntry]);
  items.push(
    ["Copy relative path", () => copyText(node.path)],
    ["Copy absolute path", () => copyText(absolutePath(node.path))],
    ["Copy name", () => copyText(node.name)],
    "-",
    ["Git: Open Panel", () => showGit("Changes and history")],
    ["Git: Diff Changes", guard(() => runContextGit("diff", node.path))],
    ["Git: Stage File", guard(() => runContextGit("stage", node.path))],
    ["Git: Unstage File", guard(() => runContextGit("unstage", node.path))],
    ["Git: File History", guard(() => runContextGit("fileHistory", node.path))],
    ["Git: Discard Changes…", guard(() => runContextGit("restore", node.path))],
    "-",
    ["Open in Terminal", () => { state.bottom = "terminal"; renderBottom(); }],
    ["Validate Project", guard(() => terminal("validate"))],
    ["Check Policies", guard(() => commands.policy())],
    "-",
    ["Delete…", deleteEntry, "Del"]
  );
  return items;
}

const duplicateEntry = guard(async () => {
  const entry = state.selected;
  if (!entry || entry.type !== "file") return;
  const suggestion = entry.path.replace(/(\.[^./]+)?$/, "-copy$1");
  const path = await ask("Duplicate", "Path of the copy", suggestion);
  if (!path) return;
  const { content } = await api(`/api/file?path=${encodeURIComponent(entry.path)}`);
  await api("/api/fs", { op: "newFile", path });
  await api("/api/file", { path, content }, "PUT");
  await refresh();
  await openFile(path);
});

async function closeMany(tabs) {
  for (const tab of tabs) await closeTab(tab);
}

function tabMenu(tab) {
  const items = [["Close", () => closeTab(tab), "Alt+W"], ["Close others", () => closeMany(state.tabs.filter((t) => t !== tab))], ["Close all", () => closeMany([...state.tabs])]];
  items.push("-", ["Save", guard(() => save(tab)), "Ctrl+S"], ["Copy relative path", () => copyText(tab)], ["Copy absolute path", () => copyText(absolutePath(tab))], ["Reveal in Project", () => reveal(tab)]);
  return items;
}

function reveal(path) {
  const parts = path.split("/");
  parts.slice(0, -1).forEach((_, i) => state.expanded.add(parts.slice(0, i + 1).join("/")));
  state.selected = { path, name: parts.at(-1), type: "file" };
  state.left = true;
  renderLeft();
  renderRail();
  $("left-window").querySelector(".tree-row.on")?.scrollIntoView({ block: "nearest" });
}

function stepMenu(step, index) {
  const items = [["Show input and output", () => { state.step = index; renderBottom(); }], "-", ["Copy input", () => copyText(JSON.stringify(step.input, null, 2))], ["Copy output", () => copyText(JSON.stringify(step.output ?? step.error ?? null, null, 2))]];
  const node = step.nodeId && state.run.kind === "agent" ? graph()?.nodes.find((n) => n.id === step.nodeId) : null;
  if (node) items.push("-", ["Go to code", guard(() => openFile(graph().entryFile, node.line))]);
  return items;
}

async function editNode(g, id) {
  const node = g.nodes.find((n) => n.id === id);
  const label = await ask("Rename node", "Label", node.label);
  if (!label) return;
  const next = structuredClone(g);
  next.nodes.find((n) => n.id === id).label = label;
  await saveGraph(next);
}

// ---------------------------------------------------------------- canvas

async function saveGraph(next) {
  const entry = next.entryFile;
  if (dirty(entry)) await save(entry);
  const res = await api("/api/graph", next, "PUT");
  state.data.project = res.project;
  await refresh();
}

function drawCanvas() {
  const host = $("view-canvas");
  if (state.workspace !== "build" || state.view === "code") return;
  const path = (state.run?.steps ?? []).filter((s) => s.nodeId);
  const ran = new Map(path.map((s, i) => [s.nodeId, { ...s, index: i }]));
  const replay = state.replay ?? null;
  const look = (runState, id) => {
    const step = runState.get(id);
    if (!step || (replay !== null && step.index > replay)) return "";
    if (replay !== null && step.index === replay) return "running";
    return step.status === "ok" ? "ran" : "failed";
  };
  // The link the data is travelling through right now.
  const moving = (e) => replay > 0 && e.from === path[replay - 1]?.nodeId && e.to === path[replay]?.nodeId;
  const pick = (id) => {
    const step = ran.get(id);
    if (!step) return false;
    state.step = step.index;
    state.bottom = "run";
    renderBottom();
    return true;
  };
  if (state.canvas === "flow") {
    const f = flow();
    if (!f) return host.replaceChildren(h("div", { class: "view empty dim" }, "No flows in flows/"));
    const runState = state.run?.kind === "flow" ? ran : new Map();
    renderCanvas(
      host,
      {
        key: `flow:${f.id}`,
        editable: false,
        nodes: f.nodes.map((n, i) => ({ id: n.id, label: n.label, sub: n.action ?? n.expression ?? n.type, kind: n.type, x: (n.position?.x ?? i * 200) * 1.3, y: (n.position?.y ?? 90) * 1.3, state: look(runState, n.id) })),
        edges: f.edges.map((e) => ({ from: e.from, to: e.to, label: e.condition, error: e.onError, active: moving(e) })),
        busy: state.running,
      },
      {
        open: (n) => pick(n.id) || openFile(f.filePath),
        menu: (e, target) => {
          const items = target.node
            ? [["Show input and output", () => pick(target.node.id) || toast("Run the flow first")], ["Edit YAML", guard(() => openFile(f.filePath))]]
            : [["Run flow", guard(() => commands.flow(f.id))], ["Edit YAML", guard(() => openFile(f.filePath))], ...(target.fit ? [["Fit to screen", target.fit]] : [])];
          contextMenu(e, items);
        },
        edit: guard(() => openBeside(f.filePath)),
        toolbar: [button([icon("play", 12), "Run flow"], guard(() => commands.flow(f.id)))],
      }
    );
    return;
  }

  const g = graph();
  if (!g) return host.replaceChildren(h("div", { class: "view empty dim" }, "No agent in aide.yaml"));
  const failures = state.evalRun?.failuresByNode ?? {};
  const runState = state.run?.kind === "agent" ? ran : new Map();
  const copy = () => structuredClone(g);
  renderCanvas(
    host,
    {
      key: `graph:${g.agentId}`,
      editable: true,
      nodes: g.nodes.map((n) => ({
        id: n.id,
        label: n.label,
        sub: failures[n.id] ? `${failures[n.id]} eval failure(s)` : `${n.handler}() · line ${n.line}`,
        kind: n.kind,
        x: n.position.x,
        y: n.position.y,
        state: replay === null && failures[n.id] ? "failed" : look(runState, n.id),
      })),
      edges: g.edges.map((e) => ({ from: e.from, to: e.to, label: e.condition, active: moving(e) })),
      busy: state.running,
    },
    {
      open: guard(async (n) => {
        if (state.run?.kind === "agent") pick(n.id);
        if (state.view === "split") await openFile(g.entryFile, g.nodes.find((x) => x.id === n.id).line);
      }),
      edit: guard((n) => openBeside(g.entryFile, g.nodes.find((x) => x.id === n.id).line)),
      drop: guard((kind, x, y) => addNode({ kind, x, y })),
      menu: (e, target) => {
        const drop = (match) => guard(async () => {
          const next = copy();
          next.edges = next.edges.filter((x) => !match(x));
          await saveGraph(next);
        });
        if (target.node) {
          const id = target.node.id;
          const line = g.nodes.find((n) => n.id === id).line;
          contextMenu(e, [
            ["Go to code", guard(() => openBeside(g.entryFile, line))],
            ["Rename…", guard(() => editNode(g, id))],
            ["Copy node id", () => copyText(id)],
            "-",
            ["Disconnect all links", drop((x) => x.from === id || x.to === id)],
          ]);
        } else if (target.edge) {
          contextMenu(e, [["Remove connection", drop((x) => x.from === target.edge.from && x.to === target.edge.to), "Del"]]);
        } else {
          contextMenu(e, [["Add block…", guard(() => addNode())], ["Run agent", guard(() => commands.agent())], ["Open code", guard(() => openBeside(g.entryFile))], "-", ...(target.fit ? [["Fit to screen", target.fit]] : [])]);
        }
      },
      move: guard(async (n, x, y) => {
        const next = copy();
        next.nodes.find((i) => i.id === n.id).position = { x, y };
        await saveGraph(next);
      }),
      connect: guard(async (from, to) => {
        if (g.edges.some((e) => e.from === from && e.to === to)) return;
        const next = copy();
        next.edges.push({ from, to });
        await saveGraph(next);
        toast(`Connected ${from} → ${to}`);
      }),
      disconnect: guard(async (edge) => {
        const next = copy();
        next.edges = next.edges.filter((e) => !(e.from === edge.from && e.to === edge.to));
        await saveGraph(next);
        toast(`Removed ${edge.from} → ${edge.to}`);
      }),
      toolbar: [
        button([icon("plus", 12), "Add block"], guard(() => addNode())),
        ...(state.view === "split" ? [] : [button([icon("play", 12), "Run agent"], guard(() => commands.agent()))]),
      ],
    }
  );
}

/** Shows code next to the canvas. */
async function openBeside(path, line) {
  state.view = "split";
  await openFile(path, line);
}

async function addNode(preset = {}) {
  const g = graph();
  if (!g) return toast("This project has no agent yet", "err");
  const result = await dialog("Add block", (done) => {
    const label = h("input", { placeholder: "e.g. Human Review", value: preset.kind ? KINDS[preset.kind].label : "" });
    const groups = ["Control", "Agents", "Data", "Safety"];
    const kind = h(
      "select",
      {},
      groups.map((grp) =>
        h(
          "optgroup",
          { label: grp },
          Object.entries(KINDS)
            .filter(([, meta]) => meta.group === grp)
            .map(([k, meta]) => h("option", { value: k, selected: k === preset.kind }, meta.label))
        )
      )
    );
    const from = h("select", {}, [h("option", { value: "" }, "(not connected)"), ...g.nodes.map((n, i) => h("option", { value: n.id, selected: i === g.nodes.length - 1 }, n.label))]);
    const submit = () => done({ label: label.value.trim() || "New node", kind: kind.value, from: from.value });
    label.addEventListener("keydown", (e) => e.key === "Enter" && submit());
    return {
      body: [["Name", label], ["Kind", kind], ["Connect from", from]].map(([t, el]) => h("label", { class: "field" }, h("span", {}, t), el)),
      actions: [button("Cancel", () => done(null)), button("Add block", submit, "primary")],
      focus: label,
    };
  });
  if (!result) return;
  const next = structuredClone(g);
  const base = result.label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "node";
  let id = base;
  for (let i = 2; next.nodes.some((n) => n.id === id); i++) id = `${base}_${i}`;
  const last = next.nodes[next.nodes.length - 1];
  next.nodes.push({ id, label: result.label, kind: result.kind, handler: id, line: 0, position: { x: preset.x ?? (last?.position.x ?? 0) + 270, y: preset.y ?? last?.position.y ?? 100 } });
  if (result.from) next.edges.push({ from: result.from, to: id });
  await saveGraph(next);
  toast(`Added ${result.label}`);
}

// ---------------------------------------------------------------- project tree

// Folders are recognised by name (any case, singular or plural), so a project without a template
// gets the same icons as one made from a template the moment a folder like "agents" is created.
const FOLDER_ROLES = {
  agents: ["robot", "#3a9d5d"], agent: ["robot", "#3a9d5d"],
  contracts: ["diamond", "#7b61d9"], contract: ["diamond", "#7b61d9"], schemas: ["diamond", "#7b61d9"],
  evals: ["flask", "#d9762b"], eval: ["flask", "#d9762b"], tests: ["flask", "#d9762b"], test: ["flask", "#d9762b"],
  flows: ["loop", "#b88a1e"], flow: ["loop", "#b88a1e"], workflows: ["loop", "#b88a1e"],
  policies: ["shield", "#c94b4b"], policy: ["shield", "#c94b4b"], guardrails: ["shield", "#c94b4b"],
  deploy: ["rocket", "#2e86c1"], deployment: ["rocket", "#2e86c1"], release: ["rocket", "#2e86c1"],
  discovery: ["globe", "#2e86c1"],
  hooks: ["bolt", "#c0508a"], hook: ["bolt", "#c0508a"],
  data: ["database", "#2f855a"], datasets: ["database", "#2f855a"], dataset: ["database", "#2f855a"],
  notebooks: ["doc", "#e0731b"], notebook: ["doc", "#e0731b"],
  src: ["code", "#3572a5"], lib: ["code", "#3572a5"], scripts: ["terminal", "#6b7280"],
  models: ["models", "#7b61d9"], model: ["models", "#7b61d9"], prompts: ["sparkles", "#b88a1e"], tools: ["wrench", "#2e86c1"],
  docs: ["doc", "#6b7280"], doc: ["doc", "#6b7280"],
};
const folderRole = (name) => FOLDER_ROLES[name.toLowerCase()] ?? null;

const FILE_BADGES = { rs: ["RS", "#b7410e"], toml: ["T", "#7a6a58"], csv: ["CSV", "#2f855a"], ipynb: ["NB", "#e0731b"], py: ["PY", "#3572a5"], ts: ["TS", "#3178c6"], js: ["JS", "#b8a038"], yaml: ["Y", "#a8456b"], yml: ["Y", "#a8456b"], json: ["{}", "#8a6d3b"], jsonl: ["{}", "#8a6d3b"], md: ["M", "#4a7a8c"] };

function treeRows(nodes, depth) {
  return nodes.flatMap((node) => {
    const open = state.expanded.has(node.path);
    const [text, color] = FILE_BADGES[node.name.split(".").pop()] ?? ["·", "#6b7280"];
    const row = h(
      "div",
      {
        class: `tree-row ${state.selected?.path === node.path ? "on" : ""}`,
        style: `padding-left:${depth * 14 + 4}px`,
        title: node.path,
        role: "treeitem",
        tabindex: "0",
        onclick: guard(async () => {
          state.selected = node;
          if (node.type === "dir") state.expanded[open ? "delete" : "add"](node.path);
          else if (node.path.endsWith(".bpmn")) await editProcess(node.path);
          else await openFile(node.path);
          renderLeft();
        }),
        onkeydown: (e) => e.key === "Enter" && e.currentTarget.click(),
        oncontextmenu: (e) => {
          e.preventDefault();
          e.stopPropagation();
          state.selected = node;
          renderLeft();
          popupMenu(e.clientX, e.clientY, entryMenu(node));
        },
      },
      h("span", { class: "twisty" }, node.type === "dir" ? icon(open ? "chevronDown" : "chevron", 12) : ""),
      node.type === "dir" ? h("span", { class: `ficon ${folderRole(node.name) ? "" : "dim"}`, style: folderRole(node.name) ? `color:${folderRole(node.name)[1]}` : "" }, icon(folderRole(node.name)?.[0] ?? "project", 15)) : h("span", { class: "ficon", style: `background:${color};color:#fff` }, text),
      h("span", { class: "name" }, node.name),
      dirty(node.path) ? h("span", { class: "warn" }, "●") : null
    );
    return [row, ...(node.type === "dir" && open ? treeRows(node.children ?? [], depth + 1) : [])];
  });
}

const baseDir = () => {
  const s = state.selected;
  if (!s) return "";
  if (s.type === "dir") return `${s.path}/`;
  return s.path.includes("/") ? s.path.slice(0, s.path.lastIndexOf("/") + 1) : "";
};

const newEntry = guard(async (op) => {
  const path = await ask(op === "newFile" ? "New file" : "New folder", "Path inside the project", baseDir());
  if (!path) return;
  await api("/api/fs", { op, path });
  state.expanded.add(path.split("/").slice(0, -1).join("/"));
  await refresh();
  if (op === "newFile") await openFile(path);
});

const renameEntry = guard(async () => {
  const entry = state.selected;
  if (!entry) return;
  const to = await ask("Rename", "New path", entry.path);
  if (!to || to === entry.path) return;
  await saveAll();
  await api("/api/fs", { op: "rename", path: entry.path, to });
  await dropTabs(entry.path);
  state.selected = null;
  await refresh();
});

const deleteEntry = guard(async () => {
  const entry = state.selected;
  if (!entry) return;
  const what = entry.type === "dir" ? `the folder ${entry.path} and everything in it` : entry.path;
  if (!(await confirmDialog("Delete", `Permanently delete ${what}? This cannot be undone.`, "Delete"))) return;
  await api("/api/fs", { op: "delete", path: entry.path });
  await dropTabs(entry.path);
  state.selected = null;
  await refresh();
});

async function dropTabs(path) {
  for (const tab of [...state.tabs]) {
    if (tab !== path && !tab.startsWith(`${path}/`)) continue;
    const file = state.files.get(tab);
    if (file) file.saved = file.model.getValue();
    await closeTab(tab);
  }
}

// ---------------------------------------------------------------- algorithms and toolchain

const newFromAlgorithm = guard(async (folder = "src") => {
  const { snippets } = await api("/api/snippets");
  const id = await dialog(`New from algorithm in ${folder || "the project root"}/`, (done) => ({
    body: h("div", { class: "snippet-list" }, [...new Set(snippets.map((x) => x.category))].map((category) => [
      h("div", { class: "section" }, category),
      snippets.filter((x) => x.category === category).map((x) =>
        h("button", { class: "item", onclick: () => done(x.id) }, icon(x.file.endsWith(".rs") ? "code" : "sparkles"), h("span", { class: "name" }, x.name), h("span", { class: "dim small" }, x.requires.join(", ") || "no dependencies"))),
    ])),
    actions: [button("Cancel", () => done(null))],
  }));
  if (!id) return;
  const { path } = await api("/api/snippets/add", { id, folder });
  await refresh();
  await openFile(path);
  const needs = snippets.find((x) => x.id === id).requires;
  toast(needs.length ? `Created ${path}. Needs ${needs.join(", ")}: Tools → Toolchain.` : `Created ${path}`);
});

const showToolchain = guard(async () => {
  const { tools } = await api("/api/toolchain");
  const setup = await dialog("Toolchain — Python and Rust", (done) => ({
    body: h("div", { class: "snippet-list" }, ["python", "rust"].map((language) => [
      h("div", { class: "section" }, language),
      tools.filter((t) => t.language === language).map((t) =>
        h("div", { class: "item", title: t.path ?? "" }, h("span", { class: t.version ? "ok" : t.required ? "err" : "dim" }, t.version ? "✓" : t.required ? "✗" : "–"), h("span", { class: "name" }, t.label), h("span", { class: "dim small" }, t.version ?? t.hint))),
    ])),
    actions: [button("Close", () => done(null)), button("Set up Python environment", () => done(true), "primary")],
  }));
  if (!setup) return;
  if (!(await confirmDialog("Set up Python environment", "This creates .venv in the project and downloads the packages in requirements.txt from the internet.", "Create and install", "primary"))) return;
  toast("Installing… this can take several minutes");
  showConsole(await api("/api/toolchain/setup", {}));
});

// ---------------------------------------------------------------- left window

const kv = (k, v, cls = "") => h("div", { class: "kv small" }, h("span", {}, k), h("span", { class: cls || "dim" }, v));
const group = (...children) => h("div", { class: "group" }, children);

function buildSide() {
  const p = project();
  const item = (on, chip, name, meta, onclick) => h("button", { class: `item ${on ? "on" : ""}`, onclick }, chip, h("span", { class: "name" }, name), h("span", { class: "dim small" }, meta));
  const parts = [];
  if (state.view !== "code") {
    parts.push(
      h("div", { class: "section" }, "Canvases"),
      ...p.graphs.map((g) => item(state.canvas === "graph" && graph()?.agentId === g.agentId, icon("robot"), g.agentId, `${g.nodes.length}`, () => { state.agentId = g.agentId; openView(GRAPH); })),
      ...p.flows.map((f) => item(state.canvas === "flow" && flow()?.id === f.id, icon("loop"), f.name, `${f.nodes.length}`, () => { state.flowId = f.id; openView(FLOW); }))
    );
  }
  if (state.view === "visual" && state.canvas === "graph") {
    parts.push(
      h("div", { class: "section" }, "Blocks — drag onto the canvas"),
      ...["router", "tool", "model", "memory", "human_in_loop"].map((kind) =>
        h("button", { class: "block", draggable: "true", ondragstart: (e) => e.dataTransfer.setData("aide/kind", kind), onclick: guard(() => addNode({ kind })) }, kindChip(kind), KINDS[kind].label)
      )
    );
  }
  // The project folder is the root of the tree, like in a traditional IDE.
  const rootOpen = state.rootOpen !== false;
  const root = h(
    "div",
    {
      class: `tree-row root ${state.selected === null ? "on" : ""}`,
      title: p.rootDir ?? p.manifest.name,
      role: "treeitem",
      tabindex: "0",
      onclick: () => {
        state.selected = null;
        state.rootOpen = !rootOpen;
        renderLeft();
      },
      onkeydown: (e) => e.key === "Enter" && e.currentTarget.click(),
      oncontextmenu: (e) => {
        e.preventDefault();
        e.stopPropagation();
        popupMenu(e.clientX, e.clientY, entryMenu(null));
      },
    },
    h("span", { class: "twisty" }, icon(rootOpen ? "chevronDown" : "chevron", 12)),
    h("span", { class: "ficon dim" }, icon("project", 15)),
    h("span", { class: "name" }, p.manifest.name)
  );
  parts.push(h("div", { class: "tree", role: "tree" }, root, ...(rootOpen ? treeRows(state.tree, 1) : [])));
  return parts;
}

function renderLeft() {
  const host = $("left-window");
  const visible = state.left && state.workspace === "build";
  host.hidden = !visible;
  if (!visible) return;
  const scroll = host.querySelector(".tw-body")?.scrollTop ?? 0;
  const head = h("div", { class: "tw-head" }, h("span", { class: "tw-title" }, "Project"), h("div", { class: "tw-actions" }, tool("newFile", "New file", () => newEntry("newFile")), tool("newFolder", "New folder", () => newEntry("newFolder")), tool("rename", "Rename (F2)", renameEntry), tool("trash", "Delete", deleteEntry), tool("close", "Close panel (Alt+1)", () => toggle("left", true))));
  const body = h("div", { class: "tw-body", onclick: (e) => e.target === e.currentTarget && ((state.selected = null), renderLeft()), oncontextmenu: (e) => { state.selected = null; contextMenu(e, entryMenu(null)); } }, buildSide());
  host.replaceChildren(head, body);
  body.scrollTop = scroll;
}

function renderBuildBar() {
  const option = (value, iconName, label) => h("button", { class: state.view === value ? "on" : "", onclick: guard(() => setView(value)) }, icon(iconName, 13), label);
  const items = [
    h("div", { class: "segmented" }, option("visual", "eye", "Visual"), option("split", "split", "Split"), option("code", "code", "Code")),
    h("span", { class: "dim small", style: "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:96px;max-width:260px;" }, state.view === "code" ? (state.active || "No file open") : state.canvas === "flow" ? `Flow · ${flow()?.name ?? ""}` : `Agent · ${graph()?.agentId ?? "none"}`),
    h("span", { class: "spacer" }),
    ...(state.view !== "visual" && /\.(py|rs)$/.test(state.active ?? "") ? [
      /\.rs$/.test(state.active) ? button("Check crate", () => commands.check(state.active)) : null,
      button([icon("play", 12), isAgentFile(state.active) ? "Run agent" : "Run file"], () => commands.file(state.active), "primary"),
    ] : []),
    ...(state.view === "visual" ? [] : [button([icon("magic", 13), "Format"], formatCurrent, "", { title: "Format file (Shift+Alt+F)" }), button([icon("save", 13), "Save"], guard(() => save()))])
  ];
  $("build-bar").replaceChildren(...items.flat().filter(Boolean));
}

// ---------------------------------------------------------------- right window

async function testModels(id) {
  const models = (project().manifest.models ?? []).filter((m) => !id || m.id === id);
  for (const m of models) state.modelStatus.set(m.id, { pending: true });
  renderRight();
  await Promise.all(
    models.map(async (m) => {
      const res = await api("/api/models/test", { id: m.id }).catch((e) => ({ ok: false, detail: e.message }));
      state.modelStatus.set(m.id, res);
      log(`model ${m.id}: ${res.ok ? "OK" : "FAIL"} ${res.detail}`);
    })
  );
  renderRight();
}

async function checkConnections() {
  state.connections = "pending";
  renderRight();
  const { results } = await api("/api/connections", {});
  state.connections = results;
  results.forEach((r) => log(`connection ${r.id}: ${r.status} ${r.detail}`));
  renderRight();
}

const PRESETS = {
  "Ollama (local)": { provider: "local", endpoint: "http://127.0.0.1:11434/v1", apiKeyEnv: "" },
  "vLLM / LM Studio (local)": { provider: "local", endpoint: "http://127.0.0.1:8000/v1", apiKeyEnv: "" },
  "Anthropic": { provider: "anthropic", endpoint: "https://api.anthropic.com/v1", apiKeyEnv: "ANTHROPIC_API_KEY" },
  "OpenAI": { provider: "openai", endpoint: "https://api.openai.com/v1", apiKeyEnv: "OPENAI_API_KEY" },
  "Client gateway (OpenAI-compatible)": { provider: "client_endpoint", endpoint: "", apiKeyEnv: "" },
};

async function editModel(model) {
  const result = await dialog(model ? "Edit model" : "Add model", (done) => {
    const preset = h("select", {}, Object.keys(PRESETS).map((k) => h("option", { value: k }, k)));
    const id = h("input", { value: model?.id ?? "local-model" });
    const endpoint = h("input", { value: model?.endpoint ?? PRESETS["Ollama (local)"].endpoint });
    const keyEnv = h("input", { value: model?.apiKeyEnv ?? "", placeholder: "e.g. ANTHROPIC_API_KEY" });
    const names = h("datalist", { id: "model-names" });
    const name = h("input", { value: model?.model ?? "", list: "model-names", placeholder: "model name" });
    let provider = model?.provider ?? "local";
    preset.addEventListener("change", () => {
      const p = PRESETS[preset.value];
      provider = p.provider;
      endpoint.value = p.endpoint;
      keyEnv.value = p.apiKeyEnv;
    });
    const error = h("div", { class: "err small" });
    const submit = () => {
      if (!id.value.trim() || !name.value.trim()) return (error.textContent = "Id and model name are required");
      done({ ...model, id: id.value.trim(), provider, model: name.value.trim(), endpoint: endpoint.value.trim() || undefined, apiKeyEnv: keyEnv.value.trim() || undefined });
    };
    const field = (label, el) => h("label", { class: "field" }, h("span", {}, label), el);
    return {
      body: [
        model ? null : field("Provider preset", preset),
        field("Id", id),
        field("Endpoint", endpoint),
        field("Model", name),
        names,
        field("API key environment variable (the key itself is never stored)", keyEnv),
        error,
      ],
      actions: [button("Cancel", () => done(null)), button("Save to aide.yaml", submit, "primary")],
      focus: id,
    };
  });
  if (!result) return;
  if (dirty("aide.yaml")) await save("aide.yaml");
  await api("/api/models", result, "PUT");
  state.modelId = result.id;
  await refresh();
  await testModels(result.id);
}

function modelsPanel() {
  const models = project().manifest.models ?? [];
  const network = project().manifest.network;
  return [
    group(h("div", { class: "small dim" }, `Network mode: ${network?.mode ?? "closed"}. Only loopback and allowed endpoints can be reached.`), h("div", { class: "row" }, button([icon("plus", 12), "Add model"], guard(() => editModel()), "primary"), button("Test all", guard(() => testModels())))),
    ...models.map((m) => {
      const s = state.modelStatus.get(m.id);
      return group(
        h("h4", {}, h("span", { class: `dot ${!s ? "" : s.pending ? "warn" : s.ok ? "ok" : "err"}` }), m.id),
        kv("Model", m.model),
        kv("Provider", m.provider),
        kv("Endpoint", m.endpoint ?? "default"),
        s && !s.pending ? h("div", { class: `small selectable ${s.ok ? "ok" : "err"}` }, s.ok ? `Connected · ${s.latencyMs} ms` : s.detail) : s ? h("div", { class: "small dim" }, "Testing…") : null,
        h("div", { class: "row" }, button("Test", guard(() => testModels(m.id))), button("Edit", guard(() => editModel(m))))
      );
    }),
  ];
}

function connectionsPanel() {
  const declared = [...(project().manifest.connectors ?? []).map((c) => [c.id, c.type, c.endpoint]), ...(project().manifest.tools ?? []).map((t) => [t.id, t.type, t.server])];
  const results = Array.isArray(state.connections) ? new Map(state.connections.map((r) => [r.id, r])) : new Map();
  const cls = { connected: "ok", unreachable: "err", blocked: "warn", unsupported: "" };
  return [
    group(h("div", { class: "row" }, button(state.connections === "pending" ? "Checking…" : "Check all", guard(checkConnections), "primary", { disabled: state.connections === "pending" }), button("Edit in aide.yaml", guard(() => openFile("aide.yaml"))))),
    ...declared.map(([id, type, endpoint]) => {
      const r = results.get(id);
      return group(h("h4", {}, h("span", { class: `dot ${r ? cls[r.status] : ""}` }), id, h("span", { class: "dim small" }, type)), h("div", { class: "small dim selectable" }, endpoint ?? "no endpoint"), r ? h("div", { class: `small selectable ${cls[r.status]}` }, `${r.status} — ${r.detail}`) : null);
    }),
  ];
}

async function refreshChatSessions() {
  try {
    const res = await api("/api/chat/sessions");
    state.chatSessions = res.sessions ?? [];
  } catch {
    state.chatSessions = [];
  }
}

async function loadChatTranscript(sessionId) {
  if (!sessionId) {
    state.chatSessionId = null;
    state.chat = [];
    renderRight();
    return;
  }
  const res = await api(`/api/chat/sessions/${encodeURIComponent(sessionId)}`);
  state.chatSessionId = sessionId;
  state.chat = (res.entries ?? []).map((e) => ({
    role: e.role,
    content: e.role === "tool" ? `✓ ${e.toolName ?? "tool"} ${JSON.stringify(e.toolArgs ?? {})}` : e.content,
  }));
  renderRight();
}

function attachImageFile(file) {
  if (!file || !file.type.startsWith("image/")) return;
  const reader = new FileReader();
  reader.onload = () => {
    const dataUrl = String(reader.result ?? "");
    const base64 = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
    state.chatImages.push({ name: file.name || "pasted-image.png", mimeType: file.type, dataBase64: base64 });
    renderRight();
  };
  reader.readAsDataURL(file);
}

const sendChat = guard(async (text) => {
  if ((!text.trim() && state.chatImages.length === 0) || state.chatBusy) return;
  const images = state.chatImages.slice();
  state.chatImages = [];
  const label = images.length ? `${text.trim()}${text.trim() ? "\n" : ""}[${images.map((i) => i.name).join(", ")}]` : text.trim();
  state.chat.push({ role: "user", content: label });
  const assistantMsg = { role: "assistant", content: "" };
  state.chat.push(assistantMsg);
  state.chatBusy = true;
  const ac = new AbortController();
  state.chatAbort = ac;
  renderRight();

  const steps = [];
  try {
    const res = await fetch("/api/chat/stream", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Aide-Token": sessionStorage.getItem("aide.token") ?? "",
      },
      body: JSON.stringify({
        message: text.trim(),
        sessionId: state.chatSessionId ?? undefined,
        modelId: state.modelId,
        useTools: state.useTools,
        images,
        activeFiles: state.active ? [state.active] : [],
      }),
      signal: ac.signal,
    });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const raw = line.slice(5).trim();
        if (!raw) continue;
        let ev;
        try { ev = JSON.parse(raw); } catch { continue; }
        if (ev.type === "session") {
          state.chatSessionId = ev.sessionId;
        } else if (ev.type === "tool") {
          const idx = state.chat.indexOf(assistantMsg);
          state.chat.splice(idx, 0, { role: "tool", content: `${ev.ok ? "✓" : "✗"} ${ev.name} ${JSON.stringify(ev.input)}` });
          steps.push({ name: ev.name, meta: `${ev.durationMs} ms`, status: ev.ok ? "ok" : "err", input: ev.input, output: ev.output });
          renderRight();
        } else if (ev.type === "delta") {
          assistantMsg.content += ev.text;
          renderRight();
        } else if (ev.type === "done") {
          if (!assistantMsg.content) assistantMsg.content = ev.answer || "(no response)";
          showRun({
            kind: "harness",
            title: `Assistant · ${ev.model} · ${ev.inputTokens} in / ${ev.outputTokens} out tokens · ${ev.sessionId}`,
            steps: steps.length ? steps : [{ name: "stream", meta: ev.transcriptPath, status: "ok", input: { sessionId: ev.sessionId }, output: assistantMsg.content }],
          });
          void refreshChatSessions();
        } else if (ev.type === "error") {
          state.chat.push({ role: "error", content: ev.message });
        }
      }
    }
  } catch (err) {
    if (err.name !== "AbortError") {
      state.chat.push({ role: "error", content: err.message });
    }
  } finally {
    if (!assistantMsg.content) {
      const idx = state.chat.indexOf(assistantMsg);
      if (idx >= 0) state.chat.splice(idx, 1);
    }
    state.chatBusy = false;
    state.chatAbort = null;
    renderRight();
  }
});

function assistantPanel() {
  const models = project().manifest.models ?? [];
  const filePicker = h("input", {
    type: "file",
    accept: "image/*",
    style: "display:none",
    onchange: (e) => {
      for (const f of e.target.files ?? []) attachImageFile(f);
      e.target.value = "";
    },
  });
  const input = h("textarea", {
    rows: 3,
    placeholder: "Ask about this project… Use #file:, #symbol:, #problems or paste an image (Enter to send)",
    value: state.draft ?? "",
    oninput: (e) => (state.draft = e.target.value),
    onpaste: (e) => {
      for (const item of e.clipboardData?.items ?? []) {
        if (item.type?.startsWith("image/")) {
          const f = item.getAsFile();
          if (f) attachImageFile(f);
        }
      }
    },
    onkeydown: (e) => {
      if (e.key !== "Enter" || e.shiftKey) return;
      e.preventDefault();
      const text = input.value;
      state.draft = "";
      sendChat(text);
    },
  });
  const sessionBar = h(
    "div",
    { class: "row small", style: "padding:4px 8px;border-bottom:1px solid var(--border);gap:6px;" },
    h(
      "select",
      {
        style: "flex:1;min-width:0;",
        title: "Saved chat sessions (.aide/runs/chat/)",
        onfocus: () => void refreshChatSessions().then(renderRight),
        onchange: (e) => void loadChatTranscript(e.target.value),
      },
      [
        h("option", { value: "", selected: !state.chatSessionId }, state.chatSessionId ? "New chat…" : "Current session (new)"),
        ...state.chatSessions.map((s) =>
          h("option", { value: s.sessionId, selected: s.sessionId === state.chatSessionId }, `${s.sessionId.slice(5, 19)} · ${s.preview.slice(0, 36)}`)
        ),
      ]
    ),
    button("New", () => { state.chatSessionId = null; state.chat = []; state.chatImages = []; renderRight(); }, "")
  );
  const imageChips = state.chatImages.length
    ? h(
        "div",
        { class: "row small", style: "flex-wrap:wrap;gap:4px;margin-bottom:4px;" },
        state.chatImages.map((img, i) =>
          h(
            "span",
            { class: "chip" },
            img.name,
            " ",
            h("a", { href: "#", onclick: (e) => { e.preventDefault(); state.chatImages.splice(i, 1); renderRight(); } }, "×")
          )
        )
      )
    : null;
  const logEl = h(
    "div",
    { class: "chat-log" },
    state.chat.length
      ? state.chat.map((m) =>
          m.role === "error"
            ? h(
                "div",
                { class: "msg error" },
                h("div", {}, m.content),
                /(ENOTFOUND|ECONNREFUSED|fetch failed|not reachable|HTTP 502|No models)/i.test(m.content)
                  ? h(
                      "div",
                      { class: "row small", style: "margin-top:6px;gap:6px;" },
                      h("span", { class: "dim" }, "The configured model endpoint could not be reached."),
                      button("Open Models", () => { state.right = "models"; renderRight(); }, "primary")
                    )
                  : null
              )
            : h("div", { class: `msg ${m.role}` }, m.content || (state.chatBusy && m.role === "assistant" ? "…" : ""))
        )
      : h("div", { class: "dim small" }, "Streaming AI Assistant with #file, #symbol, #problems, multimodal images, and transcripts saved to .aide/runs/chat/."),
    state.chatBusy && !state.chat[state.chat.length - 1]?.content ? h("div", { class: "msg tool" }, "Streaming…") : null
  );
  requestAnimationFrame(() => (logEl.scrollTop = logEl.scrollHeight));
  return h(
    "div",
    { class: "chat" },
    sessionBar,
    logEl,
    h(
      "div",
      { class: "composer" },
      filePicker,
      imageChips,
      input,
      h(
        "div",
        { class: "row" },
        h(
          "select",
          {
            onchange: (e) => {
              state.modelId = e.target.value;
              const name = state.data?.project?.manifest?.name;
              if (name) localStorage.setItem(`aide.model.${name}`, state.modelId);
              renderStatus();
            },
            title: "Model",
          },
          models.map((m) => h("option", { value: m.id, selected: m.id === state.modelId }, `${m.id} · ${m.model}`))
        ),
        h("label", { class: "row small", title: "Needs a model with tool-calling support" }, h("input", { type: "checkbox", checked: state.useTools, onchange: (e) => (state.useTools = e.target.checked) }), "Tools"),
        button("Img", () => filePicker.click(), "", { title: "Attach image (multimodal)" }),
        button("Mic", () => {
          const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
          if (!SR) return toast("Voice input unavailable in this browser runtime", "err");
          const rec = new SR();
          rec.lang = navigator.language || "en-US";
          rec.interimResults = false;
          rec.onresult = (ev) => {
            const spoken = ev.results?.[0]?.[0]?.transcript ?? "";
            if (spoken) {
              state.draft = `${state.draft ?? ""}${state.draft ? " " : ""}${spoken}`;
              renderRight();
            }
          };
          rec.onerror = () => toast("Voice capture cancelled");
          rec.start();
          toast("Listening… speak now");
        }, "", { title: "Voice input (F10)" }),
        button("Preview", () => {
          const urlInput = h("input", { value: "http://127.0.0.1:3000", style: "flex:1;" });
          const selectorInput = h("input", { placeholder: "CSS selector or #element note (e.g. button.submit)", style: "flex:1;" });
          const frame = h("iframe", { src: "about:blank", sandbox: "allow-scripts allow-same-origin", style: "width:100%;height:340px;border:1px solid var(--border);border-radius:6px;background:#fff;" });
          dialog("Built-in Browser Preview (F10)", [
            h("div", { class: "row", style: "gap:6px;margin-bottom:8px;" }, urlInput, button("Load", () => { frame.src = urlInput.value.trim(); }, "primary")),
            frame,
            h("div", { class: "row", style: "gap:6px;margin-top:8px;" }, selectorInput, button("Inject #element → Chat", () => {
              const sel = selectorInput.value.trim() || "body";
              state.draft = `${state.draft ?? ""}${state.draft ? " " : ""}#element:${sel} (${urlInput.value.trim()}) `;
              dismissOverlay();
              renderRight();
              toast(`Injected #element:${sel} into chat`);
            }, "primary")),
          ]);
        }, "", { title: "Browser preview & element picker (F10)" }),
        h("span", { class: "spacer" }),
        state.chatBusy
          ? button("Stop", () => state.chatAbort?.abort(), "")
          : button("Send", () => { const text = input.value; state.draft = ""; sendChat(text); }, "primary", { disabled: models.length === 0 })
      )
    )
  );
}

function renderRight() {
  const host = $("right-window");
  host.hidden = !state.right;
  if (!state.right) return;
  const names = { assistant: "AI Assistant", models: "Models", connections: "Connections" };
  const actions = [
    state.right === "assistant" ? tool("clear", "Clear conversation", () => { state.chat = []; renderRight(); }) : null,
    tool("close", "Close panel (Alt+3)", () => toggle("right", state.right)),
  ];
  const body = state.right === "assistant" ? assistantPanel() : state.right === "models" ? modelsPanel() : connectionsPanel();
  const typing = document.activeElement?.closest?.(".composer textarea");
  host.replaceChildren(h("div", { class: "tw-head" }, h("span", { class: "tw-title" }, names[state.right]), h("div", { class: "tw-actions" }, actions)), h("div", { class: "tw-body" }, body));
  if (typing) host.querySelector(".composer textarea")?.focus();
}

// ---------------------------------------------------------------- bottom window

function column(label, value) {
  return h(
    "div",
    { class: "run-col" },
    h("div", { class: "col-head" }, label, tool("copy", `Copy ${label.toLowerCase()}`, () => navigator.clipboard.writeText(JSON.stringify(value, null, 2)).then(() => toast("Copied")))),
    h("div", { class: "col-body json" }, value === undefined || value === null ? h("span", { class: "dim" }, "—") : jsonTree(value))
  );
}

function runView() {
  const run = state.run;
  if (!run) return h("div", { class: "pad dim" }, "Press ▶ to run something. Each step's input and output shows up here.");
  if (run.kind === "text") {
    return h("div", { class: "console" }, h("pre", {}, run.out || (run.err ? "" : "(no output)")), run.err ? h("pre", { class: run.status === "ok" ? "dim" : "err" }, run.err) : null);
  }
  const step = run.steps[state.step] ?? run.steps[0];
  const output = step?.error ? { error: step.error, ...(step.output ? { output: step.output } : {}) } : step?.output;
  return h(
    "div",
    { class: "run-grid" },
    h(
      "div",
      { class: "run-col" },
      h("div", { class: "col-head", title: run.title }, `Steps (${run.steps.length})`),
      h("div", { class: "col-body" }, run.steps.map((s, i) => h("button", { class: `step ${i === state.step ? "on" : ""}`, title: `${s.name} — ${s.meta}`, oncontextmenu: (e) => contextMenu(e, stepMenu(s, i)), onclick: () => { state.step = i; renderBottom(); } }, h("span", { class: `dot ${s.status}` }), h("span", { class: "name" }, s.name), h("span", { class: "dim small" }, s.meta.split(" · ").pop()))))
    ),
    column("Input", step?.input),
    column("Output", output)
  );
}

function terminalView() {
  let cursor = state.history.length;
  const input = h("input", {
    "aria-label": "aide command",
    placeholder: "eval run",
    spellcheck: "false",
    onkeydown: guard(async (e) => {
      if (e.key === "Enter") {
        const line = input.value;
        input.value = "";
        await terminal(line);
        $("bottom-body").querySelector(".prompt input")?.focus();
      } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        cursor = Math.max(0, Math.min(state.history.length, cursor + (e.key === "ArrowUp" ? -1 : 1)));
        input.value = state.history[cursor] ?? "";
      }
    }),
  });
  const logEl = h("div", { class: "log", oncontextmenu: (e) => contextMenu(e, [["Copy selection", () => copyText(String(window.getSelection()))], ["Copy all", () => copyText(state.log.join("\n"))], "-", ["Clear", () => { state.log = []; renderBottom(); }]]) }, state.log.join("\n"));
  requestAnimationFrame(() => (logEl.scrollTop = logEl.scrollHeight));
  return h("div", { class: "terminal" }, logEl, h("div", { class: "prompt" }, h("span", { class: "ok" }, "aide ›"), input));
}

function problemsView() {
  const items = allProblems();
  if (!items.length) return h("div", { class: "pad ok" }, "No problems found.");
  return h("div", {}, items.map((d) => h("button", { class: "list-row", onclick: guard(() => openFile(d.file, d.line)) }, h("span", { class: `dot ${d.severity === "error" ? "err" : "warn"}` }), h("span", {}, d.message), h("span", { class: "dim small" }, `${d.file}:${d.line}`))));
}

function renderBottom() {
  const body = $("bottom-body");
  const visible = Boolean(state.bottom) && state.workspace === "build";
  $("bottom-window").hidden = !visible;
  if (!visible) return;
  // Re-rendering the terminal would drop what is being typed.
  if (state.bottom === "terminal" && document.activeElement?.closest(".prompt")) return;
  const problems = allProblems().length;
  $("bottom-tabs").replaceChildren(
    ...["run", "terminal", "problems"].map((t) => h("button", { class: `tw-tab ${state.bottom === t ? "on" : ""}`, onclick: () => { state.bottom = t; renderBottom(); } }, t[0].toUpperCase() + t.slice(1), t === "problems" ? h("span", { class: "badge" }, problems) : null))
  );
  $("bottom-actions").replaceChildren(
    h("span", { class: "dim small" }, state.bottom === "run" ? state.run?.title ?? "" : ""),
    tool("close", "Hide panel", () => { state.bottom = null; renderBottom(); })
  );
  body.replaceChildren(state.bottom === "run" ? runView() : state.bottom === "terminal" ? terminalView() : problemsView());
}

// ---------------------------------------------------------------- chrome

function popupMenu(x, y, items, onClose) {
  const close = () => {
    $("overlay").replaceChildren();
    document.removeEventListener("pointerdown", outside, true);
    onClose?.();
  };
  const outside = (e) => !e.target.closest(".menu") && close();
  const menu = h(
    "div",
    { class: "menu", role: "menu" },
    items.map((item) => (item === "-" ? h("hr") : h("button", { role: "menuitem", onclick: () => { close(); item[1](); } }, h("span", {}, item[0]), h("span", { class: "key" }, item[2] ?? ""))))
  );
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;
  $("overlay").replaceChildren(menu);
  const box = menu.getBoundingClientRect();
  if (box.bottom > innerHeight) menu.style.top = `${Math.max(4, innerHeight - box.height - 4)}px`;
  if (box.right > innerWidth) menu.style.left = `${innerWidth - box.width - 4}px`;
  document.addEventListener("pointerdown", outside, true);
}

const toggle = (slot, value) => {
  state[slot] = state[slot] === value ? null : value;
  ({ left: renderLeft, right: renderRight, bottom: renderBottom })[slot]();
  renderRail();
  drawCanvas();
};
const edit = (action) => () => state.active && editor.trigger("menu", action, null);
const currentTheme = () => document.documentElement.dataset.theme;
const toggleTheme = () => {
  const ids = Object.keys(THEMES);
  applyTheme(ids[(ids.indexOf(currentTheme()) + 1) % ids.length]);
  toast(`Theme: ${THEMES[currentTheme()][0]}`);
};
const themeItems = () => Object.entries(THEMES).map(([id, [label]]) => [`Theme: ${label}${currentTheme() === id ? "  ✓" : ""}`, () => applyTheme(id)]);

const newProjectDialog = guard(async () => {
  const { templates } = await api("/api/templates");
  const id = await dialog("New project", (done) => ({
    body: h("div", { class: "snippet-list" }, templates.map((t) => h("button", { class: "item", title: t.description, onclick: () => done(t.id) }, icon("box"), h("span", { class: "name" }, t.name), h("span", { class: "dim small" }, t.id)))),
    actions: [button("Cancel", () => done(null))],
  }));
  if (!id) return;
  if (window.aideDesktop) return window.aideDesktop.newProject(id);
  const command = `aide init ./my-project --template ${id}`;
  navigator.clipboard.writeText(command).catch(() => {});
  await dialog("Create it from a terminal", (done) => ({
    body: h("div", {}, h("p", {}, "The browser cannot create folders on your machine. Run (copied to the clipboard):"), h("pre", { class: "selectable" }, `${command}\naide studio --project ./my-project`)),
    actions: button("Close", () => done(true), "primary"),
  }));
});

const gitActions = ["Changes and history", "Commit…", "Create branch…", "Switch branch…", "Fetch", "Pull", "Push"];
function showGit(action) {
  if (gitActions.includes(action)) openGit(refresh, () => [...state.files.keys()].some(dirty), action);
}
window.aideDesktop?.onGitMenu?.(showGit);

const editProcess = guard(async (path) => {
  if (!path) {
    path = await ask("New BPMN process", "Project file", "processes/review.bpmn");
    if (!path) return;
    if (!path.endsWith(".bpmn")) path += ".bpmn";
  }
  if (dirty(path)) throw new Error("Save the XML tab before opening the process editor.");
  const frame = h("iframe", { title: "BPMN process editor", src: "/process.html", style: "width:100%;height:100%;border:0" });
  const modal = h("dialog", { id: "process-editor", style: "margin:auto;width:96vw;height:94vh;max-width:none;max-height:none;padding:0;border:0;border-radius:12px" }, frame);
  modal.oncancel = (event) => event.preventDefault();
  const close = () => {
    modal.close();
    modal.remove();
    guard(refresh)();
  };
  frame.onload = () => {
    if (!frame.contentWindow.loadProcess) { close(); toast("Process editor failed to load", "err"); return; }
    frame.contentWindow.loadProcess(path, project().manifest.agents.map(a => a.id), close, project().manifest.models ?? []);
  };
  document.body.append(modal);
  modal.showModal();
});

function openLiveStudio() {
  const frame = h("iframe", { title: "Agent Live Studio", src: "/live.html", style: "width:100%;height:100%;border:0" });
  const dialog = h("dialog", { style: "margin:auto;width:96vw;height:94vh;max-width:none;max-height:none;padding:0;border:0;border-radius:12px" }, frame);
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  dialog.showModal();
}

const MENUS = {
  File: () => [
    ["New project…", newProjectDialog],
    ["BPMN process…", () => editProcess()],
    ...(window.aideDesktop ? [["Open project…", () => window.aideDesktop.openProject(), "Ctrl+O"], "-"] : []),
    ["New file…", () => newEntry("newFile")],
    ["New folder…", () => newEntry("newFolder")],
    ["New from algorithm…", () => newFromAlgorithm()],
    "-",
    [`Auto Save${autoSaveOn() ? "  ✓" : ""}`, toggleAutoSave],
    ["Save", guard(() => save()), "Ctrl+S"],
    ["Save all", guard(saveAll), "Ctrl+Shift+S"],
    ["Close tab", () => state.active && closeTab(state.active), "Alt+W"],
  ],
  Edit: () => [["Undo", edit("undo"), "Ctrl+Z"], ["Redo", edit("redo"), "Ctrl+Y"], "-", ["Find", edit("actions.find"), "Ctrl+F"], ["Replace", edit("editor.action.startFindReplaceAction"), "Ctrl+H"], ["Format file", formatCurrent, "Shift+Alt+F"], ["New from algorithm…", () => newFromAlgorithm()]],
  View: () => [["Visual", () => setView("visual")], ["Split", () => setView("split")], ["Code", () => setView("code")], "-", ["Project panel", () => toggle("left", true), "Alt+1"], ["AI Assistant", () => toggle("right", "assistant"), "Alt+3"], ["Run / Terminal", () => toggle("bottom", "run"), "Alt+4"], "-", ...Object.entries(WORKSPACES).map(([id, [, label]]) => [label, () => go(id)]), "-", ...themeItems()],
  Run: () => [["Agent Live Studio…", openLiveStudio], [`${RUN_CONFIGS[state.runConfig]}`, runSelected, "Shift+F10"], "-", ...Object.entries(RUN_CONFIGS).map(([k, v]) => [v, () => { state.runConfig = k; runSelected(); }])],
  Git: () => gitActions.map(label => [label, () => showGit(label)]),
  Tools: () => [["Toolchain (Python and Rust)…", showToolchain], ["New from algorithm…", () => newFromAlgorithm()], "-", ["Models…", () => { state.right = "models"; renderRight(); renderRail(); }], ["Test all models", guard(() => testModels())], ["Check connections", guard(async () => { state.right = "connections"; renderRail(); await checkConnections(); })], "-", ["Command palette", palette, "Ctrl+K"]],
  Help: () => [["Terminal commands", guard(async () => { state.bottom = "terminal"; await terminal("help"); renderBottom(); })], ["About AIDE", () => dialog("About AIDE", (done) => ({ body: h("div", {}, h("p", {}, "AIDE Community Edition — Artificial Intelligent Development Environment."), h("p", {}, "Daath.ai · Roan Brasil Monteiro · 2026/2027"), h("p", { class: "dim small" }, "Apache-2.0 · github.com/roanbrasil/aide")), actions: button("Close", () => done(true), "primary") }))]],
};

function renderMenubar() {
  $("menubar").replaceChildren(
    ...Object.keys(MENUS).map((name) =>
      h("button", {
        class: "menu-title",
        onclick: (e) => {
          const el = e.currentTarget;
          const box = el.getBoundingClientRect();
          el.classList.add("open");
          popupMenu(box.left, box.bottom + 2, MENUS[name](), () => el.classList.remove("open"));
        },
      }, name)
    )
  );
}

function renderToolbar() {
  const mode = project().manifest.network?.mode ?? "closed";
  $("toolbar").replaceChildren(
    h("span", { class: "sep" }),
    h("div", { class: "brand", title: `AIDE — ${project().manifest.name}` }, h("img", { src: "aide-mark.svg", alt: "", width: 30, height: 30 }), h("span", {}, "AIDE")),
    h("span", { class: "spacer" }),
    h("div", { class: "runner" },
      h("select", { title: "What to run", onchange: (e) => (state.runConfig = e.target.value) }, Object.entries(RUN_CONFIGS).map(([k, v]) => h("option", { value: k, selected: k === state.runConfig }, v))),
      tool("play", "Run (Shift+F10)", runSelected, { class: "tool run", disabled: state.busy })),
    h("span", { class: "spacer" }),
    h("span", { class: "dim small", title: "Network policy from aide.yaml" }, `network: ${mode}`),
    button([icon("branch", 15), "Git"], () => showGit(gitActions[0]), "", { title: "Git changes, history and branches" }),
    tool("search", "Search commands and files (Ctrl+K)", palette),
    tool("refresh", "Reload from disk", guard(refresh)),
    tool("theme", "Change theme (Ink, Black, White)", toggleTheme),
    ...($("collab-bar") ? [$("collab-bar")] : [])
  );
}

const WORKSPACES = { home: ["home", "Home"], build: ["build", "Build"], factory: ["rocket", "Factory"], mission: ["assistant", "Mission 3D"], arena: ["flask", "Arena Lab"], ecosystem: ["plugins", "Ecosystem"], coworker: ["assistant", "Coworker"], board: ["flow", "Board"], aistudio: ["film", "AI Studio"], plugins: ["plugins", "Plugins"], ayllu: ["plug", "Ayllu"], evals: ["flask", "Evals"], guard: ["shield", "Guard"], ship: ["rocket", "Ship"] };

function renderRail() {
  $("rail").replaceChildren(
    ...Object.entries(WORKSPACES).map(([id, [iconName, label]]) =>
      h("button", { class: `station ${state.workspace === id ? "on" : ""}`, onclick: () => go(id) }, icon(iconName, 20), label)
    )
  );
  const side = (slot, value, iconName, label) => tool(iconName, label, () => toggle(slot, value), { class: `tool ${state[slot] === value ? "on" : ""}` });
  $("dock").replaceChildren(
    side("right", "assistant", "assistant", "AI Assistant (Alt+3)"),
    side("right", "models", "models", "Models"),
    side("right", "connections", "plug", "Connections"),
    h("span", { class: "spacer" }),
    side("left", true, "project", "Project panel (Alt+1)"),
    side("bottom", "run", "play", "Run results (Alt+4)"),
    side("bottom", "terminal", "terminal", "Terminal")
  );
}

function renderTabs() {
  renderBuildBar();
  $("editor-tabs").replaceChildren(
    ...state.tabs.map((tab) => {
      const name = tab.split("/").pop();
      const errors = (state.lint.get(tab) ?? []).some((i) => i.severity === "error");
      return h(
        "div",
        {
          class: `tab ${tab === state.active ? "on" : ""}`,
          role: "tab",
          tabindex: "0",
          title: tab,
          onclick: guard(() => activate(tab)),
          onauxclick: (e) => e.button === 1 && closeTab(tab),
          oncontextmenu: (e) => contextMenu(e, tabMenu(tab)),
        },
        icon("doc", 13),
        h("span", { class: errors ? "err" : "" }, name),
        dirty(tab) ? h("span", { class: "warn", title: "Unsaved" }, "●") : null,
        h("button", { class: "close", "aria-label": `Close ${name}`, onclick: (e) => { e.stopPropagation(); closeTab(tab); } }, icon("close", 11))
      );
    })
  );
  $("view-empty").replaceChildren(h("p", {}, "No file open"), h("p", { class: "dim" }, "Pick a file on the left, or press Ctrl+K."));
}

function renderStatus() {
  const p = state.data.policy;
  const position = state.active && state.view !== "visual" ? editor.getPosition() : null;
  const issues = state.lint.get(state.active) ?? [];
  const errors = issues.filter((i) => i.severity === "error").length;
  const parts = [
    h("span", {}, position ? state.active : project().manifest.name),
    position ? h("span", { class: errors ? "err" : issues.length ? "warn" : "ok" }, errors ? `${errors} error(s)` : issues.length ? `${issues.length} warning(s)` : "✓ valid") : null,
    h("span", { class: "spacer" }),
    h("span", { class: p.passed ? "" : "err" }, `Guardrails: ${p.passed ? "OK" : `${p.errors} error(s)`}`),
    state.evalRun ? h("span", {}, `Evals: ${state.evalRun.passed}/${state.evalRun.total}`) : null,
    h("span", {}, `Model: ${state.modelId ?? "none"}`),
    position ? h("span", {}, `Ln ${position.lineNumber}, Col ${position.column}`) : null,
    h("span", {}, "AIDE CE"),
  ];
  $("statusbar").replaceChildren(...parts.filter(Boolean));
}

function palette() {
  const files = [];
  const walk = (nodes) => nodes.forEach((n) => (n.type === "dir" ? walk(n.children ?? []) : files.push(n.path)));
  walk(state.tree);
  const items = [
    ...Object.entries(RUN_CONFIGS).map(([k, v]) => [v, "Run", () => commands[k]()]),
    ["Format file", "Edit", formatCurrent],
    ["New from algorithm…", "File", () => newFromAlgorithm()],
    ["New project…", "File", newProjectDialog],
    ["Toolchain (Python and Rust)", "Tools", showToolchain],
    ...Object.entries(WORKSPACES).map(([id, [, label]]) => [`Go to ${label}`, "View", () => go(id)]),
    ["Open agent graph", "View", () => openView(GRAPH)],
    ["Agent Live Studio", "Run", openLiveStudio],
    ["Open or create BPMN process", "View", () => editProcess()],
    ["Open flow canvas", "View", () => openView(FLOW)],
    ["Add model", "Tools", () => editModel()],
    ["Check connections", "Tools", () => { state.right = "connections"; renderRail(); return checkConnections(); }],
    ...Object.entries(THEMES).map(([id, [label]]) => [`Theme: ${label}`, "View", () => applyTheme(id)]),
    ...files.map((f) => [f, "File", () => openFile(f)]),
  ];
  dialog("Search commands and files", (done) => {
    const list = h("div", {});
    let shown = [];
    let index = 0;
    const run = (item) => {
      done(true);
      if (item) guard(item[2])();
    };
    const draw = () => {
      list.replaceChildren(...shown.map((item, i) => h("button", { class: `step ${i === index ? "on" : ""}`, onclick: () => run(item) }, h("span", { class: "name" }, item[0]), h("span", { class: "dim small" }, item[1]))));
      list.children[index]?.scrollIntoView({ block: "nearest" });
    };
    const input = h("input", {
      placeholder: "Type to filter…",
      oninput: () => {
        shown = items.filter((i) => i[0].toLowerCase().includes(input.value.toLowerCase()));
        index = 0;
        draw();
      },
      onkeydown: (e) => {
        if (e.key === "Enter") run(shown[index]);
        else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          index = Math.max(0, Math.min(shown.length - 1, index + (e.key === "ArrowDown" ? 1 : -1)));
          draw();
        }
      },
    });
    shown = items;
    draw();
    return { body: [input, list], focus: input };
  });
}

function setupSashes() {
  const targets = { left: ["left-window", "width", 1, 160, 520], right: ["right-window", "width", -1, 220, 640], bottom: ["bottom-window", "height", -1, 90, 640], split: ["canvas-pane", "width", 1, 220, 2000] };
  document.querySelectorAll(".sash").forEach((sash) => {
    const [id, dim, sign, min, max] = targets[sash.dataset.sash];
    sash.addEventListener("pointerdown", (start) => {
      start.preventDefault();
      const el = $(id);
      const initial = el.getBoundingClientRect()[dim];
      const move = (e) => {
        const delta = dim === "width" ? e.clientX - start.clientX : e.clientY - start.clientY;
        el.style[dim] = `${Math.max(min, Math.min(max, initial + sign * delta))}px`;
        el.style.flex = "none";
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    });
  });
}

function setupKeys() {
  window.addEventListener(
    "keydown",
    (e) => {
      const key = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      let action = null;
      if (mod && key === "s") action = e.shiftKey ? guard(saveAll) : guard(() => save());
      else if (mod && key === "k") action = palette;
      else if (e.shiftKey && e.key === "F10") action = runSelected;
      else if (e.altKey && key === "w") action = () => state.active && closeTab(state.active);
      else if (e.altKey && "134".includes(key)) action = () => toggle(...{ 1: ["left", true], 3: ["right", "assistant"], 4: ["bottom", "run"] }[key]);
      else if (e.shiftKey && e.altKey && key === "f") action = formatCurrent;
      else if (e.key === "F2" && state.left && !e.target.closest("#monaco")) action = renameEntry;
      else if (e.key === "Delete" && state.selected && e.target.closest("#left-window")) action = deleteEntry;
      else if (e.key === "Escape") action = $("overlay").childElementCount ? () => { dismissOverlay(); $("overlay").replaceChildren(); } : null;
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      action();
    },
    true
  );
  // Desktop behaviour: no browser context menu, except where text is edited.
  window.addEventListener("contextmenu", (e) => {
    if (!e.target.closest("input, textarea, #monaco, .selectable, .msg, .json")) e.preventDefault();
  });
  window.addEventListener("beforeunload", (e) => {
    if ([...state.files.keys()].some(dirty)) e.preventDefault();
  });
}

function renderAll() {
  renderRight();
  markDiagnostics();
  layout();
}

async function init() {
  monaco = await loadMonaco();
  monaco.editor.defineTheme("aide-black", { base: "vs-dark", inherit: true, rules: [], colors: { "editor.background": "#000000" } });
  monaco.editor.defineTheme("aide-dark", { base: "vs-dark", inherit: true, rules: [], colors: { "editor.background": "#12151c" } });
  applyTheme(localStorage.getItem("aide.theme") ?? "dark");
  editor = monaco.editor.create($("monaco"), { automaticLayout: true, fontSize: 13, minimap: { enabled: false }, scrollBeyondLastLine: false, inlineSuggest: { enabled: true }, theme: document.documentElement.dataset.theme === "dark" ? "aide-dark" : "vs" });
  editor.onDidChangeCursorPosition(() => renderStatus());
  // Real-time Google Docs-style collaborative editing over SSE
  const collabClient = initRealtimeCollab({
    getEditor: () => editor,
    getActivePath: () => state.active,
    getOpenFile: (p) => state.files.get(p),
    openFile: (p) => openFile(p),
    onRemoteFileUpdate: (relPath, content) => {
      const f = state.files.get(relPath);
      if (f?.model && f.model.getValue() !== content) {
        const pos = state.active === relPath ? editor.getPosition() : null;
        f.model.setValue(content);
        f.saved = content;
        f.dirty = false;
        if (pos) editor.setPosition(pos);
      }
    },
  });
  collabClient.attachEditor(editor);
  initIdeUx({ getEditor: () => editor });
  // F8: Local-first cancellable FIM Tab inline completion (<300ms budget)
  let inlineAbort = null;
  if (monaco.languages?.registerInlineCompletionsProvider) {
    monaco.languages.registerInlineCompletionsProvider("*", {
      provideInlineCompletions: async (model, position, _ctx, token) => {
        if (!state.active || !state.data?.project?.manifest?.models?.length) return { items: [] };
        if (inlineAbort) inlineAbort.abort();
        const ac = new AbortController();
        inlineAbort = ac;
        token?.onCancellationRequested?.(() => ac.abort());
        try {
          const offset = model.getOffsetAt(position);
          const full = model.getValue();
          const res = await fetch("/api/complete", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Aide-Token": sessionStorage.getItem("aide.token") ?? "",
            },
            body: JSON.stringify({
              filePath: state.active,
              language: model.getLanguageId?.(),
              prefix: full.slice(Math.max(0, offset - 2500), offset),
              suffix: full.slice(offset, offset + 800),
              latencyBudgetMs: 300,
              modelId: state.modelId ?? undefined,
            }),
            signal: ac.signal,
          });
          if (!res.ok) return { items: [] };
          const data = await res.json();
          if (!data.suggestion || data.cancelled) return { items: [] };
          return {
            items: [
              {
                insertText: data.suggestion,
                range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column),
              },
            ],
          };
        } catch {
          return { items: [] };
        }
      },
      freeInlineCompletions: () => {},
    });
  }
  for (const [id, label, run] of [
    ["aide.save", "Save File", () => save()],
    ["aide.agent", "Run Agent", () => commands.agent()],
    ["aide.eval", "Run Eval Suite", () => commands.eval()],
    ["aide.policy", "Check Guardrails", () => commands.policy()],
    ["aide.format", "Format File", () => formatCurrent()],
    ["aide.reveal", "Reveal in Project", () => reveal(state.active)],
  ]) {
    editor.addAction({ id, label, contextMenuGroupId: "1_aide", run: guard(run) });
  }
  renderMenubar();
  setupSashes();
  setupKeys();
  await refresh();
  if (INITIAL_WORKSPACE && WORKSPACES[INITIAL_WORKSPACE]) {
    go(INITIAL_WORKSPACE);
  } else if (!project().graphs.length && !project().flows.length) {
    // Data and notebook projects have nothing to draw, so start in the code view.
    state.view = "code";
    state.workspace = "home";
    state.runConfig = "file";
    layout();
  }
}

init().catch((err) => toast(`AIDE failed to start: ${err.message}`, "err"));
