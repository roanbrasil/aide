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

## Where the code lives

- CLI commands: `packages/cli/src/commands/`, one file per area.
- Studio API routes: `packages/studio/src/routes/`, one file per area. Put an exact path before a route that matches its prefix.
- A core function that nothing calls yet needs an `@experimental` tag. A test checks this.

## Pull Request Process

1. Fork the repository and create a feature branch (`feat/...`, `fix/...`, or `docs/...`).
2. Add or update unit/integration tests in `packages/core/test/*.test.mjs` or `packages/core/src/core.test.ts`.
3. Run the full verification suite + Rust parity check:
   ```bash
   npm run verify:all
   cargo test
   node scripts/parity.mjs
   ```
4. Update `README.md` and `docs/TUTORIALS.md` for user-facing capabilities.
5. Open a Pull Request using Conventional Commits (e.g., `feat(plugins): add ServiceNow connector plugin`).

## Contributing Community Plugins

You do not need to modify AIDE's core to add tools, model providers, connectors, or sidebar views — see **[`docs/PLUGINS.md`](docs/PLUGINS.md)** and the reference extension in [`plugins/sample-tool-plugin/`](plugins/sample-tool-plugin/) to scaffold, test, and submit your plugin to the **AIDE Community Hub**.
