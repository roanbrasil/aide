# Step-by-Step Guide: Building a FastAPI System with an AIDE Agent Squad

This hands-on tutorial walks you through **`examples/fastapi-squad/`** — a complete multi-agent software engineering squad in **AIDE** where four specialized agents (**Functional Analyst**, **Software Architect**, **Python FastAPI Developer**, and **QA Engineer**) collaborate via a Git-versioned Kanban Board to specify, design, build, and test a real **Python FastAPI REST API**.

---

## Architecture Overview

```mermaid
flowchart LR
  FA["1. Functional Analyst\n(requirements.md)"] --> AR["2. Software Architect\n(design.md)"]
  AR --> DEV["3. Python FastAPI Dev\n(app/schemas.py, store.py, main.py)"]
  DEV --> QA["4. QA Engineer\n(tests/test_api.py)"]
  QA --> GATE["Human Review Gate\n(.aide/board.yaml)"]
```

Every artifact lives as plain text inside Git — zero hidden UI state:

```text
examples/fastapi-squad/
├── aide.yaml                                    # Manifest, local Ollama models, agents, tools
├── .aide/board.yaml                             # Git-first Kanban Board with DAG task dependencies
├── agents/
│   ├── squad_orchestrator.py                    # 4-node Agent Graph synced with Visual Canvas
│   ├── squads/fastapi-engineering-squad.yaml    # Squad roles, columns & handoff pipeline
│   └── assistants/
│       ├── functional-analyst.yaml              # Role 1: User stories & acceptance criteria
│       ├── software-architect.yaml              # Role 2: Layered FastAPI architecture
│       ├── python-dev.yaml                      # Role 3: Python 3.11+ FastAPI implementation
│       └── qa-engineer.yaml                     # Role 4: Automated TestClient QA suite
├── specs/task-api/
│   ├── requirements.md                          # AC-1..AC-5 authored by Functional Analyst
│   └── design.md                                # Technical design authored by Architect
├── app/
│   ├── schemas.py                               # Pydantic v2 models
│   ├── store.py                                 # Thread-safe TaskRepository
│   └── main.py                                  # FastAPI REST API (/health, /tasks, /stats)
├── tests/test_api.py                            # Live fastapi.testclient.TestClient QA suite
├── policies/squad-guardrails.yaml               # PII, tool allowlist & eval coverage rules
└── evals/squad-eval.yaml                        # End-to-end eval suite running real QA tests
```

---

## Prerequisites

1. **Node.js 20+** and AIDE built locally (`npm install && npm run build`).
2. **Python 3.10+** with FastAPI, Uvicorn, and HTTPX:
   ```bash
   pip install fastapi uvicorn httpx
   ```
3. *(Optional, recommended for live AI chat & code edits)* **Ollama** running locally on `http://127.0.0.1:11434` with `qwen2.5-coder:7b` and `llama3.1:8b-instruct-q4_K_M`:
   ```bash
   aide local-models status
   ```

---

## Step 1 — Validate the Project & Safety Guardrails

First, verify that all YAML files (`aide.yaml`, policies, evals) match AIDE's JSON Schemas and pass safety guardrails:

```bash
aide validate --project examples/fastapi-squad
aide policy check --project examples/fastapi-squad
```

Expected output:
- `Validated 3 file(s): OK`
- `Policy Check: PASSED (3 rules, 0 errors, 0 warnings)`

---

## Step 2 — Inspect the Agent Squad & Kanban Board

See the 4 specialized agents, their handoff order, and the dependency-ordered Kanban cards:

```bash
aide squad list --project examples/fastapi-squad
aide board list --project examples/fastapi-squad
```

You will see the handoff chain:
- `backlog` → **`@functional-analyst`** → hands off to `@software-architect`
- `ready` → **`@software-architect`** → hands off to `@python-dev`
- `in_progress` → **`@python-dev`** → hands off to `@qa-engineer`
- `review` → **`@qa-engineer`** → hands off to **`human`** (`reviewGate: true`)

---

## Step 3 — Run the End-to-End Squad Pipeline & Evals

Run the real 4-node Agent Graph (`functional_analyst → architect → python_dev → qa_engineer`). The `qa_engineer` node executes `tests/test_api.py` against the live FastAPI application using `TestClient`:

```bash
aide eval run --project examples/fastapi-squad
```

You can also inspect every node's input, output, and state diff using the Step-Through Debugger:

```bash
aide debug run --break qa_engineer --project examples/fastapi-squad
```

---

## Step 4 — Launch the Real FastAPI API & Test All Endpoints

Start the FastAPI server locally:

```bash
cd examples/fastapi-squad
uvicorn app.main:app --reload --port 8080
```

Open Swagger UI in your browser at **`http://127.0.0.1:8080/docs`**, or test every endpoint via `curl`:

```bash
# 1. Health check (AC-1)
curl http://127.0.0.1:8080/health

# 2. Create a task (AC-2)
curl -X POST http://127.0.0.1:8080/tasks \
  -H "Content-Type: application/json" \
  -d '{"title":"Add JWT auth middleware","description":"Protect write endpoints","priority":"high","assignee":"python-dev"}'

# 3. List & filter tasks (AC-3)
curl "http://127.0.0.1:8080/tasks?priority=high"

# 4. Update task status (AC-3)
curl -X PATCH http://127.0.0.1:8080/tasks/1 \
  -H "Content-Type: application/json" \
  -d '{"status":"done"}'

# 5. View aggregate stats (AC-3)
curl http://127.0.0.1:8080/stats

# 6. Delete task (AC-5)
curl -X DELETE http://127.0.0.1:8080/tasks/1
```

Run the automated QA suite directly at any time:

```bash
python3 -m unittest tests/test_api.py -v
```

---

## Step 5 — Open in AIDE Studio or Desktop IDE

Launch AIDE Studio pointing directly at the squad project:

```bash
aide studio --project examples/fastapi-squad --port 4315
```

Inside Studio / Desktop:
1. **Build** workspace: view the 4-node visual Agent Graph (`Functional Analyst → Software Architect → Python FastAPI Dev → QA Engineer`), click any node to jump to its handler in `agents/squad_orchestrator.py`, or open `app/main.py` in Monaco with local Tab FIM completion.
2. **Board** workspace: drag cards across columns, inspect DAG dependencies (`TASK-001` → `TASK-004`), or connect the board to GitHub Issues / GitLab / Jira (`aide board connect`).
3. **Evals** & **Guard** workspaces: re-run the real QA eval suite, OWASP LLM Red-Teaming (`aide redteam run`), and security scans.

---

## Step 6 — Extend the System with a New Feature

Try adding a new feature end-to-end using your squad:

1. **Add a new Kanban card** for a feature (e.g., `GET /tasks/search?q=...` or SQLite persistence):
   ```bash
   aide board add "Add full-text search endpoint GET /tasks/search" --priority high --project examples/fastapi-squad
   ```
2. **Ask the Squad in Studio Chat** using `@`-mentions:
   - `@functional-analyst Write AC-6 in specs/task-api/requirements.md for GET /tasks/search?q=`
   - `@software-architect Update specs/task-api/design.md with search query parameters`
   - `@python-dev Implement GET /tasks/search in app/store.py and app/main.py`
   - `@qa-engineer Add test_ac6_search_tasks to tests/test_api.py and run evals`
3. **Verify everything before committing**:
   ```bash
   aide verify --project examples/fastapi-squad
   ```
