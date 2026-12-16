"""FastAPI Engineering Squad Orchestrator — Synced with AIDE Visual Canvas.

Pipeline: Functional Analyst -> Software Architect -> Python FastAPI Dev -> QA Engineer.
"""

import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]


@aide.node(id="functional_analyst", kind="planner", label="Functional Analyst", x=40, y=100)
def functional_analyst(state: dict) -> dict:
    """Turn a feature request into user stories and acceptance criteria (AC-1..AC-5)."""
    feature = str(state.get("feature", "Task Tracker REST API")).strip()
    acceptance_criteria = [
        "AC-1: GET /health returns HTTP 200 with status=ok",
        "AC-2: POST /tasks creates a task (HTTP 201) and GET /tasks/{id} retrieves it",
        "AC-3: GET /tasks supports filtering by status, priority, and assignee; GET /stats aggregates counts",
        "AC-4: Invalid payloads return HTTP 422 and missing task IDs return HTTP 404",
        "AC-5: DELETE /tasks/{id} deletes the task and returns HTTP 204",
    ]
    req_path = PROJECT_ROOT / "specs" / "task-api" / "requirements.md"
    return {
        **state,
        "feature": feature,
        "acceptance_criteria": acceptance_criteria,
        "requirements_spec": str(req_path.relative_to(PROJECT_ROOT)),
        "analyst_ready": req_path.exists(),
    }


@aide.node(id="architect", kind="model", label="Software Architect", model="local-analyst", x=290, y=100)
def architect(state: dict) -> dict:
    """Define the layered FastAPI architecture (schemas, repository, routers)."""
    design_path = PROJECT_ROOT / "specs" / "task-api" / "design.md"
    modules = ["app/schemas.py", "app/store.py", "app/main.py"]
    endpoints = [
        "GET /health",
        "POST /tasks",
        "GET /tasks",
        "GET /tasks/{task_id}",
        "PATCH /tasks/{task_id}",
        "DELETE /tasks/{task_id}",
        "GET /stats",
    ]
    return {
        **state,
        "architecture": {
            "framework": "FastAPI + Pydantic v2",
            "modules": modules,
            "endpoints": endpoints,
        },
        "design_spec": str(design_path.relative_to(PROJECT_ROOT)),
        "architect_ready": design_path.exists(),
    }


@aide.node(id="python_dev", kind="tool", label="Python FastAPI Dev", tool="fastapi_codegen", x=550, y=100)
def python_dev(state: dict) -> dict:
    """Verify and report the FastAPI implementation modules under app/."""
    expected = ["app/schemas.py", "app/store.py", "app/main.py"]
    existing = [rel for rel in expected if (PROJECT_ROOT / rel).exists()]
    return {
        **state,
        "implemented_files": existing,
        "dev_ready": len(existing) == len(expected),
    }


@aide.node(id="qa_engineer", kind="judge", label="QA Engineer", x=810, y=100)
def qa_engineer(state: dict) -> dict:
    """Run real FastAPI TestClient tests (tests/test_api.py) to sign off on the release."""
    if not state.get("dev_ready"):
        return {**state, "status": "blocked_missing_code", "qa_passed": False, "tests_run": 0}

    test_file = PROJECT_ROOT / "tests" / "test_api.py"
    if not test_file.exists():
        return {**state, "status": "blocked_missing_tests", "qa_passed": False, "tests_run": 0}

    proc = subprocess.run(
        [sys.executable, "-m", "unittest", str(test_file)],
        cwd=str(PROJECT_ROOT),
        capture_output=True,
        text=True,
        timeout=20,
    )
    passed = proc.returncode == 0
    return {
        **state,
        "status": "qa_approved" if passed else "qa_failed",
        "qa_passed": passed,
        "qa_output": (proc.stderr or proc.stdout).strip().splitlines()[-1] if (proc.stderr or proc.stdout).strip() else "",
    }


# --- AIDE Graph Edges ---
agent.connect("functional_analyst", "architect")
agent.connect("architect", "python_dev")
agent.connect("python_dev", "qa_engineer")
