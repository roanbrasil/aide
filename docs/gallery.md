# Architecture Diagrams & Studio Gallery

Explore AIDE's interactive **Mermaid architecture diagrams** and live **Studio & Desktop screenshots**.

---

## 1. Interactive Architecture Diagrams

### End-to-End AIDE Platform Architecture

```mermaid
flowchart TB
  subgraph Surfaces["Developer Surfaces (100% Parity)"]
    CLI["Headless CLI\n(aide)"]
    WEB["AIDE Studio Web\n(8 Workspaces)"]
    DESK["Native Desktop IDE\n(Electron)"]
    VSC["VS Code Extension"]
    HEADLESS["Production Headless Server\n(/healthz, /metrics, /v1/jobs)"]
  end

  subgraph Core["@aide-ide/core + Rust Engine (crates/aide-core)"]
    SYNC["Lossless Canvas ↔ Code\n(18 Block Types)"]
    SQUAD["Agent Squads & Board\n(GitHub/GitLab/Jira Sync)"]
    RAG["RAG & Vector Stores\n(Ollama bge-m3 / pgvector / Qdrant)"]
    GW["Model Gateway\n(Fallback, Cache, Budgets)"]
    GUARD["Guardrails, Red-Team\n& Compliance Packs"]
    TUN["Cloud DB Tunnels\n(SSH / SSM / IAP / K8s / CF)"]
    PLUG["Plugin SDK & Webhooks\n(HMAC-SHA256)"]
  end

  Surfaces --> Core
  Core --> GIT[("Single Git Repository\n(aide.yaml, agents/, evals/, policies/, specs/)")]
```

### Multi-Agent Software Engineering Squad (`examples/fastapi-squad`)

```mermaid
flowchart LR
  REQ["Business Request"] --> FA["1. Functional Analyst\n(requirements.md · AC-1..AC-5)"]
  FA --> AR["2. Software Architect\n(design.md · Pydantic v2)"]
  AR --> DEV["3. Python FastAPI Dev\n(app/schemas.py, store.py, main.py)"]
  DEV --> QA["4. QA Engineer\n(tests/test_api.py · TestClient)"]
  QA -->|"All 5 tests pass"| GATE["Human Review Gate\n(.aide/board.yaml)"]
  QA -->|"Failure"| DEV
```

### FDE Lifecycle & Delivery Pipeline

```mermaid
flowchart LR
  D1["1. Discover\n(Systems & Lineage)"] --> D2["2. Build\n(Canvas, Squads, RAG)"]
  D2 --> D3["3. Evaluate\n(Single & Multi-turn Evals, Perf)"]
  D3 --> D4["4. Harden\n(Policies, Red-Team, Compliance)"]
  D4 --> D5["5. Deploy\n(Air-Gap, Edge, Model Registry)"]
  D5 --> D6["6. Operate\n(OTLP Traces, Cost Ledger, Headless)"]
```

### Project Model Layout

![AIDE Project Model](assets/project-model.png)

---

## 2. Live AIDE Studio & Desktop Gallery

### Build Workspace — Visual Agent Graph & Code Sync
![AIDE Build Workspace](assets/screenshot-build.png)

### Board Workspace — Git-First Kanban & Agent Squads
![AIDE Board Workspace](assets/screenshot-board.png)

### AI Studio — Video Storyboards & Media Tool Plugins (ComfyUI, Wan 2.2, VoxCPM2)
![AIDE AI Studio Workspace](assets/screenshot-aistudio.png)

### Plugins, Webhooks & Cloud Database Tunnels
![AIDE Plugins Workspace](assets/screenshot-plugins.png)

### Evals, Guardrails, Flows & Code Editor
<div class="grid" markdown>

![AIDE Evals](assets/screenshot-evaluate.png)

![AIDE Validate](assets/screenshot-validate.png)

![AIDE Automation Flow](assets/screenshot-flow.png)

![AIDE Code Editor](assets/screenshot-code.png)

</div>

### Native Desktop Welcome Screen
![AIDE Desktop Welcome](assets/screenshot-welcome.png)
