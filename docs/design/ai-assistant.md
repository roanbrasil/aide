# AIDE AI Coding Assistant Layer — Architecture & Design Specification (Phase 0)

> **Status:** Draft for Approval (Phase 0 — Design Only, no code modified outside `docs/`)  
> **Scope:** Clean-room AI coding assistant layer (`F1`–`F11`) built natively on AIDE's Git-first, CLI-parity, plugin-first, and air-gap-ready architecture.

---

## 1. Non-Negotiable Principles Alignment

Every component in this design obeys AIDE's five core principles:

1. **Git is the single source of truth**: Custom assistants (`agents/assistants/*.yaml`), project rules (`.aide/rules/*.md`), MCP server config (`.aide/mcp.json`), and Autopilot specs are plain text files in Git. Session transcripts (`.aide/runs/chat/*.jsonl`), checkpoints, and local indexes live in `.aide/` (gitignored).
2. **100% CLI parity**: Every capability ships with a headless `aide` subcommand (`aide chat`, `aide build-task`, `aide mcp`, `aide index`, `aide complete`, `aide autopilot`) suitable for CI and restricted VPCs.
3. **Plugin-first**: Model providers, `#context` providers, assistant tools, MCP transports, and completion providers register through `PluginRegistry` (`packages/core/src/plugins/registry.ts`). Built-in local providers use the exact same public contract as third-party opt-in plugins.
4. **Air-gap ready, zero telemetry**: Local models (Ollama, vLLM, client VPC OpenAI-compatible endpoints) work out of the box with `network.mode: closed`. Cloud providers (OpenAI, Anthropic, Google, Bedrock, Azure) are opt-in plugins; `#web` is hard-disabled when `network.mode: closed`.
5. **Lossless canvas ↔ code sync**: Any edit applied by the Builder or Autopilot to `agents/*.py` or `agents/*.ts` triggers graph re-parsing and validation so visual canvas and source code never drift.

---

## 2. Gap Analysis (`F1`–`F11`)

