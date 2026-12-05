# Why I Built AIDE: An Open-Source IDE for Forward Deployed AI Engineers

*Today's agentic IDEs solved writing code. AIDE is an open-source effort to solve everything else required to ship an AI agent inside a real client environment.*

![AIDE — Artificial Intelligent Development Environment](../assets/aide-hero.jpg)

---

If you have ever deployed an AI agent inside an enterprise client's VPC, you already know a painful truth: **writing the agent's Python or TypeScript code is the easy part.**

Modern agentic IDEs have made generating code astonishingly fast. You can scaffold a multi-step agent in an afternoon. And yet, weeks later, that same agent is still stuck in staging—or quietly abandoned—because of everything that happens *around* the code:

- **Discovery is scattered across Slack threads and spreadsheets.** Which of the client's 12 internal systems contain PII? Which IAM scopes are approved vs. pending? Which Jira ticket owns the blocker?
- **Visual flow builders and real code live in separate worlds.** Product and ops teams love visual canvases like n8n, while engineers need Git, code review, tests, and debuggers. The moment you export from a visual builder to code, the two drift apart forever.
- **Evals are an afterthought.** Nobody knows which specific node in an agent graph broke when a prompt or tool changed—or whether a regression slipped past a Friday commit.
- **Guardrails aren't testable in the editor.** PII leaks, unapproved MCP tools, and broken data contracts only surface during security review (or worse, in production).
- **Client environments are closed.** Air-gapped networks and strict VPCs break tools that assume unrestricted outbound cloud telemetry or SaaS dashboards.

