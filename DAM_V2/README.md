# DAM V2 — Phase 1 (Python FastAPI Backend + React/Tailwind UI)

Standalone implementation of **DAM Phase 1**:
- **Backend (`backend/`)**: Python + FastAPI + SQLAlchemy + Alembic
- **Frontend (`frontend/`)**: React + TypeScript + Vite + Tailwind CSS + Lucide + TanStack Query (built from [ui_references/](docs/prd/ui_references/))

## Quick Start

### 1. Start the Python Backend (`http://localhost:8051`)

```powershell
cd DAM_V2
copy .env.example .env
.venv\Scripts\uvicorn backend.main:app --reload --port 8051
```

- Swagger API docs: `http://localhost:8051/docs`

### 2. Start the React + Tailwind UI (`http://localhost:5173`)

```powershell
cd DAM_V2\frontend
npm install
npm run dev
```

Vite proxies `/api` and `/s` requests to `http://127.0.0.1:8051`.

## Run Backend Tests

```powershell
cd DAM_V2
.venv\Scripts\pytest -v
```