| ID | Feature | What Already Exists in AIDE | What Is Missing |
| :--- | :--- | :--- | :--- |
| **F1** | **Model provider layer** | `packages/core/src/models/client.ts` (`chat`, `listModels`, `testModel` with `toolsSupported` probe, `saveModel` for Ollama/local/OpenAI/Anthropic/Azure); `models/network.ts` (`assertEndpointAllowed`); `secrets/store.ts` (`SecretStore`). | Unified `ModelProvider` plugin interface registered in `PluginRegistry`; streaming (`chatStream`), fill-in-the-middle (`complete`), and `embed()` methods; opt-in cloud provider plugins (Google, Bedrock); per-agent model override resolution across assistant & inline completion. |
| **F2** | **Chat panel & `aide chat`** | `packages/core/src/harness/agent.ts` (`runHarness`, read-only tools); Studio Assistant sidebar in `packages/studio/public/app.js` + `POST /api/harness`; `packages/vscode-extension/src/extension.ts` (Studio webview). | SSE/chunked streaming in Studio & CLI; multimodal image attachments (`base64`/file path); persistent append-only transcripts in `.aide/runs/chat/<sessionId>.jsonl`; interactive/headless `aide chat` CLI command; native VS Code Chat/Webview panel. |
| **F3** | **Context system (`#...`) & codebase index** | `packages/core/src/context/engine.ts` (`@`-mention resolver + `listContextCatalog` + token budget); `packages/core/src/search/search.ts` (`searchProject`); `packages/core/src/lint/` (diagnostics). | `#file`, `#folder`, `#symbol`, `#problems`, `#web` (air-gap gated), `#doc` (indexed doc sets), and pasted URLs; pluggable `ContextProvider` registration in `PluginRegistry`; incremental local codebase index (symbols + chunk embeddings/BM25 in `.aide/index/`). |
| **F4** | **Project & User Rules** | `packages/core/src/context/engine.ts` (`loadProjectRules` reading `rules/*.md` with `scope: global \| agent:<id>` frontmatter); `examples/insurance-claims-agent/rules/fde-standards.md`. | Canonical `.aide/rules/*.md` project location (with backward-compatible fallback to `rules/*.md`); user-level global rules in `~/.config/aide/rules/*.md`; path-glob scoping (`globs: ["agents/**/*.py"]`) evaluated against active/edited files; JSON Schema for rule frontmatter. |
| **F5** | **Builder agent (plan → edit → run → iterate)** | `packages/core/src/harness/agent.ts` (read-only tool loop); `packages/core/src/search/search.ts` (`replaceInProject`); `packages/core/src/approvals/queue.ts` (`ApprovalQueue`). | Write/edit tools (`propose_edit`, `create_file`, `run_command`); structured plan-then-execute state machine; per-file and per-hunk unified diff preview with accept/reject UI & CLI prompt; Git-backed checkpoints (`git stash`/`refs/aide/checkpoints`) with 1-step rollback; command allowlist/denylist enforcement; opt-in auto-accept (default `false`). |
| **F6** | **Custom agents (`agents/assistants/*.yaml`)** | `packages/core/src/context/engine.ts` (`loadSubAgents` reading `subagents/*.yaml`); `examples/insurance-claims-agent/subagents/security-auditor.yaml`. | Canonical `agents/assistants/*.yaml` directory & JSON Schema (`assistant.schema.json`) with `allowedTools`, `mcpServers`, `callConditions`, `model`; `@name` invocation & Builder delegation with isolated context window; single-file import/export CLI & UI (`aide assistant export/import`). |
| **F7** | **MCP client (stdio & HTTP)** | `aide.yaml` `tools[].type: mcp` & `connectors[].type: mcp`; `packages/core/src/connectors/check.ts` (endpoint reachability check). | Real MCP JSON-RPC client supporting both **stdio** (child process) and **Streamable HTTP / SSE** transports; `.aide/mcp.json` schema & loader; dynamic `tools/list` & `tools/call` discovery; per-agent tool allowlists; untrusted output wrapping. |
| **F8** | **Inline completion (Tab / FIM)** | Monaco Editor already bundled in `@aide-ide/studio` (`packages/studio/public/app.js`); VS Code extension scaffold in `packages/vscode-extension/`. | Dedicated `CompletionProvider` with Fill-in-the-Middle (FIM) prompt formatting, `AbortController` cancellation, `< 300ms` local latency budget (debounced + prefix cache), multi-line & next-edit suggestions, `aide complete` CLI command, and VS Code `InlineCompletionItemProvider`. |
| **F9** | **Autonomous mode ("Autopilot")** | `packages/core/src/context/solo.ts` (`runSoloFdeMode` 6-phase check pipeline); `packages/core/src/approvals/queue.ts` (durable pause/resume). | Full requirement → spec (`docs/specs/`) → task plan → multi-file execution loop; unified Studio Autopilot view (editor + terminal + preview + docs); pause / take-over / hand-back controls; parallel sub-agents in isolated `git worktree`s; branch + PR creation (strictly forbidding direct push to `main`). |
| **F10** | **Browser preview & voice input** | None yet (lowest priority). | Embedded iframe/Electron `<webview>` preview with DOM element picker → `#element` context injection; local-first push-to-talk voice input (Whisper.cpp / Web Speech fallback). |
| **F11** | **AIDE lifecycle tie-in (Differentiator)** | `runEvalSuite`, `runPolicyChecks`, `evaluateRuntimeGuard`, `runSecurityScan`, `runSupplyChainScan`, `runFlow`, `runValidation` (`aide verify`), `packDeployBundle`, `evaluateGovernance`. | Expose all lifecycle engines as first-class assistant tools (`run_evals`, `check_policies`, `security_scan`, `run_flow`, `verify_project`, `deploy_pack`) AND wire the **Policy Engine** as a pre-execution gate controlling which files, commands, models, and MCP tools the assistant is permitted to invoke. |

---

## 3. Proposed Package & Crate Layout

We keep the existing monorepo stack (TypeScript workspaces + Rust `crates/`) with minimal, Apache-2.0-compatible dependencies:

