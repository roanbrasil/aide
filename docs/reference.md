# CLI & Studio API Reference

Every capability in AIDE has **100% headless CLI parity** and a corresponding local HTTP endpoint in **AIDE Studio** (`127.0.0.1`).

---

## Core Lifecycle & Validation

| Command | Studio API | Description |
| :--- | :--- | :--- |
| `aide validate` | `GET /api/validate` | Validate all YAML specs against cached JSON Schemas and cross-references with line numbers |
| `aide migrate [--to aide/v1] [--dry-run]` | — | Migrate `apiVersion` across `aide.yaml` and typed project YAML files |
| `aide policy check [--sarif]` | `GET /api/policies` | Whole-project PII/secret scan (CPF/CNPJ/Luhn), tool allowlist, network, `minCoverage`, inline suppressions & SARIF 2.1.0 export |
| `aide deploy approve --target <id> --by <name>` | — | Record human release approval bound to current Git commit SHA |
| `aide deploy pack [--target <id>] [--force --force-reason <text>]` | `POST /api/deploy/pack` | Enforce gates and build hardened air-gap bundle (`app/`, Dockerfile, Helm/Terraform/binary, CycloneDX SBOM, checksums, optional Ed25519 signature) |
| `aide deploy verify --bundle <dir> [--public-key <pem>]` | — | Verify bundle SHA-256 checksums, SBOM/manifest presence, and Ed25519 signature |
| `aide eval run [--suite <id>]` | `POST /api/evals/run` | Execute real agent eval suites (`json_contract`, scoped `node`/`field`, `tool_args`, `trajectory`, `semantic_similarity`). A suite with no cases fails and blocks a deploy |
| `aide eval diff <runA> <runB> [--markdown] [--allow-removed-cases]` | — | Compare two eval runs and fail CI on case-level regressions, removed cases and repeated case IDs |
| `aide eval baseline <save|check> [--suite <id>] [--format junit\|sarif\|markdown] [--allow-removed-cases]` | — | Save/enforce committed baselines in `evals/baselines/`. `check` fails when a baseline case is missing from the run; save the baseline again, or use `--allow-removed-cases`, if you removed it on purpose |
| `aide eval report [--run <id>] [--format junit\|sarif\|markdown]` | — | Export eval run reports with Wilson 95% confidence intervals |
| `aide flow approve <approvalId> --by <name> [--decision approve\|reject]` | — | Decide a pending flow human-approval gate before `aide flow resume` |
| `aide hooks trigger <event> [--payload '<json>'] [--dry-run]` | — | Evaluate `when:` filters, deduplicate tickets, run real `aide.run_evals`, and queue offline outbox |
| `aide hooks outbox \| install-git-hook [pre-push\|pre-commit]` | — | Inspect offline connector outbox or install executable Git hooks |
| `aide plugin add <path-or-pkg> \| list \| load` | — | Declare and load offline third-party plugins (including `custom:*` evaluators) |
| `aide coworker plan\|run [--prompt "<goal>"]` | `POST /api/coworker/run` | Multi-agent FDE Coworker readiness audit & approval checkpoints |
| `aide integrations list\|audit` | `GET /api/integrations/hub` | Universal Enterprise Connector Hub catalog (18 connectors) & network/env audit |
| `aide bpmn export-flow\|export-agent\|import\|import-spec\|lint\|mermaid\|runbook\|simulate\|codegen\|bundle\|diff\|templates\|new [--out <path>] [--target gha\|k8s\|terraform\|openapi\|asyncapi\|chaski\|langgraph\|crewai\|temporal] [--against <file\|ref>]` | `GET /api/bpmn/templates`, `POST /api/bpmn/convert`, `POST /api/bpmn/import-spec`, `POST /api/bpmn/diff` | Bidirectional Flow/Agent/OpenAPI/AsyncAPI ↔ BPMN 2.0 XML (`urn:aide:bpmn:v1`), `aide:*` round-trip, lint + quick-fixes, Mermaid, Markdown Runbook, **9 codegen targets**, 13-artifact **`bundle`** pack, token simulation (UI + CLI), semantic Git diff, layered auto-layout, and **13 multi-domain templates** (including `factory-delivery`) |
| `aide toolbox [--json]` | — | Dev Swiss-army cheat sheet with project counts, runtime status & copy-paste commands |
| `aide factory [status\|init] [--force] [--json]` | `GET /api/factory/status` | Real-time Agentic Software Factory Control Tower snapshot & 1-command scaffolding (`board.yaml` + `processes/factory-delivery.bpmn`) |
| — | `GET /api/kalmar/runs`, `GET /api/kalmar/diff` | Read `.kalmar/runs.jsonl` experiment tracking runs, summaries, and pairwise run metric/param/tag deltas |
| `aide multiturn list\|run` | `GET /api/multiturn/suites`, `POST /api/multiturn/run` | Run multi-turn conversational evaluations with history |
| `aide redteam probes\|run` | `GET /api/redteam/probes`, `POST /api/redteam/run` | Run automated OWASP LLM Top 10 Red-Teaming suite |
| `aide compliance list\|check\|export` | `/api/compliance/*` | Check EU AI Act, NIST AI RMF, ISO 42001 & Canada DADM packs |
| `aide verify [--profile regulated]` | `POST /api/verify` | Unified verification gate across schemas, policies, security, and evals |

