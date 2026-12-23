<p align="center"><img src="assets/aide-mark.svg" width="86" alt="AIDE"></p>

# AIDE Community Edition

AIDE is a development environment for building and testing AI agents. Open a project, run its agent, and inspect the input and output of each step. The code, evaluation cases, and release rules live in the same Git repository.

[Download AIDE](https://github.com/roanbrasil/aide/releases/latest) · [Studio walkthrough](docs/gallery.md#studio-walkthrough) · [Release notes](https://github.com/roanbrasil/aide/releases) · [Tags](https://github.com/roanbrasil/aide/tags)

![AIDE Studio showing a three-step insurance claim run](assets/screenshot-build.png)

[Architecture diagrams and integration boundaries](AGENT_ARCHITECTURE.md)

Model and [test local agent processes](AGENT_ARCHITECTURE.md#interactive-bpmn-test-runs) with the [BPMN process editor](AGENT_ARCHITECTURE.md#bpmn-process-editor) in **File → BPMN process…**.
Compare [chat model responses](AGENT_ARCHITECTURE.md#compare-chat-models-inside-a-bpmn-test) on the same process state before choosing which output to pass on.
[Pause and resume a local BPMN test](AGENT_ARCHITECTURE.md#recover-a-local-bpmn-test) across Studio restarts with optional checkpoints.

[Agent Live Studio](docs/live-studio.md) runs a sequence of agents with a review before each handoff. Open **Run → Agent Live Studio**.
Run standalone agents in [Agentic Sandbox](AGENT_ARCHITECTURE.md#agentic-sandbox-and-live-logs) and watch live logs during a BPMN test.

## Run your first claim

Use Node.js 20 or later, npm 10 or later, Git, and Python 3 for the sample handlers. Run these commands in a terminal.

```bash
git clone https://github.com/roanbrasil/aide.git
cd aide
npm ci
npm run build
npm run studio
```

1. Open the local URL printed by Studio. It includes a session token. Keep it private.
2. In **Build**, select **claims-agent** and click **Run agent**. Keep the sample input and click **Run**.
3. Select **Lookup Policy** in the run results. Compare the policy ID in the input with the value returned by the handler.
4. Open **Evals**, choose **claims-edge**, and click **Run evals**. The case checks whether the agent refuses to approve a claim without a verifiable policy.

The example runs Python code on your computer. Review any unfamiliar project before running its agents or installing plugins.

## Where to go next

| Task | Guide |
| --- | --- |
| Explore all eight Studio workspaces | [Screenshots and worked examples](docs/gallery.md#studio-walkthrough) |
| Use a local model or work with documents | [Tutorials](docs/TUTORIALS.md) |
| Coordinate a team of agents | [FastAPI squad](docs/FASTAPI-SQUAD-GUIDE.md) |
| Write a plugin | [Plugin guide](docs/PLUGINS.md) |
| Run checks in CI | [CLI reference](docs/reference.md) |

For the sample project, run `npm run demo:validate`, `npm run demo:eval`, and `npm run demo:policy` from the repository root.

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Apache 2.0](LICENSE)

<a href="https://daath.ai"><img src="assets/daath-logo.png" alt="daath.ai" width="52"></a> Developed by [daath.ai](https://daath.ai).

[Operational changes and verification](RELIABILITY.md) · [AI priorities and evaluation](AI-STRATEGY.md)