```text
packages/
├── core/
│   ├── schemas/
│   │   ├── mcp.schema.json            # NEW: .aide/mcp.json
│   │   ├── assistant.schema.json      # NEW: agents/assistants/*.yaml
│   │   ├── rule.schema.json           # NEW: .aide/rules/*.md frontmatter
│   │   └── autopilot.schema.json      # NEW: .aide/autopilot/*.yaml
│   └── src/
│       ├── plugins/registry.ts        # EXTEND: modelProviders, contextProviders, assistantTools, mcpTransports, policyGates
│       ├── models/                    # EXTEND: provider interface, streaming, FIM, embeddings
│       ├── context/                   # EXTEND: #providers, incremental index (.aide/index/), .aide/rules/ + user rules
│       ├── mcp/                       # NEW: stdio + HTTP MCP client, tool registry bridge
│       ├── assistant/                 # NEW: chat sessions (.aide/runs/chat/), Builder loop, diffs, checkpoints, custom agents, lifecycle tools
│       ├── completion/                # NEW: FIM inline completion engine with AbortController & cache
│       └── autopilot/                 # NEW: spec/plan generator, git worktree manager, parallel runner, PR handoff
├── cli/
│   └── src/commands/                  # ADD: aide chat, aide build-task, aide mcp, aide index, aide complete, aide assistant, aide autopilot
├── studio/
│   ├── src/server.ts                  # ADD: SSE /api/chat/stream, /api/builder/*, /api/mcp/*, /api/complete, /api/autopilot/*
│   └── public/                        # ADD: streaming chat UI, #context picker, diff accept/reject, Autopilot workspace
└── vscode-extension/
    └── src/                           # ADD: Chat webview, InlineCompletionItemProvider, MCP & Builder commands

crates/
├── aide-core/src/                     # Stage 2 parity: schema validation for mcp.json, assistants/*.yaml, rules/*.md
└── aide-cli/src/                      # Parity checks via scripts/parity.mjs
```

**Dependency Policy**:
- Prefer Node 20 built-ins (`fetch`, `EventSource`/SSE parsing, `child_process`, `crypto`) and existing deps (`ajv`, `yaml`, `monaco-editor`).
- Any new dependency (e.g., `@modelcontextprotocol/sdk` if used for MCP, or a pure-TS Myers diff helper) must be MIT/Apache-2.0/BSD-3-Clause licensed and justified in the feature PR.

---

## 4. File Formats & JSON Schemas

### 4.1 MCP Client Config (`.aide/mcp.json` → `packages/core/schemas/mcp.schema.json`)

```json
{
  "$schema": "https://aide-ide.dev/schemas/mcp.schema.json",
  "servers": {
    "policy-core": {
      "transport": "http",
      "url": "https://policy-core.meridian.internal/mcp",
      "headers": { "Authorization": "Bearer ${POLICY_CORE_TOKEN}" },
      "allowedTools": ["lookup_policy", "list_endorsements"],
      "timeoutMs": 15000
    },
    "local-postgres": {
      "transport": "stdio",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-postgres", "${DATABASE_URL}"],
      "env": {},
      "allowedTools": ["query_readonly"],
      "readOnly": true
    }
  }
}
```
*Note: `${VAR}` references are resolved exclusively at runtime from `SecretStore` / `process.env` — raw secrets are forbidden in `.aide/mcp.json` and flagged by `AIDE-SEC-004`.*

### 4.2 Custom Assistants (`agents/assistants/*.yaml` → `packages/core/schemas/assistant.schema.json`)

```yaml
apiVersion: aide/v1
id: security-auditor
name: Security Auditor
description: Reviews agent code, YAML specs, and datasets against OWASP-LLM and client policies
model: client-llm               # Optional override; defaults to project primary model
systemPrompt: |
  Audit modified files for prompt injection sinks, PII leaks, and unsafe tools.
allowedTools:
  - read_file
  - search_project
  - check_policies
  - security_scan
mcpServers:
  - policy-core
callConditions:
  when: "Security review requested or policies/agents modified"
  isolatedContext: true
  maxSteps: 8
```

### 4.3 Behavioral Rules (`.aide/rules/*.md` and `~/.config/aide/rules/*.md`)

