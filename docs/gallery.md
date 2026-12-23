# Architecture Diagrams & Studio Gallery

Explore AIDE's interactive **Mermaid architecture diagrams** and live **Studio & Desktop screenshots**.

---

## 1. Interactive Architecture Diagrams

### End-to-End AIDE Platform Architecture

```mermaid
flowchart TB
  subgraph Surfaces["Developer Surfaces (100% Parity)"]
    CLI["Headless CLI\n(aide)"]
    WEB["AIDE Studio Web\n(10 Workspaces)"]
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

## Studio walkthrough

Run `npm run studio` after building the repository. This walkthrough uses the bundled insurance claims project. The screenshots show Studio on the development branch. Older desktop releases may have different controls.

### 1. Check the project on Home

Select **Home** on the left. Check that the project name is **insurance-claims-agent** and that it lists one agent and two evaluation suites. Choose **Go to Build**.

![Home showing the sample project and available checks](assets/screenshot-welcome.png)

### 2. Follow a claim through Build

Select **claims-agent**, then **Run agent**. Enter this initial state and choose **Run**.

```json
{"policy_id":"POL-20001","claim_type":"auto","amount":12500}
```

Select **triage**, **lookup_policy**, and **respond** in order. The bottom pane shows the state before and after each step. If the final response looks wrong, find the first step whose output differs from what you expected.

![Three agent steps with input and output in the Run pane](assets/screenshot-build.png)

### 3. Read the handler

In the Project panel, expand **agents**, select **claims_agent.py**, and choose **Code**. Find the policy lookup handler. Switch to **Split** to see its position in the graph while reading the implementation.

![Python handler in the project editor](assets/screenshot-code.png)

### 4. Test an exception in Evals

Choose **Evals**, select **claims-edge**, and run **Run evals**. Inspect the input and the two assertions. The expected behavior is to withhold approval and keep personal information out of the result. Select **Failed only** to isolate regressions. Return to **All cases** to see passing examples.

![One edge case with both assertions passing](assets/screenshot-evaluate.png)

### 5. Run an escalation flow

Return to **Build**. Under **Canvases**, select **Eval Regression Escalation Flow** and switch to **Visual**. Click **Run flow**. Select a step in the bottom pane to see which condition determined the branch. The flow can also be run with `npm run demo:flow`.

![Escalation flow and its conditional paths](assets/screenshot-flow.png)

### 6. Check policy coverage in Guard

Open **Guard** and choose **Validate all**. Read the status of each check. A skipped check has no result. Use **Check policies** after editing a policy to run that subset again.

![Validation results and individual policy checks](assets/screenshot-validate.png)

### 7. Plan work on Board

Open **Board** and inspect **TASK-002**. Its dependency is **TASK-001**. Claim the first task before starting the dependent audit. Review changes to `.aide/board.yaml` in Git before sharing them.

![Board with two sample tasks and an explicit dependency](assets/screenshot-board.png)

### 8. Plan a short video in AI Studio

Choose **AI Studio** and inspect the media plugin status. Select **+ New Storyboard** and give it a name such as “Claims review”. Add a scene describing a reviewer opening a claim. Review the duration and model choices before exporting the plan. Rendering requires the corresponding tools and models.

![Storyboard controls and media plugin availability](assets/screenshot-aistudio.png)

### 9. Find a plugin

Open **Plugins** and search for `postgres`. Choose **MCP connector** in the category list. Review the description, author, license, and version. **Install** writes files to the active project. Use a disposable project for your first installation and inspect the Git diff before running the connector.

![Marketplace with search, category filters and install controls](assets/screenshot-plugins.png)

For a local extension, choose **+ Create Plugin**, enter `claims-tools`, select the `tool` template and supply a description. Look under **Installed** for project plugins. A catalog entry that adds a policy or a template may only appear in the project files.

### 10. Inspect integrations

Select **Tunnels & webhooks**. Check the detected command-line tools before adding a tunnel. For a local exercise, inspect the empty configuration and leave it unchanged. Registering a webhook requires a real destination or a local test receiver.

![Separate tunnel and webhook settings](assets/screenshot-integrations.png)

### 11. Review the release target

Select **Ship**. Confirm the target and namespace. For this sample, the target is **Meridian Mutual Air-Gapped VPC**. Choose **Pack release** to build the bundle. If a gate fails, review the related evaluation or policy before retrying. Packaging alone does not deploy the agent.

![Ship view with the configured VPC target](assets/screenshot-ship.png)

### 12. Inspect the agent office

Select **Mission 3D** to view the configured agents and drivers. A station on the canvas does not prove that its model is installed. Check availability before launching a mission.

![Mission Control and agent stations in the sample project](assets/screenshot-mission-3d.png)

### 13. Compare models

Select **Arena Lab** and enter the names of installed models. Review the prompt before running it against each model. The Git review status in the upper right refers to local changes. An unavailable repository has no approval.

![Arena model selectors, prompt field and routing controls](assets/screenshot-arena-lab.png)

### 14. Design a process

Press **Ctrl+K**, choose **Open or create BPMN process** and accept the sample path. Select a task, assign a project agent and check the process before testing it. Close the editor to return to Studio.

![BPMN editor showing connected tasks and the agent assignment panel](assets/screenshot-bpmn-process.png)

### 15. Inspect a session

Select **DVR** in the toolbar. Choose a recorded session and use the timeline to inspect frames. The example shows a new session without recorded frames. Treat recordings and exported Markdown as project data.

![Session DVR with the playback controls and empty timeline](assets/screenshot-session-dvr.png)

### Connect Ayllu to an AIDE project

1. Start the Kafka or Chaski broker and [install Ayllu](https://github.com/roanbrasil/ayllu). Open the project in Studio and select **Ayllu** in the left rail.
2. Enter the absolute path of the trusted launcher, such as `/home/dev/ayllu/ayllu`. Choose Kafka and room `kafka-demo`. Set the model to a chat tag from `ollama list`.
3. Leave the outbound message limit at 8 KiB for the first run. **Save settings** writes the local participant to `.aide/mcp.json`. Review machine-specific paths before committing.
4. Click **Test connection**. This starts the configured executable and lists the allowed MCP tools. Expect inbox, discuss, usage and start_discussion. This check does not start the agent CLIs.
5. Run `./ayllu web --broker kafka --room kafka-demo` in the Ayllu checkout. Enter `chaski-lab` in **Thread** and click **Open Mission Control**. An empty timeline means no events are visible on that thread yet.

![Ayllu project settings with Kafka selected and the four allowed MCP tools discovered](../assets/screenshot-ayllu.png)
