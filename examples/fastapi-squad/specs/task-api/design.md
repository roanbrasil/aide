# Task Tracker REST API — Technical Architecture

Authored by: **Software Architect (`software-architect`)**

## Layered FastAPI Architecture
1. **`app/schemas.py`**: Pydantic v2 schemas (`TaskCreate`, `TaskUpdate`, `TaskOut`, `TaskStats`, `TaskStatus`, `TaskPriority`) enforcing strict validation at the API boundary.
2. **`app/store.py`**: Thread-safe `TaskRepository` with `threading.Lock`, isolated from HTTP transport so persistence can be swapped to PostgreSQL/SQLite without changing routers.
3. **`app/main.py`**: FastAPI application with typed `response_model` declarations, explicit HTTP status codes (`201`, `204`, `404`, `422`), and auto-generated OpenAPI docs at `/docs`.
4. **`tests/test_api.py`**: Automated QA test suite using `fastapi.testclient.TestClient` covering AC-1 through AC-5.