## Agents, Squads, Kanban & Debugging

| Command | Studio API | Description |
| :--- | :--- | :--- |
| `aide squad list` | `GET /api/squads` | List multi-agent squads and role handoffs |
| `aide board list\|add\|connect\|sync` | `/api/board/*` | Manage `.aide/board.yaml` and sync GitHub/GitLab/Jira issues |
| `aide debug run [--break node]` | `POST /api/debug/run` | Step-through debugger with conditional node breakpoints & state diffs |
| `aide profile` | `POST /api/profile/run` | Profile per-node latency share and bottleneck recommendations |
| `aide memory list\|remember\|recall\|clear` | `GET/POST /api/memory` | Persistent episodic & semantic agent memory |
| `aide prompts list\|save\|diff` | `/api/prompts*` | Semantic-versioned prompt templates with `{{var}}` rendering & diffs |

## Local Models, RAG, Fine-Tuning & MLOps

| Command | Studio API | Description |
| :--- | :--- | :--- |
| `aide local-models status\|recommend\|benchmark` | `/api/local-models/*` | Inspect CPU/RAM/GPU (`nvidia-smi`), live Ollama models & tok/s benchmark |
| `aide gateway config\|route\|usage\|cache` | `/api/gateway/*` | Model routing, local-only sensitivity, fallback chains, budgets & cache |
| `aide rag providers\|collections\|ingest\|query` | `/api/rag/*` | Document chunking, Ollama `bge-m3` embeddings & cosine-similarity search |
| `aide kb list\|add\|search\|sync-rag` | `/api/kb/*` | Git-versioned Markdown Knowledge Base with 1-click RAG sync |
| `aide registry list\|register\|promote\|compare` | `/api/registry/*` | Model Registry with SHA-256 digests, stage promotion & serving configs |
| `aide finetune scaffold` | `POST /api/finetune/scaffold` | SFT JSONL audit + `train_lora.py`, `axolotl.yaml`, and `Modelfile` |
| `aide automl run` | `POST /api/automl/run` | Deterministic fixed-seed AutoML with fairness & code export |

## Protocols, Plugins, Cloud Tunnels & Operations

