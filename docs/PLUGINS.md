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

## Developer plugin pack

Six more plugins ship with AIDE and stay off until you enable them. Each one is independent. Run `aide plugin doctor` (or `GET /api/plugins/pack` in Studio) to see which are enabled and whether their prerequisite is in place. The doctor makes no network request.

| Plugin | Enable with | Tools | Prerequisite |
|---|---|---|---|
| Graphify knowledge graph | `AIDE_GRAPHIFY=1`, or `AIDE_GRAPHIFY_GRAPH=<path to graph.json>` | `graphify_status`, `graphify_query`, `graphify_neighbors`, `graphify_path`, `graphify_impact`, `graphify_report` | A graph built by [Graphify](https://github.com/safishamsi/graphify) in `graphify-out/graph.json` or `.graphify/graph.json` |
| Gitleaks | `AIDE_GITLEAKS=1` | `gitleaks_scan` | `gitleaks` 8.19+ on `PATH`, or `AIDE_GITLEAKS_BIN` |
| Semgrep | `AIDE_SEMGREP=1` | `semgrep_scan` | `semgrep` on `PATH`, or `AIDE_SEMGREP_BIN` |
| Trivy | `AIDE_TRIVY=1` | `trivy_scan` | `trivy` on `PATH`, or `AIDE_TRIVY_BIN` |
| Qdrant | `AIDE_QDRANT_URL=<origin>` | `qdrant_collections`, `qdrant_collection_info` | A Qdrant server; optional `AIDE_QDRANT_TOKEN` is sent as `api-key` |
| Chroma | `AIDE_CHROMA_URL=<origin>` | `chroma_collections` | A Chroma server with API v2; optional `AIDE_CHROMA_TOKEN`, `AIDE_CHROMA_TENANT`, `AIDE_CHROMA_DATABASE` |

### Graphify

AIDE reads the graph; it does not build it. Build it once in your coding agent and keep it current with Graphify's git hook:

```bash
pip install graphifyy && graphify install
# in Claude Code or another supported agent, inside the project:
/graphify .
# optional: rebuild the code part of the graph after every commit (no model call)
graphify hook install
```

Then start AIDE with `AIDE_GRAPHIFY=1`. The assistant can search the graph (`graphify_query`), list callers and callees (`graphify_neighbors`), explain how two parts connect (`graphify_path`) and estimate the blast radius of a change (`graphify_impact`) before it greps files. Graphify graphs are usually undirected, so `graphify_impact` then counts every neighbour and over-approximates; the result says which mode was used. Graphs above 64 MiB are refused. A relative `AIDE_GRAPHIFY_GRAPH` must stay inside the project.

Graphify's code extraction runs locally. Its document and image extraction calls a model through your coding agent; that happens when you build the graph, never from AIDE.

### Security scanners

The scanners run the local binary with a fixed argument list, without a shell, from the project root, with a timeout (`AIDE_SCANNER_TIMEOUT_MS`, default 180000). Reports go to a private temporary file that is deleted afterwards. The assistant receives a summary: totals by severity and up to 100 findings, most severe first, with rule, file and line. Secret values are never returned: Gitleaks runs with `--redact` and the `Secret` and `Match` fields are dropped; Trivy secret matches are dropped too. The optional `path` argument must be a relative path inside the project.

- **Semgrep rules:** `.semgrep.yml`, `.semgrep.yaml` or `.semgrep/` in the project root when present; otherwise `AIDE_SEMGREP_CONFIG`; otherwise `p/default`. Registry rule packs are downloaded by Semgrep. Metrics are always off.
- **Trivy:** scans `vuln,misconfig,secret` by default (`AIDE_TRIVY_SCANNERS` changes this). Trivy downloads its vulnerability database on first use; set `AIDE_TRIVY_OFFLINE=1` to add `--skip-db-update --offline-scan` on air-gapped machines with a pre-loaded database.

The scanner tools have category `exec`. To require human approval before each run, add a project policy rule:

```yaml
# policies/scanners.yaml
id: scanner-approval
name: Approve security scans
rules:
  - id: approve-scans
    description: A person approves each scanner run
    params:
      require_approval_for_tools: [gitleaks_scan, semgrep_scan, trivy_scan]
```

### Vector stores

Qdrant and Chroma use the same origin rules as the product integrations above (HTTPS origin or loopback HTTP origin, no redirects, five-second timeout). Responses are capped at 256 KiB. The tools list collections and read counts and vector configuration only. They never write, delete or return stored payloads or embeddings.

### Output handling

Every pack tool passes its output through AIDE's output runtime guards (PII and secret redaction, prompt-injection detection), caps it at 12,000 characters and wraps it in `<untrusted_plugin_output>`. Graph labels, scanner messages and collection metadata come from files and services that the user may not control, so the assistant treats them as data.
## Local engineering reports

Enable any subset before starting AIDE. Point each variable at a trusted regular file in a directory controlled by the operator. Remove a variable and restart to disable that tool.

```sh
export AIDE_GRAPHIFY_FILE="$PWD/graphify-out/graph.json"
export AIDE_SARIF_FILE="$PWD/reports/results.sarif"
export AIDE_CYCLONEDX_FILE="$PWD/reports/bom.json"
```

| Assistant tool | Example input | Returned context |
|---|---|---|
| graphify_search | `{"query":"client.py"}` | Up to five matching nodes and ten adjacent links with relation and confidence |
| sarif_findings | `{"query":"error"}` | Up to ten results matching rule ID, severity or message |
| cyclonedx_components | `{"query":"openssl"}` | Up to ten top-level components matching name, group, version or package URL |

Generate the graph separately using [Graphify](https://www.graphiffy.com/docs/cli). The adapter accepts node-link JSON with nodes and links or edges. It searches IDs, labels and source paths by case-insensitive substring. The relationships count applies to the selected nodes. Verify inferred links against source before changing code. Regenerate reports after changes.

All three tools read the configured file on each call. They never run a generator or accept a caller-selected path. Use JSON up to 16 MiB, queries of 1–160 characters and a dedicated process per trust boundary. Responses contain selected fields clipped to 160 characters and are rejected above 16 KiB. Report content can include sensitive paths, messages and untrusted instructions. Review what your assistant may forward to a model. Empty matches cannot establish absence of a vulnerability or dependency.

### SonarQube and OpenTelemetry

Set `AIDE_SONARQUBE_FILE` to a saved issue search response with an `issues` array. Call `sonarqube_issues` with `{"query":"major"}`. Results describe the supplied page only. Search by rule, severity, component, type or status. Issue messages and code snippets stay out of the response.

Set `AIDE_OTEL_FILE` to a single OTLP JSON trace from AIDE's trace exporter. Call `otel_spans` with `{"query":"error"}` or search by span name, span ID or trace ID. The adapter reads all resource and scope groups and returns up to ten spans. It calculates milliseconds from decimal nanosecond strings, returning null for invalid or missing times. Attributes, events and status messages are omitted. Names and file paths may still be sensitive.

Both tools are optional, read the configured file on each call and make no network requests. Neither requires a running collector or scanner.
