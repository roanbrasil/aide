# Building & Sharing AIDE Plugins

AIDE uses an open, VS Code / IntelliJ-inspired extension model. Every built-in module and every community plugin registers through the same public `PluginRegistry` API.

## 1. Create a Plugin in One Command

From inside any AIDE project (or via the **Plugins** icon in the left sidebar of AIDE Studio / Desktop):

```bash
aide plugin init my-custom-plugin --template tool
```

Templates available:
- `tool` — registers an AI assistant / agent tool
- `model` — registers a custom local or VPC model provider
- `connector` — integrates an external enterprise system (CRM, ERP, ticketing, DB)
- `ui` — contributes a custom sidebar view

This generates:

```text
plugins/my-custom-plugin/
├── aide-plugin.json   # Manifest: id, version, permissions, contributions
├── index.mjs          # activate(registry, context) entry point
└── README.md
```

## 2. Manifest (`aide-plugin.json`)

```json
{
  "apiVersion": "aide-plugin/v1",
  "id": "my-custom-plugin",
  "name": "My Custom Plugin",
  "version": "0.1.0",
  "description": "Adds custom FDE tools to AIDE",
  "license": "Apache-2.0",
  "main": "./index.mjs",
  "permissions": ["fs:read"],
  "contributes": {
    "commands": [{ "id": "my-custom-plugin.run", "title": "Run My Custom Plugin" }],
    "tools": [{ "id": "my-custom-plugin_tool", "description": "Runs custom lookup" }]
  }
}
```

## 3. Entry Point (`index.mjs`)

```js
export function activate(registry, context) {
  registry.register({
    id: "my-custom-plugin",
    name: "My Custom Plugin",
    version: "0.1.0",
    assistantTools: {
      my_custom_tool: {
        name: "my_custom_tool",
        description: "Runs a custom check inside the project",
        risk: "read",
        parameters: { type: "object", properties: { query: { type: "string" } } },
        async execute(_project, args) {
          return { ok: true, query: args?.query ?? "", root: context.projectRoot };
        },
      },
    },
  });
}
```

## 4. Install Any Community Plugin

Users can install plugins directly from the **Plugins** sidebar tab in AIDE Studio / Desktop (**Install from Git / Folder**), or via CLI:

```bash
# Install from a local folder
aide plugin install ./plugins/sample-tool-plugin

# Or install globally for all projects
cp -r ./my-custom-plugin ~/.config/aide/plugins/
```

## 5. Publish to the AIDE Community Hub

Open a Pull Request on [`github.com/roanbrasil/aide`](https://github.com/roanbrasil/aide) adding your plugin under `plugins/<your-plugin>/` or registering it in `packages/core/src/hub/marketplace.ts`.

## Optional product integrations

Set only the variables you need before starting AIDE. Each enabled integration registers one read tool in the default assistant registry. No network request occurs at startup. Use a trusted service origin without a path, HTTPS or loopback HTTP. An optional matching variable ending in `_TOKEN` instead of `_URL` supplies a bearer token. Use a dedicated, least-privileged process per user. Treat results as untrusted data. Requests reject redirects, time out after five seconds and reject responses above 16 KiB.

| Environment variable | Tool | Scope |
|---|---|---|
| AIDE_CHASKI_URL | chaski_db_stats | Database statistics |
| AIDE_AI_SECURITY_SHIELD_URL | ai_security_shield_key_status | Key rotation status |
| AIDE_SVALBA_URL | svalba_cache_stats | Cache counters |
| AIDE_TEMPERA_URL | tempera_algorithms | Training algorithm catalog |
| AIDE_SINEW_URL | sinew_metrics | Scope metrics |
| AIDE_KHIPA_URL | khipa_health | Process reachability only |
| AIDE_URDIME_URL | urdime_search | Also set AIDE_URDIME_USER. Sends query to the trusted search service with a five-result limit. |
| AIDE_AGENTIC_DESIGN_PATTERNS_DIR | agentic_design_patterns_guide | Trusted repository root. Reads the first 8,000 characters of a selected local guide such as FAILURE-MAP. |

For example, start the assistant with `AIDE_CHASKI_URL=http://127.0.0.1:8090` in its environment and invoke `chaski_db_stats` with an empty object. Remove the variable and restart to disable it. The integrations use independent origins and credentials.