| Command | Studio API | Description |
| :--- | :--- | :--- |
| `aide expose` / `aide a2ui` | `/api/protocols/*`, `/api/a2ui/*` | OpenAPI 3.1, A2A JSON-RPC, AG-UI SSE & Google A2UI v1.0 |
| `aide plugin init\|list\|load\|install\|doctor` | `/api/plugins/*` | VS Code/IntelliJ-style Plugin SDK & marketplace |
| `aide webhook list\|add\|add-inbound\|trigger` | `/api/webhooks/*` | HMAC-SHA256 signed outbound & inbound webhooks |
| `aide tunnel tools\|list\|add\|start\|stop` | `/api/tunnels/*` | SSH Bastion, AWS SSM, GCP IAP, Kubernetes & Cloudflare DB tunnels |
| `aide storyboard list\|create\|plugins\|export` | `/api/storyboard/*` | AI Video Storyboards (ComfyUI, Wan 2.2, VoxCPM2, FFmpeg) |
| `aide edge presets\|pack` | `/api/edge/*` | Edge packaging (Jetson Orin, Raspberry Pi 5, ARM64/x64, WASM, ONNX) |
| `aide serve [--port 4330]` | `GET /api/jobs` | Production Headless Server (`/healthz`, `/readyz`, `/metrics`, `/v1/jobs`) |
| `aide schedule list\|add\|remove\|run-now` | `/api/schedules*` | 5-field Cron scheduler with durable execution logs |
| `aide traces list\|capture` | `GET /api/traces` | OpenTelemetry GenAI (`gen_ai.*`) OTLP trace export |
| `aide cost summary\|record\|export-csv` | `GET /api/costs/summary` | Token & cost ledger with CSV export |
| `aide preflight` / `aide support bundle` | `/api/support/*` | Environment preflight doctor & sanitized diagnostics bundles |
| `aide diagram` / `aide changelog` / `aide backup` | `/api/design/diagram`, `/api/git/changelog`, `/api/backup/create` | Mermaid architecture diagrams, Git changelogs & SHA-256 backups |
| `aide sandbox check\|run` / `aide licenses` / `aide secret-audit` | `/api/sandbox/check`, `/api/security/licenses`, `/api/secrets/audit` | Command allowlist filter (not isolation; use `container-sandbox` for untrusted code), dependency/license scanner & secret rotation auditor |
| `aide health` / `aide eval-diff` / `aide env` | `/api/project/health`, `/api/evals/diff`, `/api/env` | Graph health score (0–100), eval regression diff & `dev/staging/prod` profiles |
| `aide webhook-sign` / `aide openapi-tools` | `/api/webhooks/sign`, `/api/protocols/openapi-tools`, `/api/chat/export`, `/api/models/structured-validate` | HMAC-SHA256 signing, OpenAPI → Python tool stubs, chat SFT/HTML export & JSON schema repair |
| `aide firewall` / `aide residency` / `aide sbom` | `/api/firewall/check`, `/api/residency/check`, `/api/sbom` | Prompt injection firewall, `AIRGAP`/`LGPD`/`GDPR`/`HIPAA` residency guard & SHA-256 SBOM |
| `aide readiness` | `/api/readiness`, `/api/rag/grounding`, `/api/dag/plan` | Unified `GO`/`NO_GO` release scorecard, RAG grounding verifier & parallel DAG wave planner |
| `aide infra compose\|k8s\|ci` | `/api/infra/compose`, `/api/infra/k8s`, `/api/infra/ci` | Generate Docker Compose (Ollama + pgvector), Kubernetes manifests & GitHub Actions CI |
| `aide cron-explain` / `aide port-find` / `aide jsonl-check` | `/api/evals/metrics`, `/api/data/readability`, `/api/data/jsonl-check` | Cron explainer, TCP port scanner, JSONL validator, ROUGE-L/Token F1/Numeric consistency & readability |
| `aide nlp entities\|language` / `aide prompt-lint` | `/api/nlp/analyze`, `/api/prompts/lint`, `/api/chat/compact` | Entity & intent extraction, EN/PT/ES detection, prompt template linting & conversation compaction |
| `aide audit diff\|sql\|requirements\|dockerfile\|headers` | `/api/audit/diff`, `/api/audit/dockerfile` | Diff secret scan, SQL injection patterns, dependency pinning, Dockerfile lint & live HTTP header audit |
| `aide csv-profile` | `/api/data/csv-profile`, `/api/ml/classification-report` | RFC 4180 CSV parsing, column profiling, stratified split, confusion matrix & row contracts |
| `aide git-insights` / `aide commit-lint` / `aide semver-suggest` | `/api/git/insights`, `/api/git/commit-lint` | Churn hotspots, contributors, stale branches, Conventional Commits & advisory semver bumps |
| `aide ops-snapshot` / `aide tree-stats` / `aide env-example` | `/api/ops/snapshot`, `/api/project/tree-stats`, `/api/project/env-example` | Live Studio Operations dashboard, codebase line stats & `.env.example` generator |
| `aide convert` / `aide price` / `aide waiver` | `/api/config/convert`, `/api/rag/bm25`, `/api/governance/waivers` | JSON↔YAML converter, BM25 search, model cost estimator & expiring policy waivers |
| *(Web / Studio Live)* | `GET /api/collab/stream`, `POST /api/collab/edit`, `POST /api/collab/cursor`, `GET /api/collab/peers` | Real-time Google Docs-style multi-user editing, 3-way line merge & live presence avatars |
| `aide slm catalog\|status\|chat` / `aide mock-plugin` | `/api/slm/status`, `/api/slm/chat`, `/api/mock-plugin/respond` | CPU-friendly Portable SLM plugin (`aide-slm:latest`) & CI-only Mock/Cassette plugin (`isMock: true`) |
| `aide env\|ops-scorecard\|experiments\|lsp-probe\|custom-templates` | `/api/environments*`, `/api/ops/scorecard`, `/api/ml/experiments`, `/api/ml/profile-csv`, `/api/harness/sessions`, `/api/lsp/probe`, `/api/templates/custom` | Multi-env targets (`#58`), MLOps/LLMOps/AIOps scorecard (`#57`), ML experiment tracking & CSV profiler (`#47`), resumable harness sessions (`#37`), Python/Rust LSP probe (`#46`) & custom templates (`#50`) |
| `aide idea\|ayllu\|chaski\|anp` | Studio **Ecosystem** (`ecosystem.js`), `/api/ecosystem/ayllu/ops\|lease\|handoff\|review`, `/api/ecosystem/chaski/*`, `/api/ecosystem/anp/*`, `/api/ecosystem/idea-scaffold` | Idea-to-Project scaffolder, Ayllu Mission Ops (ticket leases, separate liveness timestamps, receipt-verified handoff, 3-review release gate), Chaski semantic store & ANP (`anp/1.0`) DID + signed envelopes |
| `aide discover\|mcp-server-manifest` | `/api/mcp/rpc`, `/api/debug/pins`, `/api/remote/tunnel`, `/api/governance/sync`, `/api/discover/scan` | MCP `2026-07-28` server (`#39`/`#29`), Debug step pins (`#38`), Cloudflare Tunnel (`#42`), Governance sync (`#55`) & System discovery (`#28`) |
| `aide owasp-scan\|evidence-bundle\|ci-gate\|deploy-cf` | `/api/owasp/scan`, `/api/compliance/evidence`, `/api/ci/gate`, `/api/research/*`, `/api/deploy/cloudflare`, `/api/import/framework`, `/api/studio/state` | OWASP LLM/Agentic Rule Packs (`#53`), Signed AI-BOM (`#54`), CI Gate (`#56`), Local Research Notebook (`#49`), Cloudflare Workers (`#45`), LangGraph/CrewAI Importer (`#30`), OTLP→Evals (`#27`) & Studio State (`#40`) |
| `aide onboarding` | `/api/onboarding/readiness` | Guided onboarding readiness (`#71`), Plugin SHA-256 Trust (`#60`), Bounded Harness Loop (`#94`), Token Circuit Breaker & Golden Prompt Snapshots |
| `aide catalog\|automl <csv>` | `/api/canvas/run-stream`, `/api/flows/edit`, `/api/catalog/project-types`, `/api/ml/automl` | Live Canvas SSE execution (`#59`), Flow DAG editor (`#74`), Project Catalog (`#97`) & Classical ML AutoML (`#98`) |
| Studio / API Frontier (`v1.0.0`) | `/api/retrain/plan`, `/api/browser/probe`, `/api/voice/runtimes`, `/api/approvals/bridge-payload` | Auto-Retrain SLM gate, Browser Agent SSRF guard + DVR, Voice STT/TTS bridge (`#109`) & Slack/Discord/Telegram HITL approvals |
| Studio `>_ Term` / `Rules` / `⚙ Prefs` | `/api/terminal/exec`, `/api/agent-context`, `/api/i18n` | Integrated Terminal with trust prompt (`#66`), Visual Rules/Skills/Hooks Editor (`#127`), Preferences & i18n EN/PT-BR/ES/FR (`#69`/`#70`) |
| `aide bundle\|federate\|watchdog` | `/api/federation`, `/api/federation/search`, `/api/watchdog`, Rust `/metrics` & `/api/stream` | v0.9.0 Wave 4 Air-Gap SHA-256 bundles, Multi-Repo Federation, Regression Watchdog & Rust SSE/Prometheus (`#264`) |
| `aide telemetry\|rubrics\|events-inspect` | `/api/telemetry/live`, `/api/rubrics`, `/api/quorum/evaluate`, `/api/pii/anonymize`, `/api/flamegraph/build`, `/api/events/inspect` | v0.9.0 Wave 3 Live Telemetry/SLA Dashboard, Custom Eval Rubrics, Auto-Fix Loop & Event Inspector (`#263`) |
| `aide vram <B>\|env-drift` | Studio **Arena Lab** (`arena.js`) | v0.9.0 Wave 2 GPU VRAM estimator, `.env` drift checker, Prompt A/B, Context Budget, PII Vault, Quorum & Artifact Provenance |
| `aide arena\|route\|firewall\|review-diff\|blast-radius\|voice` | `/api/arena/*`, `/api/router/select`, `/api/firewall/scan`, `/api/git/review-diff`, `/api/code/blast-radius`, `/api/voice/parse`, `/api/mobile/pair` | v0.9.0 Model Arena & ELO, Smart Router, Prompt Firewall, Diff PR Reviewer, Blast-Radius Graph, Bilingual Voice & Mobile Pairing |
| `cargo run -p aide-cli -- studio` | `/healthz`, `/api/project`, `/api/validate`, `/api/policy`, `/api/graphs`, `/api/files`, `/api/file` | Native Rust Stage 2 Studio HTTP server (`#119`) with instant startup & session auth |
| `aide a2ui list\|validate\|extract` | `/api/a2ui/surfaces`, `/api/a2ui/extract`, `/api/a2ui/action` | A2UI declarative generative widgets emitted by agents (tables, charts, approval forms, diffs) |
| `aide dvr list\|scrub\|export` | `/api/dvr/sessions`, `/api/dvr/attach`, `/api/dvr/scrub`, `/api/collab/follow` | Time-Travel Session DVR recording/replay, colored remote cursors & Follow User mode |
| `aide mission drivers\|run\|list` | `/api/missions/drivers`, `/api/missions/run`, `/api/missions` | Visual Mission Control & Agent Office 3D for AIDE-SLM, Claude Code, Codex CLI & Gemini CLI |
| `aide distill stats\|capture` / `aide container-sandbox` | `/api/distill/*`, `/api/sandbox/container-*` | Auto-distillation to `aide-slm` SFT JSONL & hardened Docker/Podman container sandboxes |

