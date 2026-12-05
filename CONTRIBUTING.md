# Contributing to AIDE Community Edition

Thank you for your interest in contributing to **AIDE — Artificial Intelligent Development Environment**!

## Development Setup

```bash
git clone https://github.com/roanbrasil/aide.git
cd aide
npm install
npm run build
npm test
```

## Architecture Principles

Before opening a pull request, please ensure your contribution respects AIDE's core principles:
1. **Git-first project model**: Never store durable project state exclusively in the UI or browser storage.
2. **CLI parity**: Every new capability exposed in AIDE Studio or the VS Code extension should have a headless CLI command.
3. **Plugin API**: Prefer implementing new evaluators, connectors, and lifecycle extensions via `PluginRegistry` in `@aide-ide/core`.
4. **Air-gap safety**: Never introduce mandatory external network calls or telemetry.

## Pull Request Process

1. Fork the repository and create a feature branch (`feat/...` or `fix/...`).
2. Add or update unit tests in `packages/core/src/*.test.ts`.
3. Run `npm run build && npm test && npm run demo:validate`.
4. Open a Pull Request using Conventional Commits (e.g., `feat(core): add ServiceNow hook connector`).