That gap is why we are building **AIDE — Artificial Intelligent Development Environment (Community Edition)** at **[Daath AI](https://daath.ai)**, now open-source under the Apache 2.0 license at **[github.com/roanbrasil/aide](https://github.com/roanbrasil/aide)**.

---

## Four Worlds Converging Over One Git Project Model

Think of AIDE as the convergence of **IntelliJ / VS Code**, **n8n**, **Claude Cowork / Antigravity**, and a **Universal Enterprise Integration Hub**—all built over one Git-versioned project model:

1. **IntelliJ / VS Code-grade Code Editor & Extension** with JSON Schema validation, inline policy diagnostics, Git, and an integrated terminal.
2. **n8n-style Visual Canvas** with two modes: an **Agent Graph** bidirectionally synced with Python/TypeScript code, and **Automation Flows** with triggers, conditionals, loops, and step-by-step input/output inspection.
3. **Claude Cowork / Antigravity-style Autonomous FDE Coworker** (roadmap) to plan tasks, run evals, diagnose failing nodes, fix regressions, and orchestrate multi-agent delivery workflows.
4. **Universal MCP & Enterprise Tool Hub + Headless CLI (`aide`)** integrating with Jira, Slack, GitHub, GitLab, Linear, ServiceNow, PagerDuty, Notion, PostgreSQL, Snowflake, Kubernetes, OpenTelemetry, Ollama, vLLM, and any MCP server—with 100% CLI parity for air-gapped client VPCs.

Everything is built on **five non-negotiable architectural principles**:

1. **Git is the single source of truth.** CLI, visual canvas, and editor all read and write the exact same plain-text files. Zero durable state lives only in the UI.
2. **100% CLI parity.** Anything you can click in AIDE Studio, you can run in CI (`aide validate`, `aide eval run`, `aide policy check`, `aide flow run`, `aide deploy pack`).
3. **Lossless bidirectional Canvas ↔ Code sync.** Drag a node or add a human-in-the-loop step on the canvas, and `agents/*.py` updates in place while preserving your comments and business logic. Edit the code, and the canvas updates immediately.
4. **Plugin-first architecture.** All six native lifecycle modules, evaluators, and hook connectors register through the exact same public `PluginRegistry` API that third-party plugins use.
5. **Air-gapped by default.** Zero outbound telemetry. Models can be local, private client VPC endpoints, or explicitly allowlisted APIs.

---

## What an AIDE Project Looks Like

Every AIDE workspace is a clean, Git-versioned directory backed by JSON Schemas:

```text
my-fde-agent/
├── aide.yaml          # Manifest: agents, models, tools, connectors, plugins, network mode
├── agents/            # Agent source code (Python & TypeScript) synced with the Canvas
├── flows/             # n8n-style automation flows (YAML, one per file)
├── discovery/         # Living map of client systems, datasets, and IAM permissions
├── contracts/         # Data contracts & JSON Schemas
├── evals/             # Eval suites (YAML) + regression datasets (JSONL)
├── policies/          # Guardrails & safety policies (YAML)
├── hooks/             # Event -> Action rules (eval.failed -> Jira, commit -> evals)
├── deploy/            # Deployment targets & generated air-gap bundles
└── .aide/runs/        # Execution results & traces (gitignored)
```

Instead of bolting governance on at the end, AIDE organizes the workspace around the **6 phases of an FDE engagement**:

**`1 Discover` → `2 Build` → `3 Evaluate` → `4 Harden` → `5 Deploy` → `6 Operate`**

---

## Seeing It in Action

AIDE ships with a complete reference project (`examples/insurance-claims-agent`) modeling an insurance claims triage agent (`Triage` → `Lookup Policy` → `Respond`) deployed inside a closed client VPC with 12 discovered systems.

![AIDE Evaluate Phase](../assets/screenshot-evaluate.png)

When an eval suite runs, failures aren't buried in a terminal log—**they light up the exact failing node on the canvas**. Clicking the node jumps straight to the handler line in `agents/claims_agent.py`, and one click triggers the `eval.failed` hook to open a Jira ticket. Once the bug is fixed and all **50/50 evals** and **5 guardrail policies** pass, `aide deploy pack` clears the release gates and generates the Dockerfile, Kubernetes manifest, and air-gap release bundle.

And for operational glue—like escalating failed evals to Jira and Slack—you can build and step through **n8n-style YAML flows** right inside the same IDE:

![AIDE Automation Flows](../assets/screenshot-flow.png)

---

## Try It Locally (Native Desktop App or CLI)

AIDE Community Edition runs as a **native Electron desktop app** (with installers for **Linux**, **macOS**, and **Windows** via GitHub Releases), a **VS Code extension**, or a standalone **CLI**:

```bash
git clone https://github.com/roanbrasil/aide.git
cd aide
npm install
npm run build
npm test

# Launch the visual IDE locally
npm run studio
```

---

## We're Building This in the Open — Come Contribute!

AIDE is an early, working MVP—and there is a lot of exciting engineering ahead to turn it into the definitive open-source IDE for AI and Forward Deployed Engineers.

If this problem resonates with you, **I would love your help**. Whether you want to build a connector, improve the editor, design an evaluator, or test AIDE on a real agent workflow, we have opened our initial roadmap as GitHub Issues in English:

- **[#1 — Monaco Editor with LSP/DAP & Schema-Aware Autocomplete](https://github.com/roanbrasil/aide/issues/1)**
- **[#2 — Interactive Canvas Edge Drawing & Tree-Sitter AST Sync](https://github.com/roanbrasil/aide/issues/2)**
- **[#3 — Live LLM & MCP Execution Adapters (Ollama, vLLM, Client VPC)](https://github.com/roanbrasil/aide/issues/3)**
- **[#4 — Production Connectors for Jira, Slack, Linear, GitHub & MCP](https://github.com/roanbrasil/aide/issues/4)**
- **[#5 — Live OpenTelemetry (OTLP) Trace Ingestion & Incident-to-Eval](https://github.com/roanbrasil/aide/issues/5)**
- **[#6 — Helm Chart, Terraform & Signed Air-Gapped OCI Bundles](https://github.com/roanbrasil/aide/issues/6)**
- **[#7 — Automated Client System & MCP Schema Discovery Crawler](https://github.com/roanbrasil/aide/issues/7)**
- **[#8 — Dynamic Plugin Loader & Community Plugin SDK](https://github.com/roanbrasil/aide/issues/8)**

👉 **Star the repo, explore the code, or pick up an issue:** **[https://github.com/roanbrasil/aide](https://github.com/roanbrasil/aide)**

If you're an FDE, AI engineer, or platform builder who has felt the pain of taking an agent from prototype to a locked-down client VPC, drop a comment or open an issue—let's build the IDE this craft deserves.
