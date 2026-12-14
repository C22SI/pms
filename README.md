# PMS Demo System

PMS is a logistics pricing application for modeling services and products, maintaining rate cards, importing spreadsheets, and calculating order costs, revenue and consolidation allocations.

The frontend uses React, Vite and TypeScript. The backend uses FastAPI and SQLite.

## Run locally

Use Docker Compose, or install Python 3.12 and Node.js 24 for local development. A fresh database starts with the administrative account you configure and a small set of built-in field definitions. Create service units, zones, currencies, products and rate cards before calculating orders.

### Docker Compose

```bash
cp .env.example .env
```

Set a unique `PMS_ADMIN_PASSWORD` of at least 12 characters in `.env`. Set `PMS_ADMIN_USERNAME` to choose a username. Its default is `admin`.

```bash
docker compose up --build
```

Open [PMS](http://127.0.0.1:5173) and sign in with the configured account. SQLite data is stored under `backend/data/`. The bootstrap settings apply only when the database has no administrator. Change an existing password in the application.

### Local development

In Bash, enter the initial password and start the services.

```bash
read -r -s -p 'Initial admin password: ' PMS_ADMIN_PASSWORD
printf '\n'
export PMS_ADMIN_PASSWORD
./scripts/start-dev.sh
unset PMS_ADMIN_PASSWORD
```

The frontend is at [127.0.0.1:5173](http://127.0.0.1:5173) and the backend API is at [127.0.0.1:8000](http://127.0.0.1:8000). Set `PYTHON_BIN` if `python3` resolves to a different version. Logs are under `.devlogs/`. Use `./scripts/stop-dev.sh` to stop the services.

## Local Codex assistant

The assistant is disabled by default. To use it on a trusted local machine, install and configure the Codex CLI, keep its local configuration under `codex-home/`, and set `PMS_ENABLE_CODEX=1` in the backend environment. The assistant endpoints require an administrator session. The default execution mode is `workspace-write` and `PMS_CODEX_EXEC_MODE=read-only` also works.

## Project layout

- `backend/app/` contains API routes, schema, migrations and the pricing engine.
- `frontend/` contains the React interface and spreadsheet import and export.
- `scripts/` contains the local development launchers.
- [System flow](SYSTEM_FLOW.md) covers the main business flows.
- [Consolidation allocation](CONSOLIDATION_ALLOCATION_LOGIC.md) covers billing and allocation formulas.
