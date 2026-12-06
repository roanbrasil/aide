import fs from "node:fs";
import path from "node:path";
import { SNIPPETS } from "../snippets/index.js";

export interface ProjectTemplate {
  id: string;
  name: string;
  description: string;
  files: (name: string) => Record<string, string>;
}

const GITIGNORE = ".aide/runs/\ndeploy/bundles/\n__pycache__/\n.venv/\nnode_modules/\n.env\n";

const manifest = (name: string, agents: string, extra = "") => `apiVersion: aide/v1
name: ${name}
version: 0.1.0
client:
  name: Client Corp
  environment: vpc
  ticketPrefix: FDE
network:
  mode: closed
  allowedEndpoints: []
models:
  - id: local
    provider: local
    model: llama3.1:8b-instruct-q4_K_M
    endpoint: http://127.0.0.1:11434/v1
    temperature: 0.1
agents:${agents}${extra}
`;

const oneAgent = (id: string, label: string, file = "agents/agent.py") => `
  - id: ${id}
    name: ${label}
    entry: ${file}
    runtime: python
    model: local`;

const policies = (tools: string[]) => `apiVersion: aide/v1
id: default-guardrails
name: Default Guardrails
rules:
  - id: no-secrets-in-code
    type: pii_guard
    severity: error
  - id: approved-tools-only
    type: tool_allowlist
    severity: error
    allowedTools:${tools.length ? tools.map((t) => `\n      - ${t}`).join("") : " []"}
  - id: eval-coverage
    type: eval_coverage
    severity: warning
  - id: closed-network
    type: network_isolation
    severity: error
`;

