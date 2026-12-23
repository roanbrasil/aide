---
name: aide-build
description: Build and inspect AIDE agent graphs, flows, and custom plugins.
---
# AIDE Build
1. Inspect the agent graph with `aide graph inspect --json`.
2. Declare third-party plugins via `aide plugin add <path>` (offline-safe).
3. After any edit, run `aide validate --json` and `aide policy check --json`.
