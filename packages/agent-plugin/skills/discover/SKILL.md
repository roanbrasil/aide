---
name: aide-discover
description: Discover client systems, schemas, datasets, and MCP tools in an AIDE project.
---
# AIDE Discover (Read-Only)
1. Run `aide validate --json` to inspect manifests and cross-references.
2. Run `aide integrations audit --json` to verify declared connectors against `network.mode`.
3. Never commit secrets or credentials into `discovery/*.yaml`.
