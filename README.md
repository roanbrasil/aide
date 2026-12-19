# AIDE — Artificial Intelligent Development Environment (Community Edition)

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org)
[![CI](https://img.shields.io/badge/CI-GitHub_Actions-2088FF.svg)](.github/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/Docs-GitHub_Pages-4051b5.svg)](https://roanbrasil.github.io/aide/)
[![Edition](https://img.shields.io/badge/Edition-Community-f5b700.svg)](#)
[![Built by Daath AI](https://img.shields.io/badge/Built_by-Daath_AI-0f172a.svg)](https://daath.ai)

<p align="center">
  <img src="assets/aide-hero.jpg" alt="AIDE — Artificial Intelligent Development Environment" width="100%" />
</p>

**The open-source IDE for Forward Deployed Engineers (FDEs) and AI Engineers: from client discovery to production in one place.**

Think of **AIDE** as the convergence of four worlds—built on one Git-versioned project model:
- **Traditional IDEs** — Deep multi-language code editing, refactoring, Git, terminal, JSON Schema autocomplete, and inline policy diagnostics
- **Visual Agent Graph tools** — Visual node-based automation flows (triggers, conditionals, loops, step-by-step I/O inspection) + bidirectional Agent Graph canvas
- **AI Cowork tools** — Autonomous multi-agent engineering coworker that plans, runs evals, fixes regressions, and orchestrates delivery tasks directly on your workspace
- **Universal Enterprise Integration Hub (MCP + Connectors)** — Plug into Jira, Slack, GitHub, GitLab, Linear, ServiceNow, PagerDuty, Notion, PostgreSQL, Snowflake, Kubernetes, OpenTelemetry, Ollama, vLLM, and any MCP server

Today's agentic IDEs solve writing code. **AIDE** solves everything else required to ship an AI agent inside a real client environment: mapping client systems, proving the agent works with evals, hardening it with testable guardrails and data contracts, and packaging it for air-gapped or VPC deployment.

---

## Learn by example

[Step-by-step tutorials](docs/TUTORIALS.md) with six sample projects: agents, machine learning, notebooks, RAG, agent harness and Rust.

## Screenshots

### Welcome: the desktop app starts here when no project is open
![AIDE Welcome](assets/screenshot-welcome.png)

### Build: agent graph with a real run, input and output of every step
![AIDE Build](assets/screenshot-build.png)

### Code: the project folder is the root of the tree, like in a traditional IDE
![AIDE Code](assets/screenshot-code.png)

### Evals: each case runs the agent and the output is checked against the assertions
![AIDE Evals](assets/screenshot-evaluate.png)

### Validate: governance, security, quality and operations checks in one place
![AIDE Validate](assets/screenshot-validate.png)

### Automation flows with step-by-step input and output
![AIDE Automation Flows](assets/screenshot-flow.png)

### Board: Git-first Kanban synced with GitHub, GitLab, or Jira + Agent Squads & Autopilot
![AIDE Board](assets/screenshot-board.png)

### AI Studio: Video Storyboards, Local Models & Installable ComfyUI / Wan 2.2 / VoxCPM2 Plugins
![AIDE AI Studio](assets/screenshot-aistudio.png)

### Plugins, Community Hub Marketplace & HMAC-Signed Webhooks
![AIDE Plugins & Marketplace](assets/screenshot-plugins.png)

---

## Architecture

```mermaid
flowchart TB
  subgraph Surfaces["Three Surfaces Over One Project"]
    CLI["CLI (aide)<br/>CI & headless client VPC"]
    Canvas["Visual Canvas<br/>Agent Graph + Automation Flows"]
    Editor["Code Editor / VS Code<br/>Python, TypeScript & YAML Specs"]
  end

  Model["Single Git-Versioned Project Model<br/>aide.yaml · agents/ · flows/ · discovery/ · contracts/ · evals/ · policies/ · hooks/ · deploy/"]
  Hooks["Hooks & Connectors (MCP)<br/>Git · Jira · Slack · CI · OpenTelemetry"]

  CLI --> Model
  Canvas <--> Model
  Editor <--> Model
  Model --> Hooks

  subgraph Lifecycle["6 FDE Lifecycle Modules (Plugin API)"]
    direction LR
    M1["1 Discover"] --> M2["2 Build"] --> M3["3 Evaluate"] --> M4["4 Harden"] --> M5["5 Deploy"] --> M6["6 Operate"]
  end

  Hooks --> Lifecycle
```

---

## Five Non-Negotiable Principles

1. **Single Git-Versioned Source of Truth**: CLI, visual canvas, and code editor read and write the exact same text files in git. Zero state lives only in the UI.
2. **100% CLI Parity**: Every UI action has a headless CLI equivalent for CI pipelines and restricted client environments.
3. **Lossless Bidirectional Canvas ↔ Code Sync**: Edit a node on the visual canvas and `agents/*.py` or `agents/*.ts` updates while preserving your comments and logic. Edit the code and the canvas updates immediately.
4. **Plugin-First Architecture**: Native lifecycle modules (`discover`, `build`, `evaluate`, `harden`, `deploy`, `operate`), evaluators, and connectors all register via the exact same public `PluginRegistry` API.
5. **Air-Gapped & Closed-Network Ready**: Zero external telemetry or required cloud calls. Supports local models, private client VPC endpoints, or explicitly allowlisted APIs.

---

## Project Model

Every AIDE project follows a clean, JSON-Schema-validated directory layout:

<p align="center">
  <img src="assets/project-model.png" alt="AIDE project model: aide.yaml, agents, flows, discovery, contracts, evals, policies, hooks, deploy and .aide/runs" width="100%" />
</p>

<details>
<summary>Same layout as text</summary>

```text
my-fde-agent/
├── aide.yaml          # Manifest: agents, models, tools, connectors, plugins, network mode
├── agents/            # Agent source code (Python & TypeScript) synced with the Canvas
├── flows/             # automation flows (YAML, one per file)
├── discovery/         # Living map of client systems, datasets, and IAM permissions
├── contracts/         # Data contracts & JSON Schemas
├── evals/             # Eval suites (YAML) + regression datasets (JSONL)
├── policies/          # Guardrails & safety policies (YAML)
├── hooks/             # Event -> Action rules (eval.failed -> Jira, commit -> evals)
├── deploy/            # Deployment targets & generated air-gap bundles
└── .aide/runs/        # Execution results & traces (gitignored)
```

</details>

JSON Schemas for every file type live in [`packages/core/schemas/`](packages/core/schemas/).

---

## Quickstart

### Prerequisites
- **Node.js 20+** and **npm 10+**

### Install & Build

```bash
git clone https://github.com/roanbrasil/aide.git
cd aide
npm install
npm run build
npm test
```

### Install as a Native Desktop App (Linux, macOS & Windows)

Pre-built installers for **Linux** (`.AppImage`, `.deb`), **macOS** (`.dmg`, `.zip` for Apple Silicon & Intel), and **Windows** (`.exe` NSIS installer & Portable `.exe`) are built automatically via GitHub Actions on every release tag:
👉 **[Download from GitHub Releases](https://github.com/roanbrasil/aide/releases)**

Or build & install locally on your platform:

| OS | Command | Outputs |
| :--- | :--- | :--- |
| **Linux** | `./scripts/install-linux.sh` | `~/.local/opt/aide/aide`, `.desktop` menu icon, global `aide` CLI, `.AppImage` & `.deb` |
| **macOS** | `./scripts/install-macos.sh` | `AIDE-*.dmg` (Apple Silicon `arm64` & Intel `x64`), `.zip`, global `aide` CLI |
| **Windows** | `.\scripts\install-windows.ps1` | `AIDE Setup *.exe` (NSIS installer with Start Menu & Desktop shortcut) + Portable `.exe` |

### Launch AIDE Studio (with the Reference Insurance Claims Project)

```bash
npm run studio
```

Open `http://127.0.0.1:4310` in your browser (or launch the native **AIDE** desktop app). You will immediately see:
- **Evals**: `50 of 50 passed (100%)`, each case runs the agent code for real; `Lookup Policy` normalizes legacy `LEGACY-POL-*` IDs, and a second suite checks a claim without a policy is not approved.
- Click any node on the canvas (`Triage`, `Lookup Policy`, `Respond`) to jump straight to its handler line in `agents/claims_agent.py`.
- Drag nodes on the canvas or click **+ Add Node** and watch `agents/claims_agent.py` update in real time.
- Switch to **Automation Flow** and click **▶ Run Flow** to inspect each node's input and output.

### Try the Headless CLI

```bash
# Validate all YAML specs against JSON Schemas
npm run demo:validate

# Run the 50-case regression eval suite (exits non-zero on failure for CI)
npm run demo:eval

# Run guardrails, PII checks, tool allowlists, and eval coverage diagnostics
npm run demo:policy

# Run every check (schemas, policies, security scan, evals) in one go; --profile regulated also fails on skipped checks
node packages/cli/dist/index.js verify --project examples/insurance-claims-agent

# Execute an escalation flow step-by-step
npm run demo:flow

# Check release gates & package an air-gap deployment bundle
npm run demo:deploy

# Scaffold a brand new AIDE project
node packages/cli/dist/index.js init ./my-client-agent
```

---

## AI Coding Assistant, Agent Squads & Git-First Kanban Board

AIDE includes a local-first, air-gap-ready **AI Coding Assistant layer** (zero telemetry, 100% CLI parity, Git as single source of truth):

- **Model Provider Layer (`F1`)**: Unified `PluginRegistry` interface for streaming chat, FIM completion, and embeddings across Ollama, vLLM, client VPC endpoints, and opt-in cloud plugins (`aide models list|test|complete|embed`).
- **Streaming Chat & Transcripts (`F2`)**: SSE streaming in Studio/Desktop, native VS Code Chat (`AIDE: Open AI Chat`), multimodal image attachments, and redacted JSONL transcripts in `.aide/runs/chat/` (`aide chat`).
- **Pluggable `#context`, Rules & Codebase Index (`F3`, `F4`)**: `#file`, `#folder`, `#symbol`, `#problems`, `#doc`, air-gap-gated `#web`, incremental BM25 + symbol index (`aide index build|query`), and path-glob rules in `.aide/rules/*.md` + `~/.config/aide/rules/*.md` (`aide rules list`).
- **Policy-Gated Lifecycle Tools (`F11`)**: Assistant tools for `run_evals`, `check_policies`, `security_scan`, `run_flow`, `verify_project`, `deploy_pack`, and `governance_check` gated by AIDE's Policy Engine & `ApprovalQueue` (`aide tools list|run`).
- **MCP Client (`F7`)**: Native stdio and Streamable HTTP JSON-RPC 2.0 client configured in `.aide/mcp.json` with per-agent allowlists and `<untrusted_mcp_output>` prompt-injection defense (`aide mcp list|tools|call`).
- **Builder Agent (`F5`)**: Plan-first multi-file edits with per-file/per-hunk unified diffs, deterministic checkpoints & 1-step rollback, command allowlist/denylist, and auto-accept OFF by default (`aide build-task`).
- **Custom Assistants, Agent Squads & Git-First Kanban Board (`F6`)**: Define `@name` assistants in `agents/assistants/*.yaml`, squads in `agents/squads/*.yaml`, and coordinate tasks on `.aide/board.yaml` with race-free atomic claims, DAG `dependsOn` checks, human review gates, and **live external board sync from GitHub Issues, GitLab Issues, or Jira** via your Connected Accounts (`aide assistant`, `aide squad`, `aide board connect|sync`, plus the **Board** workspace in Studio/Desktop).
- **Tab Inline Completion (`F8`)**: Local-first cancellable FIM completion (`<300ms` latency budget, prefix cache) in Monaco, VS Code, and CLI (`aide complete`).
- **Autopilot (`F9`)**: Spec + plan generation (`docs/specs/`), parallel agents in isolated `git worktree`s, pause / take-over / hand-back controls, and strict protection against ever pushing to `main` (`aide autopilot`).
- **Browser Preview & Voice Input (`F10`)**: Sandboxed localhost preview with `#element:<selector>` context injection and push-to-talk voice input in Studio & Desktop.

---

## Event-Driven Agents, Visual Blocks, Importers & Delivery (`v0.3`–`v0.7`)

- **Event-Driven Architecture (`#162`, `#163`, `#164`)**: Pluggable `EventBusProvider` in `PluginRegistry` (air-gap durable JSONL logs in `.aide/runs/events/<topic>.jsonl` with automatic PII redaction), typed `contracts/*.yaml` validation + `event_topic` triggers in `flows/*.yaml`, and time-travel stream replay evals (`aide events topics|publish|tail|dispatch|replay`).
- **18 Agent Graph Blocks (`#154`)**: Lossless Python/TS/Rust canvas ↔ code sync across **Control** (`router`, `condition`, `loop` with `max_iterations`, `parallel` concurrent fan-out & join), **Agents** (`model`, `tool`, `subagent`, `harness`, `planner`, `supervisor`), **Data** (`memory`, `retriever`, `schema`, `transform`), and **Safety** (`guardrail`, `judge`, `pii_redact`, `human_in_loop`).
- **Workflow Importers (`#130`)**: Convert exported **n8n** JSON → `flows/<id>.yaml` and **Flowise** JSON → Python `@aide.node(...)` Agent Graphs with structured mapping reports (`converted`, `approximated`, `unsupported`, `requiredCredentials`), zero copied secrets, and `# REVIEW REQUIRED` markers (`aide import`).
- **Data-Driven Project Modes (`#124`)**: Declare `mode` in `aide.yaml` (`agent`, `rag`, `ml`, `dl`, `notebook`, `code`, `media`, `governance`, `blank`, or combinations like `["agent", "rag"]`) to adapt workspaces and tools without touching project files (`aide mode list|show|set`).
- **Spec-Driven Development (`#125`)**: Plain-Markdown `specs/<feature>/requirements.md`, `design.md`, and `tasks.md` with stable IDs (`REQ-*`, `AC-*`, `TASK-*`), traceability matrix, spec-to-code drift detection, and criteria-to-eval JSONL generation (`aide spec list|init|trace|to-evals`).
- **Local History Independent of Git (`#128`)**: Content-addressed SHA-256 snapshots stored outside the project (`~/.local/share/aide/history/`), automatic secret exclusion (`.env*`, keys, credentials), restore after file deletion, named checkpoints, and auto-snapshot on Studio save (`aide history list|snapshot|restore`).
- **Publish Agent as Web App (`#129`)**: Schema-driven interactive form or chat web app (`GET /app` live preview + standalone bundle export) with 👍/👎 feedback routed straight into AIDE's `AnnotationQueue` (`aide publish`).
- **Delivery Pipeline (`#136`)**: End-to-end `local → test → production` delivery with release-gate enforcement, immutable SHA-256 artifact promotion (never rebuilds between test and production), mandatory named approver, 1-step rollback, GitHub Actions/GitLab CI generation, and `systemd`/`launchd` service generators (`aide deliver status|test|promote|rollback|ci|service`).
- **Agents Manager (`#126`)**: Run multiple coding agents in parallel inside isolated `git worktree`s with reviewable artifacts (`plan`, `diff`, `testOutput`), automatic cross-task file conflict detection, and safe discard leaving the user's working tree untouched (`aide agents list|conflicts|discard`).
- **Feature Store & Data Lineage (`#131`)**: Point-in-time correct joins preventing future data leakage, SHA-256 dataset versioning, end-to-end `source → dataset → feature → model → deployment` lineage graph with automatic PII tag propagation, and column-to-model impact queries (`aide lineage [--column <name>]`).
- **Co-worker Projects (`#135`)**: Templates for inbox triage, daily briefings, meeting scheduling, follow-ups, and ticket triage with explainable priority rules, action levels (`read_only`, `draft`, `act_after_approval`, `auto_limited`), prompt-injection defense on untrusted messages, dry-run mode, approval gates on sends/meetings/deletes, and one-click pause/revoke (`aide coworker templates|status|pause|resume`).
- **Dev Containers & Reproducible Environments (`#133`)**: Inspect and generate `.devcontainer/devcontainer.json` with offline local image registry support, `--network=none` air-gap enforcement, lockfile SHA-256 hashing, and Docker/Podman command generation (`aide devenv inspect|init`).
- **Model Gateway — Routing, Fallback, Cache & Budgets (`#106`)**: Git-versioned `.aide/gateway.yaml` routing by task type, input size, and sensitivity (`restricted` automatically forces local-only models); primary → fallback chains with retry rules and attempt traces; SHA-256 response cache and offline record/replay cassettes; per-run, per-day, and per-project hard-stop budgets with editable cost tables; and Ajv structured JSON output enforcement with repair retries (`aide gateway config|init|route|usage|cache`).
- **Compliance Framework Packs (`#112`)**: Built-in SHA-256-digested packs for **EU AI Act**, **NIST AI RMF 1.0**, **ISO/IEC 42001**, and **Canada Directive on Automated Decision-Making (DADM)** plus custom client packs in `governance/packs/*.yaml`; risk-tier applicability & coverage matrix (`automated`, `attested`, `missing`, `not_applicable`) collecting live evidence from evals, policies, security scans, AI BOM, and approvals; JSON + Markdown evidence package export; and pack version diffs (`aide compliance list|check|export`).
- **Inline AI Editing (`#107`)**: Reviewable multi-file inline edits (`edit`, `explain`, `fix_problem`, `generate_tests`, `write_docstring`, `generate_block`) with per-hunk accept/reject, one-step multi-file undo via checkpoints, explicit local-vs-remote code destination notices, small-model warnings, and zero file writes without an accepted diff (`aide edit list|propose|apply|undo|block`).
- **Load & Latency Testing (`#111`)**: Concurrent load profiles with ramp, latency percentiles (`p50`/`p90`/`p95`/`p99`), throughput (RPS), error rate, token/cost tracking, per-block & per-model breakdowns, remote endpoint safety caps, and CI regression gates that fail on p95 regressions (`aide perf list|run|compare`).
- **AutoML & Hyperparameter Search (`#132`)**: Deterministic, seed-reproducible classical ML search (logistic/ridge regression, decision stumps, k-NN) with time/trial budgets, ranked leaderboard (metrics, training time, model size), global feature importance & per-row attributions, demographic-parity & equal-opportunity fairness metrics, and readable Python/TypeScript pipeline export (`aide automl run`).
- **Agent Interoperability Protocols — A2A, AG-UI, A2UI v1.0 & OpenAPI (`#110`)**: Serve any AIDE agent as a loopback-bound HTTP API with OpenAPI 3.1 (`/openapi.json`), A2A Agent Card (`/.well-known/agent.json`), A2A JSON-RPC 2.0 (`tasks/send`, `tasks/get`), AG-UI SSE event streams (`/v1/ag-ui/stream`), **Google A2UI v1.0** declarative JSONL surfaces (`/v1/a2ui/stream`, pre-approved Component Catalog with zero arbitrary HTML/JS, RFC 6901 `@path` data bindings, XSS-safe preview), Bearer auth, rate limiting, embeddable chat widget, and generated contract tests (`aide expose`, `aide a2ui catalog|validate|preview`).
- **Database & API Explorer (`#108`)**: Postman/DataGrip-style REST & GraphQL request collections stored in Git (`.aide/requests/*.yaml`), variable interpolation, network policy enforcement, one-click Python/TypeScript agent tool generation, and SQL DDL schema inspection (`aide explorer list|run|tool|sql`).
- **Connected Accounts Hub (`#138`)**: Unified connector hub for 14 enterprise platforms (GitHub, GitLab, Jira, Linear, ServiceNow, Slack, Teams, Google Workspace, Microsoft 365, Notion, Salesforce, PostgreSQL, Snowflake, Kafka) with credentials stored exclusively in the encrypted `SecretStore` outside Git, health checks, and 1-click revoke (`aide accounts providers|list|revoke|health`).
- **Enterprise SSO & RBAC (`#137`)**: OIDC/SAML configuration in `.aide/auth.yaml`, 5 granular RBAC roles (`viewer`, `developer`, `reviewer`, `release_manager`, `admin`), permission checks for high-risk actions like production promotion, and immutable JSONL audit logging (`aide auth config|check|audit`).
- **AI Media & Storyboard Studio (`#123`)**: Dedicated **AI Studio** sidebar workspace for AI video & audio production — build Git-versioned storyboards & timelines (`media/storyboards/*.yaml`), connect local models (**Ollama**, **Wan 2.2**, **FLUX.1**, **LTX-Video**, **VoxCPM2**, **Whisper**), install production tool plugins (**ComfyUI**, **Wan 2.2**, **VoxCPM2**, **FFmpeg**) with real system probing, export ComfyUI workflow JSON + FFmpeg assembly scripts + shotlists, and track SHA-256 C2PA-style provenance (`aide storyboard list|create|add-scene|export|plugins|install-plugin`, `aide media list|run`).
- **AIDE Hub & Marketplace (`#114`)**: Offline-first searchable gallery of agent squads, MCP connectors, guardrail recipes, and media templates with SHA-256 integrity verification and non-destructive 1-command installation (`aide hub search|install`).
- **Plugin SDK & Dynamic Extensions (VS Code / IntelliJ-style)**: Scaffold, discover, install, and dynamically load custom extensions (`plugins/*/aide-plugin.json` + `~/.config/aide/plugins/*`) with declarative permissions and contributions (`commands`, `tools`, `sidebarViews`, `webhooks`) via `activate(registry, context)` (`aide plugin init|list|load|install`).
- **Inbound & Outbound Webhooks Engine**: Git-versioned `hooks/webhooks.yaml` with HMAC-SHA256 signing (`X-AIDE-Signature-256` backed by `SecretStore`), automatic retries, `network.mode` enforcement, delivery logs, and real inbound receiver endpoints (`POST /api/webhooks/in/:hookId`) that trigger flows (`aide webhook list|add|add-inbound|trigger|deliveries`).
- **Cloud Connections & Secure Database Tunnels**: Connect to **AWS**, **GCP**, **Azure**, **Kubernetes**, **Cloudflare Zero Trust**, and **Private VPC** databases (**PostgreSQL/RDS**, **MySQL/Cloud SQL**, **MongoDB**, **Redis**, **Redshift**, **ClickHouse**) through managed localhost tunnels (**SSH Bastion**, **AWS SSM Session Manager**, **GCP IAP**, **`kubectl port-forward`**, **`cloudflared access tcp`**) defined in `.aide/tunnels.yaml` with live CLI detection, TCP health probing, and safe `127.0.0.1` connection URIs (`aide tunnel tools|list|add|cmd|start|stop|remove`).
- **OpenTelemetry GenAI Observability (OTLP)**: Export agent graph runs and model calls as **OpenTelemetry GenAI Semantic Conventions (`gen_ai.*`)** OTLP/JSON traces saved under `.aide/runs/traces/` and pushed to Grafana Tempo, Datadog, Honeycomb, Langfuse, or Arize Phoenix (`aide traces list|capture`).
- **`AGENTS.md` & `SKILL.md` Interoperability**: Automatically discover `AGENTS.md`, `CLAUDE.md`, `.cursorrules`, and `*/SKILL.md` in any Git repository, and export AIDE rules & verification commands to a standard `AGENTS.md` (`aide agents-md inspect|export`).
- **Automated OWASP LLM Top 10 Red-Teaming**: Built-in adversarial probe suite testing prompt injection, role-play jailbreaks, PII/secret exfiltration, tool shell/path-traversal injection, and XSS output sanitization with CI pass/fail gates (`aide redteam probes|run`).
- **Edge & Embedded Deployment Targets (`#116`)**: Package quantized air-gap bundles for **NVIDIA Jetson Orin**, **Raspberry Pi 5**, **On-Premises ARM64/x64**, **WebGPU WASM**, and **Mobile ONNX** with automatic model RAM budget checks, `Dockerfile.edge`, and SHA-256 `edge-manifest.json` (`aide edge presets|pack`).
- **Sanitized Diagnostics & Support Bundles (`#117`)**: Generate shareable support bundles and ready-to-file Markdown issue reports under `.aide/runs/support/` with automatic redaction of `<HOME>` paths, `SecretStore` values, API keys, emails, and SSNs (`aide support bundle`).
- **Production Headless Server (`#115`)**: Run any AIDE project as a headless production HTTP service with Kubernetes `/healthz` & `/readyz` probes, Prometheus `/metrics`, optional Bearer API key auth, and a persistent async `/v1/jobs` queue for agents and flows (`aide serve`, `aide serve jobs`).
- **Local Model Manager (`#105`)**: Inspect real host CPU/RAM/GPU (`nvidia-smi`), probe installed local runtimes (**Ollama**, **llama.cpp**, **vLLM**, **LM Studio**), list live Ollama models with quantization & size, get hardware-aware model recommendations, and run real tokens/sec benchmarks (`aide local-models status|recommend|benchmark`).
- **Multi-turn Conversational Evals (`#103`)**: Author Git-versioned multi-turn conversation suites (`evals/conversations/*.yaml`) that forward accumulated `history` across turns with per-turn assertions (`contains`, `not_contains`, `regex`, `no_pii_leak`, `max_latency_ms`) (`aide multiturn list|run`).
- **Scheduled & Triggered Runs (`#86`)**: Git-versioned 5-field cron schedules in `.aide/schedules.yaml` with next-run UTC computation, durable execution history under `.aide/runs/schedules/`, and on-demand execution for agents and flows (`aide schedule list|add|remove|run-now`).
- **Vector Stores & RAG Pipeline (`#92`, `#93`)**: Document chunking with overlap, live local **Ollama `/api/embeddings`** (`bge-m3`) + offline air-gap TF-IDF/hash fallback, persistent local cosine-similarity collections under `.aide/vectors/`, and catalog support for `pgvector`, `Qdrant`, `ChromaDB`, and `Milvus` (`aide rag providers|collections|ingest|query`).
- **Agent Breakpoints & Step-Through Debugger (`#104`)**: Execute agent graphs with node breakpoints and conditional expressions (`status == 'error'`, `durationMs > 50`), capture per-node input/output snapshots & state key diffs, and persist debug sessions under `.aide/runs/debug/` (`aide debug run|list`).
- **Model Registry & MLOps Serving (`#99`)**: Git-versioned `.aide/model-registry.yaml` tracking model versions, local artifact SHA-256 digests, stage promotions (`dev → staging → production → archived`) with named approvers, metric comparisons, and reproducible `Modelfile` / `vllm-serve.yaml` generation (`aide registry list|register|promote|compare|serve-config`).
- **Fine-Tuning & LoRA/QLoRA Pipeline (`#100`)**: Audit SFT JSONL datasets (duplicates, empty rows, PII detection), estimate VRAM against local GPU hardware, and scaffold reproducible `train_lora.py` (PEFT/TRL), `axolotl.yaml`, and Ollama `Modelfile` workspaces under `finetune/` (`aide finetune scaffold`).
- **Local Knowledge Base (`#81`)**: Git-versioned Markdown articles with YAML frontmatter under `knowledge/*.md`, full-text & tag search, and 1-command indexing into AIDE's local RAG vector store (`aide kb list|add|search|sync-rag`).
- **Interactive Learn & FDE Playbooks (`#113`)**: Built-in hands-on FDE playbooks (Quickstart, Air-Gap Local RAG, Production Delivery) with live auto-verification against project files and persisted progress in `.aide/learn-progress.json` (`aide learn list|complete`).
- **Prompt Registry & A/B Diff (`prompts/*.yaml`)**: Semantic-versioned prompt templates with `{{var}}` extraction, SHA-256 digests, strict variable rendering, and cross-version diffs (`aide prompts list|save|diff`).
- **Dataset Synthesizer**: Automatically generates golden JSONL evaluation cases from `specs/*/requirements.md` acceptance criteria (`AC-*`) plus deterministic edge & security probes (`aide dataset synthesize`).
- **Agent Memory Store**: Persistent local episodic/semantic memory per agent (`.aide/memory/<agentId>.jsonl`) with TTL, relevance + recency recall, and clearing (`aide memory list|remember|recall|clear`).
- **Live Cost & Token Ledger**: Durable JSONL token & cost accounting per model and agent under `.aide/runs/costs.jsonl` with summary aggregations and CSV export (`aide cost summary|record|export-csv`).
- **Project File Watcher (`#84`)**: Debounced `fs.watch` workspace monitor ignoring `.git`/`node_modules`/`.aide/runs` for live lint and reload pipelines.
- **Agent Performance Profiler**: Profiles real agent graph runs with per-node latency share (`%`), bottleneck detection, and optimization recommendations (`aide profile`).
- **Git Release Notes Generator**: Builds structured Markdown changelogs directly from real `git log` conventional commits (`aide changelog [--since <ref>]`).
- **Environment Preflight Doctor**: Probes Node, Python, Git, Rust, Docker, Ollama, RAM, and GPU VRAM with a readiness score (`aide preflight`).
- **AI Architecture Diagram Generator (`#101`)**: Emits live Mermaid diagrams (`docs/architecture-generated.mmd`) from `aide.yaml`, agent graphs, connectors, cloud tunnels, and vector stores (`aide diagram`).
- **Workspace Backup & Portable Snapshot**: Creates secret-free (`.env`/key-excluding) SHA-256-verified JSON project snapshots under `.aide/backups/` (`aide backup create|verify`).
- **Tool Sandbox & Command Policy Enforcer**: Allowlist/denylist binary checks with shell metacharacter blocking and `shell: false` execution (`aide sandbox check|run`).
- **Eval Diff & Regression Gate**: Case-by-case comparison of `.aide/runs/eval_*.json` traces flagging `pass → fail` regressions in CI (`aide eval-diff`).
- **Structured Output Schema Validator & Repair**: Extracts fenced JSON, repairs trailing commas, validates via Ajv JSON Schema, and generates targeted repair prompts (`/api/models/structured-validate`).
- **Secret Rotation & Expiry Auditor**: Tracks credential rotation age in `.aide/secret-audit.yaml` (never values) and flags expired keys (`aide secret-audit`).
- **Dependency & License Scanner**: Scans `package.json`, `requirements.txt`, and `Cargo.toml` for direct dependencies and denied copyleft licenses (`aide licenses`).
- **Conversation Exporter (Markdown / HTML / SFT JSONL)**: Exports chat transcripts with automatic PII/secret redaction and XSS escaping into Markdown, HTML, or fine-tuning JSONL (`/api/chat/export`).
- **Multi-Environment Profile Manager**: Manages `dev`/`staging`/`prod` profiles in `.aide/environments.yaml`, blocking plaintext secrets (`aide env list|set|resolve`).
- **Webhook HMAC-SHA256 Signer & Verifier**: Signs and verifies `X-AIDE-Signature-256` payloads for local testing and replay (`aide webhook-sign`).
- **Project & Agent Graph Health Metrics**: Computes 0–100 structural health scores, orphan node detection, LOC per agent, and eval/policy coverage (`aide health`).
- **OpenAPI Client & Tool Stub Generator**: Parses OpenAPI 3.x specs (JSON/YAML) into `aide.yaml` tool blocks and typed Python `requests` stubs (`aide openapi-tools`).
- **Reliability & FinOps Suite (`ops/reliability.ts`)**: Circuit Breaker (`closed`/`open`/`half_open`), Token Bucket Rate Limiter, SLA/SLO Error Budget & Burn-Rate Calculator, Z-score Latency Anomaly Detector, and Deterministic Canary Rollout Splitter/Evaluator.
- **Advanced RAG & Data Quality (`rag/advanced.ts`)**: Hybrid BM25 + Vector Reciprocal Rank Fusion (RRF), Shingle/Jaccard Document Deduplicator, Answer Citation & Grounding Verifier, Priority-Aware Context Window Token Packer, and Tabular Dataset Schema/Null-Rate Drift Profiler.
- **Enterprise Security & Privacy (`security/enterprise.ts`)**: Reversible PII Pseudonymizer (`<EMAIL_1>`, `<CPF_1>`, `<SSN_1>`), Multi-Rule Prompt Firewall (`aide firewall`), Tamper-Evident SHA-256 Hash-Chained Audit Log, Data Residency Guard (`AIRGAP`/`BR-LGPD`/`EU-GDPR`/`US-HIPAA`, `aide residency`), and Directory Artifact SBOM Generator (`aide sbom`).
- **Multi-Agent & Release DevEx (`devex/productivity.ts`)**: Multi-Agent Consensus Voter, Parallel DAG Task Wave Planner with cycle detection, Semantic Tool Router, Deterministic Seeded Eval Sampler, and Unified `GO`/`NO_GO` Release Readiness Scorecard (`aide readiness`).
- **Agent Orchestration Primitives (`agents/orchestration.ts`)**: Handoff State Contract Validator, Exponential Backoff Retry with Jitter, TTL Idempotency Store, Execution Guard & Tool Loop Breaker, and Structured Plan-Check-Act Tracker.
- **NLP Eval & Statistical Metrics (`evals/metrics.ts`)**: ROUGE-L LCS Scorer, SQuAD-style Token F1 & Exact Match, Numeric Hallucination Consistency Checker, Response Format Compliance Evaluator, and Two-Proportion A/B Statistical Significance Z-Test.
- **Infrastructure & Ops Automation (`ops/automation.ts`)**: Docker Compose (`--ollama`, `--pgvector`), Kubernetes Deployment+Service (`/healthz`, non-root), and GitHub Actions CI generators (`aide infra compose|k8s|ci`), Cron Human Explainer (`aide cron-explain`), and TCP Port Scanner (`aide port-find`).
- **Document & Data Utilities (`data/documents.ts`)**: Markdown Table-to-JSON Parser, JSONL Stream Validator (`aide jsonl-check`), Fenced Code Block Extractor, Text Readability & Flesch Analyzer, and Unified Diff Patch Generator.
- **Conversation Intelligence (`assistant/conversation.ts`)**: Extractive Conversation Compactor (keeps system + recent turns, summarizes the rest), Keyword Intent Classifier, Entity/Slot Extractor (emails, URLs, ISO dates, `$`/`R$`/`€` amounts, ticket IDs), EN/PT/ES Language Detector, and Prompt Template Linter (`aide prompt-lint`, `aide nlp entities|language`).
- **Code & Config Audit (`security/code-audit.ts`)**: Staged-Diff Secret Scanner (added lines only), Python/TS SQL Injection Pattern Detector, `requirements.txt` Pin Checker, Dockerfile Linter (`:latest`, `ADD <url>`, `curl | sh`, ENV secrets, root user, missing `HEALTHCHECK`), and Live HTTP Security Header Auditor (`aide audit diff|sql|requirements|dockerfile|headers`).
- **Tabular Data & ML Evaluation (`data/tabular.ts`)**: RFC 4180 CSV Parser, Column Statistics Profiler (`aide csv-profile`), Seeded Stratified Train/Test Splitter, Confusion Matrix & Classification Report (per-class P/R/F1, macro-F1), and Row Data Contract Validator.
- **Git Repository Insights (`git/insights.ts`)**: File Churn Hotspots, Contributor Stats, Stale Branch Detector (`aide git-insights hotspots|contributors|stale-branches`), Conventional Commit Linter (`aide commit-lint`), and an advisory Semver Bump Recommender (`aide semver-suggest`) that never edits versions on its own.
- **Workflow State Machines & Reliability (`flows/state-machine.ts`)**: Guarded FSM Runner with Mermaid export, persistent Dead-Letter Queue (`dlq.jsonl`) with replay, Event Deduplication Window, Compensating Saga Runner, and Webhook Fan-Out Batcher.
- **Knowledge Graph & BM25 RAG (`rag/graph-rag.ts`)**: Triple Knowledge Graph Builder, Okapi BM25 Lexical Search (`/api/rag/bm25`), Markdown Heading-Breadcrumb Splitter, Query Synonym Expander, and Retrieval Precision@K / Recall@K / MRR Evaluator.
- **FinOps & Multi-Tenant Governance (`governance/finops.ts`)**: Multi-Tenant Quota Enforcer, Model Pricing Estimator (`aide price`), SLA Error Budget Exhaustion Forecaster, Expiring Policy Waiver Manager (`aide waiver`), and SHA-256 Control Attestations.
- **Workspace DevEx & Live Studio Operations (`devex/workspace-tools.ts`)**: `.env.example` Scanner (`aide env-example`), Prompt Monthly Cost Diff Preview, Project Tree Stats (`aide tree-stats`), JSON↔YAML Converter (`aide convert`), and Live **Operations & Intelligence** panel in AIDE Studio Home (`aide ops-snapshot`, `/api/ops/snapshot`).
- **Real-Time Collaborative Project Editing, Colored Cursors, Follow User & Time-Travel Session DVR (`collab/realtime.ts`, `collab/session-dvr.ts`)**: Multi-user simultaneous file editing in **AIDE Studio Web** over Server-Sent Events (`/api/collab/stream`), live presence avatars with click-to-**Follow User** mode, inline colored remote cursors & selections in Monaco, automatic 3-way line merge written directly to Git-backed project files, and durable **Time-Travel Session DVR** recording/scrubbing (`aide dvr list|scrub|export`).
- **Portable SLM & CI-Only Test Mock Plugins (`plugins/portable-slm`, `plugins/test-mock`)**: Run real ultra-lightweight CPU-friendly SLMs (`aide-slm:latest` 507MB on Hugging Face `roanbrasil/aide-slm`, `qwen2.5-coder:0.5b`, `gemma3:1b`, `llama3.2:1b`) anywhere with zero cloud calls (`aide slm catalog|status|chat`), or use the opt-in deterministic Test Mock / Cassette plugin for GPU-less CI (explicitly stamped `isMock: true` & `productionBlocked: true`, `aide mock-plugin respond|record|replay`).
- **Mission Control & Agent Office 3D (`agents/mission-control.ts`, `office.js`)**: Visual Antigravity-style Mission Control + animated isometric 3D Agent Office workspace (`Mission 3D`) in AIDE Studio Web & Desktop orchestrating **AIDE-SLM**, **Claude Code (`claude`)**, **OpenAI Codex CLI (`codex`)**, and **Gemini CLI (`gemini`)** side-by-side (`aide mission drivers|run|list`).
- **Continuous Auto-Distillation to `aide-slm` (`mlops/distill.ts`)**: 1-click capture of approved Claude/Codex/Gemini mission outputs into deduplicated, PII-redacted SFT JSONL datasets ready to re-train your local `aide-slm` (`aide distill capture|stats`).
- **Ephemeral Container Sandbox (`security/container-sandbox.ts`)**: Hardened Docker/Podman isolation (`--rm --network=none --cap-drop=ALL --read-only`) mounting only a single task worktree (`aide container-sandbox check|spec`).

---

## Workspace Packages

| Package | Description |
| :--- | :--- |
| [`@aide-ide/core`](packages/core) | Project loader, Ajv JSON Schema validator, lossless Python/TS graph sync (18 blocks), Eval runner, Policy & Security scanners, Flow/Hook/Event Bus engines, Importers, Specs, Local History, Published Web Apps, Delivery Pipeline, AI Assistant layer, and public `PluginRegistry` |
| [`@aide-ide/cli`](packages/cli) | Headless `aide` CLI with 100% parity for CI/CD and air-gapped client environments |
| [`@aide-ide/studio`](packages/studio) | Local HTTP server + interactive Visual IDE (**Home**, **Build**, **Board**, **AI Studio**, **Plugins**, **Evals**, **Guard**, **Ship**, Monaco Editor + Tab FIM, Streaming AI Assistant, Published App `/app`, Integrated Terminal) |
| [`packages/desktop`](packages/desktop) | Native Electron Desktop IDE with automated Linux (`.AppImage`, `.deb`), macOS (`.dmg`, `.zip`), and Windows (`.exe`) installers |
| [`@aide-ide/vscode`](packages/vscode-extension) | VS Code extension registering JSON Schemas, inline policy diagnostics, native AI Chat panel, Tab FIM `InlineCompletionItemProvider`, and embedded AIDE Studio webview |
| [`crates/`](crates) | Rust parity engine (`aide-core`, `aide-cli`) validating schemas, graphs, and guardrails in lockstep via `scripts/parity.mjs` |
| [`examples/insurance-claims-agent`](examples/insurance-claims-agent) | Complete FDE reference project with 12 discovered client systems, 50-case eval dataset, PII guardrails, Jira/Slack hooks, MCP config, Custom Assistants, Agent Squad, Kanban Board, Feature Spec, and VPC deploy target |
| [`examples/fastapi-squad`](examples/fastapi-squad) | Multi-agent software engineering squad (**Functional Analyst**, **Software Architect**, **Python FastAPI Dev**, **QA Engineer**) with Kanban Board, 4-node Agent Graph, real **FastAPI** Task Tracker REST API (`app/`), and live `TestClient` QA suite (`tests/test_api.py`) |

---

## Developed by Daath AI — Community Edition

<p align="left">
  <a href="https://daath.ai">
    <img src="assets/daath-logo.png" alt="Daath AI" width="56" align="left" style="margin-right: 14px;" />
  </a>
  <strong>AIDE</strong> is actively developed by <a href="https://daath.ai"><strong>Daath AI</strong></a>. This repository is the open-source <strong>Community Edition</strong>, licensed under the <strong>Apache 2.0 License</strong>. Contributions of new plugins, connectors (MCP, ServiceNow, Linear, PagerDuty), evaluators, and language parsers are very welcome!
</p>

<br clear="left" />

See [CONTRIBUTING.md](CONTRIBUTING.md), [docs/architecture.md](docs/architecture.md), [docs/TUTORIALS.md](docs/TUTORIALS.md), [docs/FASTAPI-SQUAD-GUIDE.md](docs/FASTAPI-SQUAD-GUIDE.md), [docs/PLUGINS.md](docs/PLUGINS.md), and our open [GitHub Issues](https://github.com/roanbrasil/aide/issues) to get started.
