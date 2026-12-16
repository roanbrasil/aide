"""Thread-safe repository layer for the FastAPI Task Tracker API."""

from datetime import datetime, timezone
from threading import Lock
from typing import Optional

from app.schemas import TaskCreate, TaskOut, TaskPriority, TaskStats, TaskStatus, TaskUpdate


class TaskRepository:
    def __init__(self) -> None:
        self._lock = Lock()
        self._tasks: dict[int, TaskOut] = {}
        self._next_id = 1

    def reset(self) -> None:
        with self._lock:
            self._tasks.clear()
            self._next_id = 1

    def create(self, payload: TaskCreate) -> TaskOut:
        with self._lock:
            now = datetime.now(timezone.utc)
            task = TaskOut(
                id=self._next_id,
                title=payload.title.strip(),
                description=payload.description.strip(),
                status=TaskStatus.todo,
                priority=payload.priority,
                assignee=payload.assignee,
                created_at=now,
                updated_at=now,
            )
            self._tasks[task.id] = task
            self._next_id += 1
            return task

    def list(
        self,
        status: Optional[TaskStatus] = None,
        priority: Optional[TaskPriority] = None,
        assignee: Optional[str] = None,
    ) -> list[TaskOut]:
        with self._lock:
            items = list(self._tasks.values())
        if status is not None:
            items = [t for t in items if t.status == status]
        if priority is not None:
            items = [t for t in items if t.priority == priority]
        if assignee is not None:
            needle = assignee.lower()
            items = [t for t in items if (t.assignee or "").lower() == needle]
        return items

    def get(self, task_id: int) -> Optional[TaskOut]:
        with self._lock:
            return self._tasks.get(task_id)

    def update(self, task_id: int, payload: TaskUpdate) -> Optional[TaskOut]:
        with self._lock:
            existing = self._tasks.get(task_id)
            if existing is None:
                return None
            updates = payload.model_dump(exclude_unset=True)
            updated = existing.model_copy(
                update={**updates, "updated_at": datetime.now(timezone.utc)}
            )
            self._tasks[task_id] = updated
            return updated

    def delete(self, task_id: int) -> bool:
        with self._lock:
            return self._tasks.pop(task_id, None) is not None

    def stats(self) -> TaskStats:
        with self._lock:
            items = list(self._tasks.values())
        by_status = {s.value: 0 for s in TaskStatus}
        by_priority = {p.value: 0 for p in TaskPriority}
        for t in items:
            by_status[t.status.value] += 1
            by_priority[t.priority.value] += 1
        return TaskStats(total=len(items), by_status=by_status, by_priority=by_priority)


repo = TaskRepository()
