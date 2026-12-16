# AIDE — Artificial Intelligent Development Environment

<p align="center">
  <img src="assets/aide-hero.jpg" alt="AIDE — Artificial Intelligent Development Environment" style="border-radius: 12px; max-width: 100%;" />
</p>

**AIDE** is the open-source, **Git-first**, **air-gap-ready** IDE and platform for building, evaluating, securing, and shipping production AI systems — combining visual Agent Graphs, Agent Squads, Kanban Boards, local Ollama & RAG pipelines, Compliance Packs, Cloud Database Tunnels, AI Video Storyboard Studio, and a VS Code/IntelliJ-style Plugin SDK.

---

## Core Highlights

<div class="grid cards" markdown>

-   :material-graph-outline:{ .lg .middle } **Lossless Canvas ↔ Code Sync**

    ---

    Design 18 agent graph block types visually and watch Python (`@aide.node`) or TypeScript code update in place while preserving your comments and logic.

-   :material-account-group-outline:{ .lg .middle } **Agent Squads & Git Kanban Board**

    ---

    Coordinate specialized assistants (Functional Analyst, Architect, Dev, QA) via `.aide/board.yaml` with DAG dependencies, human review gates, and live GitHub/GitLab/Jira sync.

-   :material-shield-check-outline:{ .lg .middle } **Hardening, Red-Team & Compliance**

    ---

    Run automated OWASP LLM Top 10 Red-Teaming, EU AI Act / NIST AI RMF / ISO 42001 compliance packs, SARIF 2.1.0 scans, and OpenTelemetry GenAI (`gen_ai.*`) tracing.

-   :material-server-network:{ .lg .middle } **Local Models, RAG & Cloud Tunnels**

    ---

    Manage local Ollama models on your GPU, build offline `bge-m3` RAG pipelines, and connect safely to AWS/GCP/Azure/K8s databases over localhost tunnels.

-   :material-movie-open-outline:{ .lg .middle } **AI Studio & Plugin SDK**

    ---

    Build AI video storyboards (ComfyUI, Wan 2.2, VoxCPM2, FFmpeg), extend AIDE with custom plugins (`aide-plugin.json`), and automate via HMAC-SHA256 webhooks.

-   :material-rocket-launch-outline:{ .lg .middle } **Edge, Headless Server & MLOps**

    ---

    Package quantized bundles for Jetson Orin / Raspberry Pi / WASM, serve `/healthz` + Prometheus `/metrics` + `/v1/jobs`, and version models in `.aide/model-registry.yaml`.

</div>

---

## Quickstart

```bash
git clone https://github.com/roanbrasil/aide.git
cd aide
npm install
npm run build
npm test

# Check your local environment (Node, Python, Rust, Docker, Ollama, GPU)
node packages/cli/dist/index.js preflight

# Launch AIDE Studio with the FastAPI Engineering Squad sample
node packages/cli/dist/index.js studio --project examples/fastapi-squad --port 4310
```

!!! tip "Explore Next"
    - Follow the **[FastAPI Engineering Squad Step-by-Step Guide](FASTAPI-SQUAD-GUIDE.md)** to see 4 agents build and QA-test a real Python FastAPI API.
    - Browse the **[Diagrams & Screenshot Gallery](gallery.md)** for interactive Mermaid architecture diagrams and live Studio screenshots.
    - Check the **[CLI & API Reference](reference.md)** for all commands and `/api/*` routes.