Markdown with YAML frontmatter validated against `rule.schema.json`:
```markdown
---
id: claims-pii-rules
alwaysApply: false
globs:
  - "agents/**/*.py"
  - "evals/**/*.yaml"
scope: project
---
Never log claimant SSNs or emails. Normalize `LEGACY-POL-*` before policy lookup.
```

### 4.4 Chat Transcripts (`.aide/runs/chat/<sessionId>.jsonl`)

Append-only JSONL (gitignored), one event per line:
```json
{"ts":"2026-12-07T15:00:00Z","role":"user","content":"Check #file:agents/claims_agent.py","context":["#file:agents/claims_agent.py"],"images":[]}
{"ts":"2026-12-07T15:00:02Z","role":"tool","name":"security_scan","args":{},"result":{"passed":true,"findings":0}}
{"ts":"2026-12-07T15:00:03Z","role":"assistant","model":"llama-3.3-70b-instruct","content":"No security issues found.","tokens":{"in":420,"out":38}}
```

### 4.5 Autopilot Run Spec (`.aide/autopilot/<runId>.yaml`)

Tracks requirement, generated spec path, task DAG, `git worktree` branches per parallel agent, checkpoint SHAs, and final PR URL (never pushes to `main`).

---

## 5. `PluginRegistry` Extension Points

Extend `AidePlugin` (`packages/core/src/types.ts`) and `PluginRegistry` (`packages/core/src/plugins/registry.ts`) with six non-breaking optional registries:

```ts
export interface AidePlugin {
  // Existing fields (preserved)
  id: string;
  name: string;
  version: string;
  description?: string;
  lifecyclePhase?: LifecyclePhase;
  evaluators?: Record<string, EvalFn>;
  hookActions?: Record<string, HookActionFn>;

  // NEW AI Assistant extension points
  modelProviders?: Record<string, ModelProviderAdapter>;      // chat, chatStream, complete, embed
  contextProviders?: Record<string, ContextProviderAdapter>;  // #file, #symbol, #problems, #web, #doc
  assistantTools?: Record<string, AssistantToolAdapter>;      // read, edit, terminal, eval, policy, scan, deploy
  mcpTransports?: Record<string, McpTransportAdapter>;        // stdio, http
  completionProviders?: Record<string, CompletionProviderAdapter>;
  policyGates?: Record<string, AssistantPolicyGate>;          // F11: pre-tool / pre-edit / pre-command gate
}
```

Native modules (`@aide-ide/plugin-models-local`, `@aide-ide/plugin-context-core`, `@aide-ide/plugin-builder`, `@aide-ide/plugin-mcp`, `@aide-ide/plugin-lifecycle-tools`) register through `createDefaultPluginRegistry()`, while cloud providers (`@aide-ide/plugin-models-openai`, `@aide-ide/plugin-models-anthropic`, `@aide-ide/plugin-models-google`) are opt-in.

---

## 6. Security Model

1. **Policy-Gated Assistant Execution (`F11`)**:
   - Every assistant tool invocation (file edit, terminal command, MCP call, deploy pack) passes through registered `policyGates` before execution.
   - `policies/*.yaml` can forbid edits to protected paths (e.g., `policies/`, `governance/`), restrict allowed MCP tools, or require durable human approval via `ApprovalQueue`.
2. **Command Sandboxing & Allowlist/Denylist (`F5`)**:
   - Builder terminal commands check a configurable allowlist/denylist (default deny: `rm -rf /`, `curl | sh`, `sudo`, destructive `git push --force`, network exfiltration in `closed` mode).
   - Auto-accept is **OFF** by default; every file diff and non-allowlisted command requires explicit user confirmation (or `--yes` in headless CI).
   - Every Builder turn creates a Git checkpoint before modifying files, enabling deterministic 1-step rollback.
3. **Secret Handling**:
   - API keys and MCP auth tokens are resolved solely from `SecretStore` (`~/.config/aide/secrets.enc.json`) or `process.env`.
   - `.env*` files are blocked from `#file` context, codebase indexing, and `read_file`.
   - `redactSecrets()` filters all tool outputs, terminal logs, and `.aide/runs/chat/*.jsonl` transcripts before persistence or sending to a model.
