"""Automated QA test suite verifying all acceptance criteria against the live FastAPI app."""

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from fastapi.testclient import TestClient  # noqa: E402
from app.main import app  # noqa: E402
from app.store import repo  # noqa: E402


class TestFastApiTaskTracker(unittest.TestCase):
    def setUp(self) -> None:
        repo.reset()
        self.client = TestClient(app)

    def test_ac1_health_endpoint(self) -> None:
        res = self.client.get("/health")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json()["status"], "ok")

    def test_ac2_create_and_fetch_task(self) -> None:
        created = self.client.post(
            "/tasks",
            json={"title": "Build FastAPI CRUD", "description": "Implement REST endpoints", "priority": "high", "assignee": "python-dev"},
        )
        self.assertEqual(created.status_code, 201)
        data = created.json()
        self.assertEqual(data["status"], "todo")
        self.assertEqual(data["priority"], "high")

        fetched = self.client.get(f"/tasks/{data['id']}")
        self.assertEqual(fetched.status_code, 200)
        self.assertEqual(fetched.json()["title"], "Build FastAPI CRUD")

    def test_ac3_filter_update_and_stats(self) -> None:
        t1 = self.client.post("/tasks", json={"title": "Write specs", "priority": "medium", "assignee": "functional-analyst"}).json()
        self.client.post("/tasks", json={"title": "Run QA suite", "priority": "high", "assignee": "qa-engineer"})

        patch = self.client.patch(f"/tasks/{t1['id']}", json={"status": "done"})
        self.assertEqual(patch.status_code, 200)
        self.assertEqual(patch.json()["status"], "done")

        high_only = self.client.get("/tasks", params={"priority": "high"}).json()
        self.assertEqual(len(high_only), 1)
        self.assertEqual(high_only[0]["assignee"], "qa-engineer")

        stats = self.client.get("/stats").json()
        self.assertEqual(stats["total"], 2)
        self.assertEqual(stats["by_status"]["done"], 1)
        self.assertEqual(stats["by_priority"]["high"], 1)

    def test_ac4_validation_422_and_not_found_404(self) -> None:
        bad = self.client.post("/tasks", json={"title": "ab"})
        self.assertEqual(bad.status_code, 422)

        missing = self.client.get("/tasks/9999")
        self.assertEqual(missing.status_code, 404)

    def test_ac5_delete_task(self) -> None:
        t1 = self.client.post("/tasks", json={"title": "Temporary task"}).json()
        deleted = self.client.delete(f"/tasks/{t1['id']}")
        self.assertEqual(deleted.status_code, 204)
        self.assertEqual(self.client.get(f"/tasks/{t1['id']}").status_code, 404)


if __name__ == "__main__":
    unittest.main()
