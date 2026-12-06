# AIDE Architecture

## Overview

AIDE (Artificial Intelligent Development Environment) is built around a **single Git-versioned project model** (see the [project model](../README.md#project-model)) that several surfaces read and write:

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
2. **Studio (`@aide-ide/studio`)**: local HTTP server (127.0.0.1, per-session token) plus the browser UI: Home, Build (Agent Graph, flows, code, notebooks), Evals, Guard (policies, security, Validate) and Ship.
3. **Desktop (`@aide-ide/desktop`)**: Electron shell. With no project open it shows a welcome window (new project from a template, open project, open sample, recent projects). Each project opens in its own window with its own Studio server on a free local port, like a traditional IDE: opening another project opens another window, and opening a project that is already open focuses its window. `scripts/desktop-smoke.mjs` drives the real app in CI.
4. **IDE extension (`@aide-ide/vscode`)**: JSON Schemas, inline policy diagnostics and the Studio webview inside an existing IDE.
5. **Rust engine (`crates/`)**: the engine is being moved to Rust for the IDE itself (stage 1: validate, policy check, graph inspect). A parity script runs the same projects through both engines and compares the output in CI.

## Core modules (`packages/core/src`)

| Module | Job |
| --- | --- |
| `project`, `lint` | Load the project, validate every file against its JSON Schema |
| `graph` | Parse and write the Agent Graph from Python and TypeScript source |
| `harness`, `models` | Run an agent graph, the assistant harness, local and remote model clients |
| `evals` | Run each dataset case through the agent and check assertions; `--simulate` is explicit and rejected by deploy gates |
| `policies`, `security`, `secrets` | Guardrail policies and runtime guard, AI code and config security scanner (SARIF), encrypted local secret store with log redaction |
| `validate` | Validate hub: one matrix of governance, security, quality and operations checks, with planned checks listed but not counted |
| `flows`, `hooks`, `connectors` | Automation flows and event to action hooks |
| `deploy` | Release gates (policies, evals) and bundle packaging |
| `notebook`, `snippets`, `search`, `templates`, `toolchain` | Notebooks, code snippets, project search and replace, project templates, interpreter selection |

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