4. **Prompt-Injection Defense for `#web` & MCP Content**:
   - `#web` and URL fetching are **hard-disabled** when `aide.yaml` sets `network.mode: closed`.
   - All external `#web` and MCP tool responses are wrapped in explicit untrusted-data delimiters and scanned with `evaluateRuntimeGuard()` (prompt-injection heuristics + PII redaction) before entering the model's conversation history.
   - Code edits proposed by the Builder are automatically checked by `runSecurityScan()` (`AIDE-SEC-001`..`007`) before acceptance.

---

## 7. Build Order & Dependencies

```mermaid
flowchart TD
  F1["Phase 1: F1 Model Provider Layer<br/>(PluginRegistry + stream/FIM/embed)"]
  F4["Phase 2: F4 Rules (.aide/rules + user rules)<br/>& F3 Context Core (#file, #folder, #problems, index)"]
  F2["Phase 3: F2 Chat Panel + aide chat<br/>(streaming, multimodal, .aide/runs/chat/)"]
  F11["Phase 4: F11 Lifecycle Tools & Policy Gates<br/>(eval, policy, scan, flow, verify, deploy)"]
  F7["Phase 5: F7 MCP Client<br/>(stdio + HTTP, .aide/mcp.json)"]
  F5["Phase 6: F5 Builder Agent<br/>(plan, diffs, hunks, checkpoints, allowlist)"]
  F6["Phase 7: F6 Custom Assistants<br/>(agents/assistants/*.yaml, @name delegation)"]
  F8["Phase 8: F8 Inline Completion<br/>(Tab FIM, <300ms local, Monaco + VS Code)"]
  F9["Phase 9: F9 Autopilot<br/>(spec/plan, git worktrees, parallel agents, PR)"]
  F10["Phase 10: F10 Browser Preview & Voice<br/>(lowest priority)"]

  F1 --> F2
  F4 --> F2
  F2 --> F11
  F11 --> F7
  F11 --> F5
  F7 --> F5
  F5 --> F6
  F1 --> F8
  F5 --> F9
  F6 --> F9
  F9 --> F10
```

Each phase lands as **one branch & PR** following: `JSON Schema + CLI → Core Engine → Studio UI → VS Code Extension → Unit/E2E Tests + Example Case + README/TUTORIALS`.

---

## 8. Open Questions (Please Confirm Before Phase 1)

1. **Migration of existing `rules/` and `subagents/`**: We currently have `examples/insurance-claims-agent/rules/fde-standards.md` and `subagents/security-auditor.yaml`. Should Phase 2/7 migrate them to `.aide/rules/*.md` and `agents/assistants/*.yaml` while keeping backward-compatible read fallback for one release, or move them cleanly now?
2. **Prefix convention (`#` vs `@`)**: The existing context resolver uses `@eval:claims` and `@agents/claims_agent.py`. Under this spec, `#` is used for context (`#file`, `#folder`, `#symbol`, `#problems`, `#web`, `#doc`) and `@` is reserved for custom assistants (`@security-auditor`). Confirm you want this clean split (`#` = context, `@` = agent/assistant)?
3. **Embeddings & Local Codebase Index (`F3`)**: For air-gapped environments without an embedding model pulled in Ollama yet, should the local index default to **pure-TS BM25 + AST symbol index** (zero extra deps, instant offline) and automatically upgrade to **hybrid BM25 + embeddings** when an embedding model is configured in `aide.yaml`?
4. **Rust Engine (`crates/`) Scope**: Should `crates/aide-core` validate the new JSON Schemas (`mcp.schema.json`, `assistant.schema.json`, `rule.schema.json`) in lockstep with each PR via `scripts/parity.mjs`, while keeping runtime execution (streaming, MCP, worktrees) in TypeScript for now?
5. **Cloud Model Plugins (`F1`)**: Should OpenAI, Anthropic, and Google adapters stay as built-in *opt-in* plugins inside `@aide-ide/core` (enabled only when declared in `aide.yaml` `plugins:` and allowed by `network.mode`), or live as separate workspace packages (`packages/plugin-openai`, etc.)?
