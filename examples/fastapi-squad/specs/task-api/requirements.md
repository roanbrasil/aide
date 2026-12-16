# Task Tracker REST API — Functional Requirements

Authored by: **Functional Analyst (`functional-analyst`)**

## User Stories
- **US-1**: As a team member, I want to create, read, update, and delete tasks via a REST API so I can track work programmatically.
- **US-2**: As a squad lead, I want to filter tasks by `status`, `priority`, and `assignee` and view aggregate `/stats`.

## Acceptance Criteria
- **AC-1**: `GET /health` returns HTTP `200` with `{"status": "ok"}`.
- **AC-2**: `POST /tasks` validates input (`title` 3–140 chars) and returns HTTP `201`; `GET /tasks/{id}` returns the created task.
- **AC-3**: `GET /tasks` supports optional filters `status`, `priority`, and `assignee`; `PATCH /tasks/{id}` updates partial fields; `GET /stats` returns totals by status and priority.
- **AC-4**: Invalid payloads return HTTP `422` and unknown IDs return HTTP `404`.
- **AC-5**: `DELETE /tasks/{id}` deletes the task and returns HTTP `204`.
