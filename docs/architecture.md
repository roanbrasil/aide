# AIDE Architecture

## Overview

AIDE (Artificial Intelligent Development Environment) is built around a **single Git-versioned project model** (see the [project model](gallery.md#project-model-layout)) that several surfaces read and write:

```mermaid
flowchart LR
  subgraph Surfaces
    CLI["CLI<br/>@aide-ide/cli"]
    Studio["Studio (browser UI)<br/>@aide-ide/studio"]
    Desktop["Desktop app (Electron)<br/>@aide-ide/desktop"]
    Ext["IDE extension<br/>@aide-ide/vscode"]
  end
  Core["Core<br/>@aide-ide/core"]
  Rust["Rust engine<br/>crates/aide-core, aide-cli"]
  Runtime["Runtime adapters<br/>Python and TypeScript runners"]
  Project[("Project folder<br/>aide.yaml, agents, evals, policies...")]
  CLI --> Core
  Studio --> Core
  Desktop --> Studio
  Ext --> Core
  Core --> Project
  Core --> Runtime
  Runtime --> Project
  Rust -. same schemas, parity tests .-> Project
```

1. **Headless CLI (`@aide-ide/cli`)**: validation, eval runs, policy checks, security scan, `aide verify`, automation flows, hooks and release packaging, for CI and air-gapped environments.
2. **Studio (`@aide-ide/studio`)**: local HTTP server (`127.0.0.1`, per-session token) plus the browser UI with 8 sidebar workspaces: **Home**, **Build** (Agent Graph, flows, code, notebooks, streaming AI Assistant, Tab FIM completion), **Board** (Kanban synced with GitHub/GitLab/Jira, Agent Squads, Autopilot), **AI Studio** (Video Storyboards, ComfyUI/Wan 2.2/VoxCPM2/FFmpeg plugins), **Plugins** (Plugin SDK, Git/Folder installer, AIDE Hub Marketplace, Webhooks), **Evals**, **Guard** (policies, security, compliance packs, Validate), and **Ship** (Delivery Pipeline & Published App `/app`).
3. **Desktop (`@aide-ide/desktop`)**: Electron shell. With no project open it shows a welcome window (new project from a template, open project, open sample, recent projects). Each project opens in its own window with its own Studio server on a free local port, like a traditional IDE: opening another project opens another window, and opening a project that is already open focuses its window. `scripts/desktop-smoke.mjs` drives the real app in CI.
4. **IDE extension (`@aide-ide/vscode`)**: JSON Schemas, inline policy diagnostics, native AI Chat panel, Tab FIM `InlineCompletionItemProvider`, and the Studio webview inside an existing IDE.
5. **Rust engine (`crates/`)**: the engine is being moved to Rust for the IDE itself (stage 1: validate, policy check, graph inspect across all 18 block kinds). A parity script (`scripts/parity.mjs`) runs the same 8 projects through both engines and compares the output in CI.

## Core modules (`packages/core/src`)

| Module | Job |
| --- | --- |
| `project`, `lint` | Load the project, project modes (`agent`, `rag`, `ml`, `dl`, `notebook`, `code`, `media`, `governance`, `blank`), validate every file against JSON Schemas |
| `graph` | Lossless bidirectional Agent Graph sync (18 block kinds across Control, Agents, Data, Safety) for Python & TypeScript |
| `models`, `harness`, `completion` | Unified `ModelProvider` layer, Model Gateway (routing, sensitivity local-only enforcement, fallback chains, SHA-256 cache, record/replay cassettes, hard-stop budgets, structured JSON repair), agent graph runners, and local-first `<300ms` FIM inline completion |
| `assistant`, `context`, `autopilot` | Streaming Chat + multimodal transcripts, `#context` providers + `.aide/rules/*.md`, policy-gated lifecycle tools, plan-first Builder with per-hunk diffs & 1-step checkpoints, Inline AI Editing, Custom Assistants, Agent Squads, Git-first Kanban Board + live GitHub/GitLab/Jira sync, parallel `git worktree` Agents Manager & Autopilot |
| `mcp`, `protocols` | Native MCP stdio/HTTP client with `<untrusted_mcp_output>` defense; Agent-as-API server with OpenAPI 3.1, A2A Agent Card & JSON-RPC 2.0, AG-UI SSE streams, and **Google A2UI v1.0** declarative JSONL surfaces |
| `evals`, `perf`, `ml`, `mlops` | Real agent regression eval suites, multi-turn conversational evals, datasets & AnnotationQueue; concurrent Load & Latency Testing with `p50`/`p95`/`p99` regression gates; deterministic fixed-seed AutoML with explainability, fairness metrics & code export; and **Model Registry & MLOps Serving** (`.aide/model-registry.yaml`, SHA-256 digests, stage promotion, `Modelfile`/`vllm-serve.yaml`) |
| `rag`, `debug`, `knowledge`, `learn` | **Vector Store & RAG Pipeline** (chunking, live Ollama `bge-m3` embeddings + air-gap fallback, cosine-similarity collections, `pgvector`/`Qdrant`/`Chroma`/`Milvus` catalog), **Agent Step-Through Debugger** (conditional node breakpoints, per-frame state diffs), **Local Knowledge Base** (`knowledge/*.md` + RAG sync), and **Interactive FDE Playbooks** (`#113`) |
| `policies`, `security`, `secrets`, `governance`, `approvals`, `auth`, `observability` | Guardrails & runtime prompt-injection defense, SARIF 2.1.0 scanner, automated **OWASP LLM Top 10 Red-Teaming**, AI BOM & supply-chain checks, encrypted `SecretStore`, System Cards, Compliance Framework Packs (EU AI Act, NIST AI RMF, ISO 42001, Canada DADM), durable HITL `ApprovalQueue`, Enterprise SSO/RBAC, and **OpenTelemetry GenAI (`gen_ai.*`) OTLP** trace export |
| `events`, `flows`, `hooks`, `connectors`, `cloud` | Pluggable EDA Event Bus (durable JSONL with PII redaction, contract-validated dispatch, time-travel replay), n8n-style flows, lifecycle hooks, HMAC-SHA256 Inbound/Outbound Webhooks, 14-provider Connected Accounts Hub, and Cloud Database Tunnels (SSH Bastion, AWS SSM, GCP IAP, Kubernetes, Cloudflare Zero Trust) |
| `data`, `media`, `specs`, `history`, `publish`, `deploy`, `importers` | Feature Store point-in-time joins & PII lineage, REST/GraphQL/SQL Explorer, AI Media & Video Storyboard Studio (ComfyUI, Wan 2.2, VoxCPM2, FFmpeg), Spec-Driven Development, content-addressed Local History, Published Web App (`/app`), `local → test → production` Delivery Pipeline, **Edge & Embedded Deployment Targets** (Jetson Orin, Raspberry Pi 5, ARM64/x64 air-gap, WASM, Mobile ONNX), and n8n/Flowise importers |
| `server`, `support`, `schedule` | **Production Headless Server** (`/healthz`, `/readyz`, Prometheus `/metrics`, Bearer auth, persistent `/v1/jobs` queue), **Sanitized Diagnostics Bundles** + **Environment Preflight Doctor**, and **Cron Scheduler** (`.aide/schedules.yaml`, next-run UTC calculator, durable run logs) |
| `prompts`, `memory`, `watch`, `git`, `design`, `backup` | **Prompt Registry & A/B Diff**, **Agent Episodic/Semantic Memory Store**, **Project File Watcher (`#84`)**, **Git Release Notes Generator**, **Mermaid Architecture Diagram Generator (`#101`)**, **SHA-256 Workspace Backup Snapshots**, **Tool Sandbox**, **Eval Diff**, **Structured JSON Repair**, **Secret Rotation Auditor**, **License Scanner**, **Env Profiles**, **Project Health**, and **OpenAPI Tool Generator** |
| `ops`, `devex` | **Reliability Suite** (Circuit Breaker, Rate Limiter, SLO Error Budget, Latency Anomaly Detector, Canary Rollout), **Advanced RAG** (Hybrid RRF, Deduplicator, Grounding Verifier, Token Budget Packer, Dataset Drift), **Enterprise Security** (Reversible PII Pseudonymizer, Prompt Firewall, Hash-Chained Audit Log, Data Residency Guard, Artifact SBOM), **DevEx** (Multi-Agent Consensus, Parallel DAG Planner, Semantic Tool Router, Seeded Eval Sampler, Release Readiness Scorecard), **Orchestration** (Handoff Validator, Retry/Backoff, Idempotency, Loop Breaker, Plan Tracker), **NLP Metrics** (ROUGE-L, Token F1, Numeric Consistency, A/B Z-Test), **Infra Generators** (Docker Compose, Kubernetes, GitHub Actions), and **Document Tools** (Markdown Tables, JSONL Validator, Code Extractor, Readability, Unified Diff) |
| `assistant/conversation`, `security/code-audit`, `data/tabular`, `git/insights` | **Conversation Intelligence** (compaction, intent, entities, language, prompt lint), **Code & Config Audit** (diff secrets, SQL injection, pinning, Dockerfile, live HTTP headers), **Tabular & ML Eval** (CSV, profiling, stratified split, classification report, row contracts), and **Git Insights** (hotspots, contributors, stale branches, Conventional Commits, advisory semver) |
| `flows/state-machine`, `rag/graph-rag`, `governance/finops`, `devex/workspace-tools` | **Workflow Primitives** (FSM, DLQ replay, dedup, Saga, batcher), **Graph & BM25 RAG** (triples, Okapi BM25, Markdown breadcrumbs, query expansion, MRR/P@K), **FinOps & Governance** (multi-tenant quotas, pricing, budget forecast, policy waivers, SHA-256 attestations), and **Workspace DevEx** (`.env.example`, prompt cost diff, tree stats, JSON↔YAML, Studio Ops Snapshot) |
| `ops/environments`, `mlops/ops-scorecard`, `mlops/experiments`, `harness/sessions`, `toolchain/lsp-probe`, `templates/custom` | **v1.0.0 Environments, Ops Scorecard, ML Experiments, Resumable Sessions, LSP Probe & Custom Templates (`#58`, `#57`, `#47`, `#37`, `#46`, `#50`)** — Multi-env (`local`/`on-prem`/`cloud`) HTTP probe with closed-network guard, MLOps/LLMOps/AIOps scorecard, JSONL experiment tracking & CSV profiling, resumable permission-gated harness sessions with checkpoints, Python/Rust/TS LSP probe, and custom project templates |
| `ecosystem/daath-stack`, `ecosystem/ayllu-ops`, `studio/public/ecosystem.js` | **Daath AI Ecosystem — Idea · Ayllu Mission Ops · Chaski · AI-Native-Protocol (`anp/1.0`)** — Dedicated pure-DOM **Ecosystem** Studio workspace, real Git candidate snapshot, single-owner ticket leases with receipt-verified handoff, separate `transport`/`heartbeat`/`progress` liveness timestamps, 3-independent-review clean-SHA release gate, Chaski semantic store, ANP DID cards & HMAC envelopes, and `aide idea` scaffolder |
| `ops/v100-mcp-debug-discover` | **v1.0.0 MCP 2026-07-28 Server, Debug Pins, Remote Tunnel, Governance Sync & Discovery (`#39`, `#29`, `#38`, `#42`, `#55`, `#28`)** — JSON-RPC 2.0 AIDE MCP Server (`/api/mcp/rpc`), step-output pinning & replay (`/api/debug/pins`), Cloudflare Tunnel remote access spec, NIST/EU AI Act governance sync, and FastAPI/Express/SQL discovery scanner |
| `governance/owasp-bom-ci`, `ops/notebook-importers-cf` | **v1.0.0 Compliance, NotebookLM, Importers & Edge (`#53`, `#54`, `#56`, `#49`, `#45`, `#30`, `#27`, `#40`)** — Versioned **OWASP LLM & Agentic Top 10** rule packs, **CycloneDX AI-BOM & Signed Evidence Bundle**, **CI Compliance Gate**, **Source-Grounded Research Notebook**, **Cloudflare Workers Target**, **LangGraph/CrewAI Importer**, **OTLP → Eval Cases**, and **Studio Layout State** |
| `ops/v100-reliability-pack` | **v1.0.0 Reliability & Governance Pack (`#60`, `#71`, `#94`)** — Plugin SHA-256 Trust Store, Bounded Agent Harness Loop & Infinite-Oscillation Breaker, Guided Onboarding Readiness Inspector, Token/Cost Circuit Breaker, Golden Prompt Snapshot Tester, and 14-endpoint Live HTTP E2E Suite |
| `harness/live-stream`, `flows/flow-editor`, `mlops/automl-catalog` | **v1.0.0 Live Canvas SSE (`#59`), Flow DAG Editor (`#74`), Project Catalog (`#97`) & Classical ML AutoML (`#98`)** — Per-node SSE execution events, lossless `flows/*.yaml` CRUD with Kahn cycle detection, 7-type project catalog, and dependency-free tabular AutoML (`k-NN`, `nearest-centroid`, `majority`) |
| `packages/tauri-desktop`, `packages/vscode-extension` | **v1.0.0 Wave 3 Native Desktop & IDE Integration (`#120`, `#121`)** — **Tauri 2 Native Desktop Shell** embedding `crates/aide-studio` in-process without Electron/Node + upgraded **VS Code Extension** (`aide.openMissionControl`, `aide.openArenaLab`, `aide.validateRust`) |
| `ops/v100-ai-frontier` | **v1.0.0 Wave 2 AI Frontier (`#109`)** — Closed-loop **Auto-Retrain SLM** pipeline & regression promotion gate, **Browser Computer-Use Agent** with SSRF/allowlist guard & DVR recording, **Voice-to-Code** local STT/TTS probe, and HMAC-signed **Slack/Discord/Telegram HITL Approval Bridges** |
| `devex/ide-ux`, `studio/public/ide-ux.js` | **v1.0.0 Wave 1 IDE UX (`#66`, `#69`, `#70`, `#73`, `#127`)** — Trust-gated **Integrated Terminal** (`/api/terminal/exec`), **Visual Rules/Skills/Hooks Editor** (`/api/agent-context`), deterministic **Canvas Undo/Redo** stack, and **Preferences + i18n** (`en`, `pt-BR`, `es`, `fr`) |
| `ops/v090-wave4`, `crates/aide-studio` | **v0.9.0 Wave 4 Federation, Air-Gap Bundles & Rust Metrics/SSE (`#264`)** — SHA-256-verified **Air-Gap Bundle Export/Import**, **Multi-Repo Workspace Federation** cross-repo search, **Regression Watchdog**, and Rust Stage 2 Prometheus `/metrics` + SSE `/api/stream` |
| `ops/v090-wave3` | **v0.9.0 Wave 3 Telemetry, Rubrics & Auto-Fix (`#263`)** — Live Telemetry & SLA Dashboard (`/api/telemetry/live`), Custom Eval Rubric Builder & Scorer (`.aide/rubrics/`), Test-Fail → Patch → Re-Test **Auto-Fix Loop**, and Live JSONL Event Inspector (`/api/events/inspect`) |
| `ops/v090-wave2`, `studio/public/arena.js` | **v0.9.0 Wave 2 Arena Lab UI & Core Governance** — Interactive **Arena Lab** Studio workspace + **Prompt A/B Matrix**, **Context Window Budget Planner**, **Tool-Call Schema Coercer**, **Reversible PII Vault**, **Multi-Agent Quorum Voter**, **C2PA-Style Artifact Provenance Signer**, **SLA Burn-Rate Calculator**, **Conventional Commit Synthesizer**, **`.env` Drift Checker**, and **GPU VRAM Estimator** |
| `ops/swarm-arena`, `devex/mobile-voice-git` | **v0.9.0 Wave 1 Intelligence & DevEx** — Multi-Model Side-by-Side **Arena & ELO Leaderboard**, Cost/Latency **Model Router**, **Prompt Injection Firewall**, Disk-Backed **Semantic Cache**, Bilingual **Voice Command Parser** (EN/PT), **Git Diff PR Reviewer**, **Codebase Blast-Radius Graph**, **Mobile Companion HMAC Pairing**, and **Speedscope Flamegraph Exporter** |
| `crates/aide-studio` | **Rust Stage 2 Native Studio HTTP Server (`#119`)** — Zero-bloat `std::net::TcpListener` HTTP/1.1 server with instant startup, session token auth, path-traversal-hardened file I/O, static UI serving, and native `aide-core` `/healthz`, `/api/project`, `/api/validate`, `/api/policy`, `/api/graphs`, `/api/files` |
| `ui/a2ui` | **A2UI Generative Canvas Widgets** (XSS-safe declarative `a2ui/v1` component catalog: `metric_grid`, sortable `table`, `chart_bar`, `approval_form`, `checklist`, `diff_preview`, `code_block`, `callout`, `action_bar` with persisted `.aide/runs/a2ui/` actions) |
| `collab` | **Real-Time Collaborative Project Editing & Time-Travel Session DVR** (`CollabWorkspaceSession`, SSE `/api/collab/stream`, inline colored Monaco cursors & selections, **Follow User** mode, 3-way line merge, and JSONL frame-by-frame **Session DVR** scrubbing/diffing) |
| `agents/mission-control`, `mlops/distill`, `security/container-sandbox` | **Mission Control & Agent Office 3D** (external CLI orchestration for Claude Code, Codex, Gemini & AIDE-SLM), **Continuous Auto-Distillation** (PII-redacted SFT capture), and **Ephemeral Container Sandbox** (hardened Docker/Podman `--network=none --cap-drop=ALL`) |
| `plugins`, `hub` | Public `PluginRegistry`, VS Code/IntelliJ-style Plugin SDK (`aide-plugin.json`, dynamic `activate(registry, context)` loader, Git/folder installer), and offline-first AIDE Hub Marketplace |
| `validate`, `notebook`, `snippets`, `search`, `templates`, `toolchain` | Validate hub, notebooks, code snippets, project search & replace, project templates, interpreter selection |

## Execution

`runtime/aide_runner.py` and `aide_runner.mjs` execute an agent graph step by step and report the input, output, error and duration of every node as JSON. Evals, the Run button and the harness all use these runners, so a failing agent fails the eval and blocks the release.

## Validation

`runValidation()` (CLI: `aide verify`, Studio: Guard, Validate all) runs schemas, policies, security scan and every eval suite, and lists the checks that are still planned. In the `regulated` profile a skipped check fails the result. See issue #152 for the roadmap.

## Bidirectional Canvas ↔ Code Sync

`packages/core/src/graph/sync.ts` parses `@aide.node(...)` decorators in Python and `aide.node(...)` declarations in TypeScript along with `agent.connect(...)` edges into a canonical `AgentGraph`.

When a developer adds, renames, or repositions nodes on the visual canvas, `syncAgentGraphToSource()` updates decorators and graph edges in-place while preserving surrounding comments, imports, and handler bodies.

## Plugin API

All native lifecycle modules (`discover`, `build`, `evaluate`, `harden`, `deploy`, `operate`), evaluators (`contains`, `regex`, `no_pii_leak`, `tool_called`, `latency_ms`, `exact_field`), and hook actions (`jira.create_ticket`, `jira.close_ticket`, `slack.notify`, `aide.run_evals`, `webhook.post`) register through `PluginRegistry` (`packages/core/src/plugins/registry.ts`).

Third-party plugins use the exact same `AidePlugin` contract to add custom evaluators, MCP connectors, or enterprise ticketing integrations.
