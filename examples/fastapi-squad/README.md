# FastAPI Engineering Squad (`examples/fastapi-squad`)

A complete multi-agent software engineering squad sample built on **AIDE** that coordinates **4 specialized agents** to specify, architect, implement, and QA-test a real **Python FastAPI REST API**.

## Squad Members
| Role | Assistant File | Responsibility |
| :--- | :--- | :--- |
| **Functional Analyst** | `agents/assistants/functional-analyst.yaml` | Writes user stories & acceptance criteria (`specs/task-api/requirements.md`) |
| **Software Architect** | `agents/assistants/software-architect.yaml` | Designs layered FastAPI architecture (`specs/task-api/design.md`) |
| **Python FastAPI Dev** | `agents/assistants/python-dev.yaml` | Implements `app/schemas.py`, `app/store.py`, and `app/main.py` |
| **QA Engineer** | `agents/assistants/qa-engineer.yaml` | Runs real `fastapi.testclient.TestClient` tests (`tests/test_api.py`) |

## Try It
```bash
# Validate specs, guardrails, and run the real end-to-end squad eval (executes tests/test_api.py!)
aide validate --project examples/fastapi-squad
aide policy check --project examples/fastapi-squad
aide eval --project examples/fastapi-squad

# Inspect the Squad & Kanban Board
aide squad list --project examples/fastapi-squad
aide board list --project examples/fastapi-squad

# Run the real FastAPI API locally
cd examples/fastapi-squad
uvicorn app.main:app --reload --port 8080
# Open Swagger UI at http://127.0.0.1:8080/docs

# Run the QA suite directly
python3 -m unittest tests/test_api.py -v
```