const evals = (agent: string) => ({
  "evals/smoke.yaml": `apiVersion: aide/v1
id: smoke
name: Smoke Suite
agent: ${agent}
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
  "evals/datasets/smoke.jsonl": `{"id":"case-01","input":{"question":"What is the status of my account?"},"expected":{"status":"ok"}}
{"id":"case-02","input":{"question":"Summarise the last ticket"},"expected":{"status":"ok"}}
`,
});

const DEPLOY = `apiVersion: aide/v1
id: client-vpc
name: Client VPC
environment: vpc
strategy: container-bundle
namespace: aide-agents
gates:
  requireEvalsPass: true
  minEvalPassRate: 0.9
  requirePoliciesPass: true
`;

const readme = (name: string, template: string, notes: string) => `# ${name}

Created with the AIDE **${template}** template.

${notes}

## Run it

\`\`\`bash
aide validate                 # check every YAML file
aide agent run --input '{"question":"hello"}'
aide eval run --suite smoke   # eval results are simulated for now
aide policy check
aide deploy pack
aide studio                   # open the visual IDE
\`\`\`

## Layout

| Folder | What goes there |
| --- | --- |
| \`agents/\` | Agent code. \`@aide.node\` functions are the blocks on the canvas |
| \`evals/\` | Suites (YAML) and datasets (JSONL) |
| \`policies/\` | Guardrails |
| \`flows/\` | Automation flows |
| \`deploy/\` | Release targets and gates |
`;

const common = (name: string, template: string, notes: string, tools: string[] = []) => ({
  ".gitignore": GITIGNORE,
  "README.md": readme(name, template, notes),
  "policies/default.yaml": policies(tools),
  "deploy/client-vpc.yaml": DEPLOY,
});

const LLM_HELPER = `"""Minimal client for the OpenAI-compatible endpoint (standard library only)."""
import json
import os
import urllib.request

ENDPOINT = os.environ.get("AIDE_LLM_ENDPOINT", "http://127.0.0.1:11434/v1")
MODEL = os.environ.get("AIDE_LLM_MODEL", "llama3.1:8b-instruct-q4_K_M")


def complete(messages: list) -> str:
    body = json.dumps({"model": MODEL, "messages": messages, "temperature": 0.1}).encode()
    headers = {"Content-Type": "application/json"}
    if os.environ.get("AIDE_LLM_API_KEY"):
        headers["Authorization"] = "Bearer " + os.environ["AIDE_LLM_API_KEY"]
    request = urllib.request.Request(ENDPOINT + "/chat/completions", data=body, headers=headers)
    with urllib.request.urlopen(request, timeout=25) as response:
        return json.load(response)["choices"][0]["message"]["content"]
`;

/** Two noisy, linearly separable classes, generated deterministically. */
function dataset(rows: number, seed: number): string {
  let state = seed;
  const random = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const lines = ["x1,x2,label"];
  for (let i = 0; i < rows; i++) {
    const x1 = random() * 2 - 1;
    const x2 = random() * 2 - 1;
    lines.push(`${x1.toFixed(4)},${x2.toFixed(4)},${x1 + x2 + (random() - 0.5) * 0.3 > 0 ? 1 : 0}`);
  }
  return `${lines.join("\n")}\n`;
}

const DATA = () => ({ "data/train.csv": dataset(240, 7), "data/test.csv": dataset(60, 99) });
const code = (id: string) => SNIPPETS.find((s) => s.id === id)!.code;

const mlReadme = (name: string, template: string, steps: string) => `# ${name}

Created with the AIDE **${template}** template.

The sample data in \`data/\` is synthetic. Replace \`train.csv\` and \`test.csv\` with yours: header row,
numeric features, target in the last column.

${steps}
`;

const notebook = (cells: Array<["markdown" | "code", string]>) =>
  `${JSON.stringify(
    {
      cells: cells.map(([cell_type, source]) => ({
        cell_type,
        metadata: {},
        source: source.split("\n").map((l, i, all) => (i < all.length - 1 ? `${l}\n` : l)),
        ...(cell_type === "code" ? { execution_count: null, outputs: [] } : {}),
      })),
      metadata: { kernelspec: { name: "python3", display_name: "Python 3", language: "python" } },
      nbformat: 4,
      nbformat_minor: 5,
    },
    null,
    1
  )}\n`;

const ML_TEMPLATES: ProjectTemplate[] = [
  {
    id: "ml",
    name: "Machine learning",
    description: "Train and test data, three classic algorithms that run without dependencies, and a notebook.",
    files: (name) => ({
      ".gitignore": GITIGNORE,
      "aide.yaml": manifest(name, " []"),
      "README.md": mlReadme(name, "ml", "Open `src/logistic_regression.py` and press **Run**. Right-click a folder → **New from algorithm** for more."),
      ...DATA(),
      "src/logistic_regression.py": code("logistic"),
      "src/knn.py": code("knn"),
      "src/kmeans.py": code("kmeans"),
      "notebooks/explore.ipynb": notebook([
        ["markdown", "# Explore the data\nRun cells with Shift+Enter. Variables stay alive between cells."],
        ["code", 'import csv\n\nrows = list(csv.reader(open("data/train.csv")))\nheader, data = rows[0], [[float(v) for v in r] for r in rows[1:]]\nlen(data), header'],
        ["code", "positives = sum(r[-1] for r in data)\nprint(f\"positive class: {positives / len(data):.1%}\")"],
      ]),
    }),
  },
  {
    id: "deep-learning",
    name: "Deep learning",
    description: "A network from scratch in NumPy, PyTorch MLP and CNN, train and test data.",
    files: (name) => ({
      ".gitignore": GITIGNORE,
      "aide.yaml": manifest(name, " []"),
      "README.md": mlReadme(name, "deep-learning", "Use **Tools → Set up Python environment** (downloads packages), then run `src/mlp_numpy.py` or `src/mlp_torch.py`."),
      "requirements.txt": "numpy\ntorch\n",
      ...DATA(),
      "src/mlp_numpy.py": code("mlp-numpy"),
      "src/mlp_torch.py": code("mlp-torch"),
      "src/cnn_torch.py": code("cnn-torch"),
    }),
  },
  {
    id: "notebook",
    name: "Notebook",
    description: "A local notebook with sample data. Code runs on your machine, AI help comes from your own model.",
    files: (name) => ({
      ".gitignore": GITIGNORE,
      "aide.yaml": manifest(name, " []"),
      "README.md": mlReadme(name, "notebook", "Open `notebooks/main.ipynb`. **Ask AI** writes a cell using the model configured in `aide.yaml`."),
      ...DATA(),
      "notebooks/main.ipynb": notebook([
        ["markdown", "# " + name + "\nNotes go in Markdown cells."],
        ["code", 'text = open("data/train.csv").read().splitlines()\ntext[:5]'],
      ]),
    }),
  },
  {
    id: "rust-ml",
    name: "Rust",
    description: "A Cargo package with k-nearest neighbours on sample data, standard library only.",
    files: (name) => ({
      ".gitignore": `${GITIGNORE}target/\n`,
      "aide.yaml": manifest(name, " []"),
      "README.md": mlReadme(name, "rust-ml", "Open `src/main.rs` and press **Run** (`cargo run --release`). Needs Rust from https://rustup.rs."),
      "Cargo.toml": `[package]\nname = "${name.toLowerCase().replace(/[^a-z0-9_-]/g, "-").replace(/^[^a-z]+/, "") || "app"}"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n`,
      ...DATA(),
      "src/main.rs": code("rust-knn"),
    }),
  },
];

export const TEMPLATES: ProjectTemplate[] = [
  {
    id: "empty",
    name: "Empty",
    description: "Only the manifest and folders. Build everything yourself.",
    files: (name) => ({
      ".gitignore": GITIGNORE,
      "aide.yaml": manifest(name, " []"),
      "README.md": readme(name, "empty", "Add an agent under `agents:` in `aide.yaml` to see it on the canvas."),
    }),
  },
  {
    id: "starter",
    name: "Starter agent",
    description: "Three Python blocks, a smoke eval, guardrails and a deploy target. No dependencies.",
    files: (name) => ({
      ...common(name, "starter", "A router, a tool and a responder in plain Python.", ["internal_search"]),
      ...evals("main-agent"),
      "aide.yaml": manifest(name, oneAgent("main-agent", "Main Agent")),
      "agents/agent.py": `@aide.node(id="intake", kind="router", label="Intake", x=60, y=100)
def intake(state: dict) -> dict:
    return {**state, "routed": True}


@aide.node(id="lookup", kind="tool", label="Internal Lookup", tool="internal_search", x=330, y=100)
def lookup(state: dict) -> dict:
    return {**state, "record_found": True}


@aide.node(id="respond", kind="model", label="Respond", model="local", x=600, y=100)
def respond(state: dict) -> dict:
    return {**state, "status": "ok"}


# --- AIDE Graph Edges ---
agent.connect("intake", "lookup")
agent.connect("lookup", "respond")
`,
    }),
  },
  {
    id: "harness",
    name: "Agent harness",
    description: "A tool-using agent loop with tools, prompts, skills and a step limit.",
    files: (name) => ({
      ...common(name, "harness", "A small agent loop: plan, call tools, answer. It calls the local model (Ollama by default).", ["workspace_tools"]),
      ...evals("harness"),
      "aide.yaml": manifest(name, oneAgent("harness", "Harness Agent")),
      "agents/agent.py": `from llm import complete
from tools import TOOLS, run_tool
import pathlib

SYSTEM = (pathlib.Path(__file__).parent.parent / "prompts" / "system.md").read_text()
MAX_STEPS = 4


@aide.node(id="plan", kind="memory", label="Load Context", x=60, y=100)
def plan(state: dict) -> dict:
    messages = [{"role": "system", "content": SYSTEM + "\\nTools: " + ", ".join(TOOLS)},
                {"role": "user", "content": state.get("question", "")}]
    return {**state, "messages": messages}


@aide.node(id="loop", kind="tool", label="Tool Loop", tool="workspace_tools", x=330, y=100)
def loop(state: dict) -> dict:
    messages = state["messages"]
    answer = ""
    for _ in range(MAX_STEPS):
        answer = complete(messages)
        if not answer.startswith("TOOL "):
            break
        parts = answer.split(maxsplit=2)
        result = run_tool(parts[1], parts[2] if len(parts) > 2 else "")
        messages += [{"role": "assistant", "content": answer}, {"role": "user", "content": "RESULT " + result}]
    return {**state, "messages": messages, "answer": answer}


@aide.node(id="respond", kind="model", label="Respond", model="local", x=600, y=100)
def respond(state: dict) -> dict:
    return {"question": state.get("question"), "answer": state.get("answer"), "status": "ok"}


# --- AIDE Graph Edges ---
agent.connect("plan", "loop")
agent.connect("loop", "respond")
`,
      "agents/llm.py": LLM_HELPER,
      "agents/tools.py": `"""Tools the loop may call. Keep them small and read-only unless approved."""
import datetime
import pathlib

SKILLS = pathlib.Path(__file__).parent.parent / "skills"


def today(_: str) -> str:
    return datetime.date.today().isoformat()


def read_skill(name: str) -> str:
    path = SKILLS / (pathlib.Path(name).name + ".md")
    return path.read_text() if path.exists() else "unknown skill"


TOOLS = {"today": today, "read_skill": read_skill}


def run_tool(name: str, argument: str) -> str:
    return TOOLS[name](argument) if name in TOOLS else "unknown tool"
`,
      "prompts/system.md": "You are a careful assistant. To use a tool reply exactly `TOOL <name> <argument>`. Otherwise answer directly.\n",
      "skills/escalation.md": "# Escalation\n\nEscalate to a person when the request involves money, legal risk or personal data.\n",
    }),
  },
  {
    id: "langchain",
    name: "LangChain agent",
    description: "Blocks that call a chat model through LangChain (Ollama by default).",
    files: (name) => ({
      ...common(name, "langchain", "Install the dependencies first:\n\n```bash\npython3 -m venv .venv && . .venv/bin/activate\npip install -r requirements.txt\nexport AIDE_PYTHON=$PWD/.venv/bin/python\n```"),
      ...evals("chain"),
      "aide.yaml": manifest(name, oneAgent("chain", "LangChain Agent")),
      "requirements.txt": "langchain-core>=0.3\nlangchain-ollama>=0.2\n",
      "agents/agent.py": `import os


@aide.node(id="prepare", kind="router", label="Prepare Prompt", x=60, y=100)
def prepare(state: dict) -> dict:
    return {**state, "question": state.get("question", "Say hello in one sentence.")}


@aide.node(id="generate", kind="model", label="LangChain Chat", model="local", x=330, y=100)
def generate(state: dict) -> dict:
    # Imported here so the graph can be loaded before the dependencies are installed.
    from langchain_core.output_parsers import StrOutputParser
    from langchain_core.prompts import ChatPromptTemplate
    from langchain_ollama import ChatOllama

    prompt = ChatPromptTemplate.from_messages([("system", "Answer briefly."), ("user", "{question}")])
    model = ChatOllama(model=os.environ.get("AIDE_LLM_MODEL", "llama3.1:8b-instruct-q4_K_M"), temperature=0.1)
    return {**state, "answer": (prompt | model | StrOutputParser()).invoke({"question": state["question"]})}


@aide.node(id="respond", kind="tool", label="Format Answer", x=600, y=100)
def respond(state: dict) -> dict:
    return {**state, "status": "ok"}


# --- AIDE Graph Edges ---
agent.connect("prepare", "generate")
agent.connect("generate", "respond")
`,
    }),
  },
  {
    id: "rag",
    name: "RAG over documents",
    description: "Retrieve from local Markdown files and answer with the local model. No dependencies.",
    files: (name) => ({
      ...common(name, "rag", "Put your documents in `knowledge/`. Retrieval is keyword based, meant to be replaced by embeddings."),
      ...evals("rag"),
      "aide.yaml": manifest(name, oneAgent("rag", "RAG Agent")),
      "agents/llm.py": LLM_HELPER,
      "agents/agent.py": `import pathlib
import re

from llm import complete

KNOWLEDGE = pathlib.Path(__file__).parent.parent / "knowledge"


def terms(text: str) -> set:
    # crude stemming so "refund" matches "refunds"
    return {word.rstrip("s") for word in re.findall(r"\\w{4,}", text.lower())}


@aide.node(id="retrieve", kind="memory", label="Retrieve", x=60, y=100)
def retrieve(state: dict) -> dict:
    words = terms(state.get("question", ""))
    scored = sorted(((len(words & terms(p.read_text())), p) for p in KNOWLEDGE.glob("*.md")), reverse=True)
    return {**state, "sources": [p.name for score, p in scored[:3] if score]}


@aide.node(id="answer", kind="model", label="Answer", model="local", x=330, y=100)
def answer(state: dict) -> dict:
    if not state["sources"]:
        return {**state, "answer": "I found nothing about that in the documents.", "status": "ok"}
    context = "\\n\\n".join((KNOWLEDGE / name).read_text() for name in state["sources"])
    reply = complete([{"role": "system", "content": "Answer only from this context:\\n" + context},
                      {"role": "user", "content": state.get("question", "")}])
    return {**state, "answer": reply, "status": "ok"}


# --- AIDE Graph Edges ---
agent.connect("retrieve", "answer")
`,
      "knowledge/refunds.md": "# Refunds\n\nRefunds are accepted within 30 days of purchase with a receipt.\n",
      "knowledge/support.md": "# Support hours\n\nSupport is available Monday to Friday, 9am to 5pm.\n",
    }),
  },
];

TEMPLATES.push(...ML_TEMPLATES);

/** Creates a project from a template. Never overwrites an existing file. */
export function createProject(
  targetDir: string,
  options: { name?: string; template?: string } = {}
): { root: string; files: string[] } {
  const root = path.resolve(targetDir);
  const id = options.template ?? "starter";
  const template = TEMPLATES.find((t) => t.id === id);
  if (!template) throw new Error(`Unknown template "${id}". Available: ${TEMPLATES.map((t) => t.id).join(", ")}`);
  if (fs.existsSync(path.join(root, "aide.yaml"))) throw new Error(`${root} already has an aide.yaml`);

  const name = (options.name ?? path.basename(root)).replace(/[^\w.-]+/g, "-");
  // Data science and Rust projects only get the folders their own files need.
  const agentFolders = ["ml", "deep-learning", "notebook", "rust-ml"].includes(id)
    ? []
    : ["agents", "flows", "discovery", "contracts", "evals/datasets", "policies", "hooks", "deploy"];
  fs.mkdirSync(root, { recursive: true });
  for (const dir of agentFolders) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  }
  const written: string[] = [];
  for (const [rel, content] of Object.entries(template.files(name))) {
    const file = path.join(root, rel);
    if (fs.existsSync(file)) continue;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, { encoding: "utf8", flag: "wx" });
    written.push(rel);
  }
  return { root, files: written };
}
