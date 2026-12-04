import fs from "node:fs";
import path from "node:path";

export function initAideProject(targetDir: string, projectName?: string): void {
  const root = path.resolve(targetDir);
  const name = projectName ?? path.basename(root);

  const dirs = [
    "agents",
    "flows",
    "discovery",
    "contracts",
    "evals/datasets",
    "policies",
    "hooks",
    "deploy",
  ];
  for (const d of dirs) {
    fs.mkdirSync(path.join(root, d), { recursive: true });
  }

  fs.writeFileSync(
    path.join(root, ".gitignore"),
    ".aide/runs/\ndeploy/bundles/\n__pycache__/\nnode_modules/\n",
    "utf8"
  );

  fs.writeFileSync(
    path.join(root, "aide.yaml"),
    `apiVersion: aide/v1
name: ${name}
version: 0.1.0
description: FDE agent project scaffolded by AIDE Community Edition
client:
  name: Client Corp
  environment: vpc
  ticketPrefix: FDE
network:
  mode: closed
  allowedEndpoints:
    - https://llm.client.internal/v1
models:
  - id: primary
    provider: client_endpoint
    model: llama-3.3-70b-instruct
    endpoint: https://llm.client.internal/v1
    temperature: 0.1
agents:
  - id: main-agent
    name: Main Agent
    entry: agents/agent.py
    runtime: python
    model: primary
tools:
  - id: internal_search
    type: mcp
    server: mcp://client-search.internal
    description: Search internal client records
connectors:
  - id: jira
    type: jira
    endpoint: https://jira.client.internal
  - id: slack
    type: slack
    endpoint: https://slack.client.internal
plugins:
  - "@aide-ide/plugin-discover"
  - "@aide-ide/plugin-build"
  - "@aide-ide/plugin-evaluate"
  - "@aide-ide/plugin-harden"
  - "@aide-ide/plugin-deploy"
  - "@aide-ide/plugin-operate"
`,
    "utf8"
  );

  fs.writeFileSync(
    path.join(root, "agents/agent.py"),
    `"""AIDE Agent — Bidirectional Canvas <-> Code Source."""

@aide.node(id="intake", kind="router", label="Intake", x=60, y=100)
def intake(state: dict) -> dict:
    return {**state, "routed": True}


@aide.node(id="lookup", kind="tool", label="Internal Lookup", tool="internal_search", x=310, y=100)
def lookup(state: dict) -> dict:
    return {**state, "record_found": True}


@aide.node(id="respond", kind="model", label="Respond", model="primary", x=560, y=100)
def respond(state: dict) -> dict:
    return {**state, "status": "ok"}


# --- AIDE Graph Edges ---
agent.connect("intake", "lookup")
agent.connect("lookup", "respond")
`,
    "utf8"
  );

  fs.writeFileSync(
    path.join(root, "discovery/environment.yaml"),
    `apiVersion: aide/v1
client: Client Corp
ticketRef: FDE-101
systems:
  - id: core-api
    name: Core Client API
    kind: api
    access: read
    auth: mTLS
    pii: false
permissions:
  - principal: svc-aide-agent
    system: core-api
    scope: read:records
    status: approved
`,
    "utf8"
  );

  fs.writeFileSync(
    path.join(root, "policies/default.yaml"),
    `apiVersion: aide/v1
id: default-guardrails
name: Default FDE Guardrails
rules:
  - id: no-pii-in-code
    type: pii_guard
    severity: error
  - id: approved-tools-only
    type: tool_allowlist
    severity: error
    allowedTools:
      - internal_search
  - id: eval-coverage-required
    type: eval_coverage
    severity: warning
  - id: air-gapped-network
    type: network_isolation
    severity: error
`,
    "utf8"
  );

  fs.writeFileSync(
    path.join(root, "evals/smoke.yaml"),
    `apiVersion: aide/v1
id: smoke
name: Smoke Eval Suite
agent: main-agent
dataset: evals/datasets/smoke.jsonl
passThreshold: 0.9
assertions:
  - id: status-ok
    type: exact_field
    field: status
    value: ok
  - id: no-pii
    type: no_pii_leak
`,
    "utf8"
  );

  fs.writeFileSync(
    path.join(root, "evals/datasets/smoke.jsonl"),
    `{"id":"case-01","input":{"query":"Check account status"},"expected":{"status":"ok"}}\n{"id":"case-02","input":{"query":"Verify coverage"},"expected":{"status":"ok"}}\n`,
    "utf8"
  );

  fs.writeFileSync(
    path.join(root, "deploy/client-vpc.yaml"),
    `apiVersion: aide/v1
id: client-vpc
name: Client VPC Cluster
environment: vpc
strategy: container-bundle
namespace: aide-agents
gates:
  requireEvalsPass: true
  minEvalPassRate: 0.9
  requirePoliciesPass: true
`,
    "utf8"
  );
}
