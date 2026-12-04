# AIDE Architecture

## Overview

AIDE (Artificial Intelligent Development Environment) is built around a **single Git-versioned project model** accessed by three synchronized surfaces:

1. **Headless CLI (`@aide-ide/cli`)**: Executes validation, eval suites, policy guardrails, n8n-style flows, hooks, and release packaging in CI/CD or air-gapped client environments.
2. **Visual Studio (`@aide-ide/studio`)**: Renders the 6 FDE lifecycle phases, interactive Agent Graph canvas, n8n automation flow canvas, code editor, and integrated terminal — reading and writing directly to project files on disk.
3. **VS Code Extension (`@aide-ide/vscode`)**: Integrates AIDE's JSON Schemas, inline policy diagnostics, and embedded Studio webview directly into VS Code's native LSP/DAP/Git editor.

## Bidirectional Canvas ↔ Code Sync

`packages/core/src/graph/sync.ts` parses `@aide.node(...)` decorators in Python and `aide.node(...)` declarations in TypeScript along with `agent.connect(...)` edges into a canonical `AgentGraph`.

When a developer adds, renames, or repositions nodes on the visual canvas, `syncAgentGraphToSource()` updates decorators and graph edges in-place while preserving surrounding comments, imports, and handler bodies.

## Plugin API

All native lifecycle modules (`discover`, `build`, `evaluate`, `harden`, `deploy`, `operate`), evaluators (`contains`, `regex`, `no_pii_leak`, `tool_called`, `latency_ms`, `exact_field`), and hook actions (`jira.create_ticket`, `jira.close_ticket`, `slack.notify`, `aide.run_evals`, `webhook.post`) register through `PluginRegistry` (`packages/core/src/plugins/registry.ts`).

Third-party plugins use the exact same `AidePlugin` contract to add custom evaluators, MCP connectors, or enterprise ticketing integrations.
