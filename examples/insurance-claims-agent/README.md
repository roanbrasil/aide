# Insurance claims agent (sample project)

An agent that triages a claim, looks up the policy and answers. Use it to try every part of AIDE.

> **What is simulated today:** eval results, flow actions, hooks and connectors. The agent graph, files you run,
> notebooks, model calls, the assistant, validation and guardrail checks are real.

## Open it

```bash
npm install && npm run build          # once, from the repository root
node packages/cli/dist/index.js studio --project examples/insurance-claims-agent
```

Open the full URL that is printed, including `#token=…`. The token protects the local API, which can run code.
The desktop app does this for you (**File → Open project**). In the commands below, `aide` means
`node packages/cli/dist/index.js`.

## The workspaces (left rail)

| Workspace | What you do there |
| --- | --- |
| **Home** | Project summary, templates for new projects, this guide |
| **Build** | Draw the agent, edit code, run things |
| **Evals** | Run suites, inspect each case, add cases |
| **Guard** | Guardrail results, findings and data contracts |
| **Ship** | Quality gates and the release package |

Side panels (right edge): AI Assistant, Models, Connections, Project, Run and Terminal. Each has a close button.

## Build

Switch between **Visual**, **Split** and **Code** at the top.

- **Add a block:** drag Router, Tool, Model, Memory or Human review from the left onto the canvas.
- **Connect:** drag from a block's right port to another block. Select a link and press Delete to remove it.
- **See the code of a block:** double-click it. The canvas and `agents/claims_agent.py` stay in sync.
- **Run agent:** executes the Python functions. Give it for example
  `{"policy_id": "POL-20001", "claim_type": "auto", "amount": 12500}` and click each step to see input and output.
- **Right-click** files, folders, tabs, blocks, links, run steps and the terminal for their actions.

### Code checks

Python, YAML, JSON, JSONL and Rust files are checked as you type; errors are underlined and listed in **Problems**.
**Format** (Shift+Alt+F) reformats the file. Python uses `ruff` when installed. The same checks run with `aide lint`.

## Models and the assistant

Open **Models** to add or test a model: Ollama, vLLM, any OpenAI-compatible gateway, OpenAI or Anthropic.
API keys are read from environment variables and never stored in the project. With `network.mode: closed`, only
this machine and the endpoints in `allowedEndpoints` are reachable.

The **AI Assistant** can list and read files, check guardrails and run evals. It cannot change anything.
Tool use needs a model that supports tool calling.

## Evals

Pick a suite, press **Run evals**, filter to failed cases and select one to compare input, expected and output.
**Add case** appends a line to the dataset. Results are simulated for now. Release gates mark them as simulated.

## Guard and Ship

**Guard → Check now** runs the rules in `policies/`. **Ship → Pack release** builds a bundle only when the gates in
`deploy/` pass.

## Start your own project

```bash
aide templates                       # list templates
aide init my-project --template ml
aide doctor --project my-project     # check Python and Rust
aide studio --project my-project
```

| Template | Contents |
| --- | --- |
| `empty` | Manifest and folders only |
| `starter` | Three Python blocks, eval, guardrails, deploy target |
| `harness` | Tool-using agent loop with prompts and skills |
| `langchain` | Chat model through LangChain (install `requirements.txt`) |
| `rag` | Answers from local Markdown documents |
| `ml` | Train/test data, logistic regression, k-NN, k-means, a notebook |
| `deep-learning` | NumPy network, PyTorch MLP and CNN |
| `notebook` | Local notebook with sample data |
| `rust-ml` | Cargo package with k-NN |

In the desktop app, **Home → template card** asks for a folder and creates the project.

### From scratch

1. `aide init my-project --template empty`.
2. In `aide.yaml`, add an agent: `agents: [{ id: main, name: Main, entry: agents/agent.py, runtime: python }]`.
3. Create `agents/agent.py`, open **Build** and drag blocks onto the canvas.
4. Add a suite in `evals/`, rules in `policies/` and a target in `deploy/`.

## Algorithms, notebooks, Python and Rust

- **New from algorithm:** right-click a folder. Classification, regression, clustering, neural networks and deep
  learning, written ahead of time so they cost no model tokens (`aide snippets`, `aide add knn`).
  They read `data/train.csv` and `data/test.csv`: header row, numeric features, target in the last column.
- **Run file:** `.py` and `.rs` files, with output in the Run panel (`aide run src/knn.py`).
- **Notebooks:** open an `.ipynb`. Shift+Enter runs a cell; **Ask AI** writes a cell with your configured model.
- **Tools → Toolchain:** shows what is installed.
  - Python 3.10+; **Set up Python environment** creates `.venv` and installs `requirements.txt` (downloads packages).
  - Rust through [rustup](https://rustup.rs), with `rustfmt` and `clippy`. **Check crate** shows compiler errors.

Running a file, a notebook cell or a Cargo build executes code on your machine. Only open projects you trust.