### Git in Studio and Desktop

Open a trusted Git project and select **Git** in the menu bar or toolbar. The panel shows the current branch, recent commits and saved changes. Select a file for a unified diff, use **+** to stage a whole file and **−** to unstage it. Stage new files before reviewing their contents. Review the full staged list, enter a message and confirm **Commit staged**. Commits stay local until **Push**.

Use **Create branch** to create and switch, or choose another branch from the selector. **Fetch** updates the remote references. Selecting an origin-only branch creates a local tracking branch. **Pull** accepts only fast-forward updates. **Push** publishes the current branch to its same-named branch on origin and sets upstream. The confirmation shows the destination. No force operations are exposed.

Save editor changes first. Switching and pulling require a clean worktree. Open the repository root for branch and remote operations. If other files are staged outside a nested project, commit from the root. Use **Refresh** after external Git changes. Pull stops on divergence. Review the branch history before choosing how to integrate changes. Commands use installed Git, local identity, hooks and preconfigured noninteractive credentials. Only open repositories you trust. HTTPS follows the project endpoint policy, with redirects disabled. SSH and absolute local origins require open network mode. Avoid credentials in URLs. Output is limited to 2 MiB per command, 4,000 displayed diff lines and 40 recent commits.

#### Integrating changes

- **History** shows the commit graph for local and remote-tracking branches. **Cherry-pick** applies a selected recent commit to the checked-out branch. Use **Merge into current** to merge another local branch.
- **Stash** saves tracked edits, including staged edits. Untracked files stay on disk. **Apply stash** restores the newest entry to a clean worktree and retains the stash. Staged selections may need to be made again.
- **Rebase onto** requires a clean local branch. Fetch first to refresh remote references. The panel rejects merge commits and commits reachable from known remote-tracking branches in the range being rewritten. It saves the old tip under `aide/backup-<short-hash>`. This check cannot detect publication on unknown remotes.
- Select a file under **Conflicts**. Compare both sides and the common base, then edit the result or replace it with one complete side. During a rebase, **ours** is the updated base and **theirs** is the replayed change. **Save and stage** checks for external edits and unresolved markers. Finish with **Commit staged** or **Continue rebase**. Use Git externally to abort, handle delete conflicts, resolve links, or merge binary or large files. The built-in editor accepts regular UTF-8 files up to 512 KiB with both sides present.
- For GitHub.com origins, **Pull requests** and **Compare** open GitHub for review and PR creation. The panel never submits a pull request automatically.

