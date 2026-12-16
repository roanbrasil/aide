"""FastAPI Task Tracker REST API — designed and implemented by the AIDE Engineering Squad."""

from typing import Optional
from fastapi import FastAPI, HTTPException, Query, Response, status

from app.schemas import TaskCreate, TaskOut, TaskPriority, TaskStats, TaskStatus, TaskUpdate
from app.store import repo

app = FastAPI(
    title="Task Tracker API (AIDE Engineering Squad)",
    version="0.1.0",
    description="REST API built by Functional Analyst, Software Architect, Python Dev, and QA Engineer agents.",
)


@app.get("/health", tags=["system"])
def health() -> dict[str, str]:
    return {"status": "ok", "service": "fastapi-squad-task-tracker"}


@app.post("/tasks", response_model=TaskOut, status_code=status.HTTP_201_CREATED, tags=["tasks"])
def create_task(payload: TaskCreate) -> TaskOut:
    return repo.create(payload)


@app.get("/tasks", response_model=list[TaskOut], tags=["tasks"])
def list_tasks(
    task_status: Optional[TaskStatus] = Query(default=None, alias="status"),
    priority: Optional[TaskPriority] = Query(default=None),
    assignee: Optional[str] = Query(default=None),
) -> list[TaskOut]:
    return repo.list(status=task_status, priority=priority, assignee=assignee)


@app.get("/tasks/{task_id}", response_model=TaskOut, tags=["tasks"])
def get_task(task_id: int) -> TaskOut:
    task = repo.get(task_id)
    if task is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Task {task_id} not found")
    return task


@app.patch("/tasks/{task_id}", response_model=TaskOut, tags=["tasks"])
def update_task(task_id: int, payload: TaskUpdate) -> TaskOut:
    updated = repo.update(task_id, payload)
    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Task {task_id} not found")
    return updated


@app.delete("/tasks/{task_id}", status_code=status.HTTP_204_NO_CONTENT, tags=["tasks"])
def delete_task(task_id: int) -> Response:
    if not repo.delete(task_id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Task {task_id} not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@app.get("/stats", response_model=TaskStats, tags=["analytics"])
def get_stats() -> TaskStats:
    return repo.stats()
