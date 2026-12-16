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