### Local Git review outcomes

`aide review-diff` checks staged and unstaged tracked additions separately. A staged finding remains visible if a working-tree edit undoes it. Counts cover both diffs, not unique lines. Untracked files, binary contents and committed history are outside the scan. External diff and text conversion helpers are disabled.

An unavailable Git diff (including timeout or output overflow) returns `UNAVAILABLE` and CLI exit 2. A failed Studio request also shows `UNAVAILABLE`. No scanned additions returns `NO_ADDITIONS`. Blocking findings return `REQUEST_CHANGES` and exit 1. Other outcomes exit 0. Automated approval must explicitly require `APPROVE` and independent project checks.

### Interpreting Arena telemetry

Mission success is the share of completed missions among completed and failed
mission records. Running missions are excluded. With no terminal outcomes,
`/api/telemetry/live` reports `sla.status = "no_data"` and null availability,
burn rate and remaining budget. Only finite nonnegative durations count toward
average latency. If the API fails, Studio shows **Unavailable**. This project
metric does not measure infrastructure uptime.

### Studio browser validation

From the repository root run `npm ci && npm run build`, install Playwright
with `python -m pip install playwright==1.63.0` and run
`python -m playwright install chromium` followed by `python scripts/studio-check.py`.
Set `CHROMIUM_BIN` to use a local browser. Screenshots go to
`AIDE_SCREENSHOTS` (default `studio-checks`). Inspect them for clipping and contrast.
The test uses a temporary copy of the insurance example at 1440×900 and 1024×720.
It exercises navigation, telemetry failure, evaluations, validation and packaging.
It does not deploy the sample or validate native OS window controls.
