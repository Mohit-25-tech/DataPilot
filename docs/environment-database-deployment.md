# DataPilot: environment, database, and deployment setup

This guide covers the current Phase 9 application. Run commands from the repository root unless a command changes directories. Keep real keys and tokens in local environment files or a deployment secret manager; never commit them.

## 1. Create local environment files

```powershell
Copy-Item backend/.env.example backend/.env
Copy-Item frontend/.env.example frontend/.env.local
```

Both files are ignored by Git. Edit `backend/.env` for the API and `frontend/.env.local` for the Next.js server. Do not put secrets in a `NEXT_PUBLIC_` variable: those values are included in browser code.

### Backend: `backend/.env`

| Setting | What to set |
| --- | --- |
| `DATABASE_URL` | Leave `sqlite:///./data/chinook.sqlite` for the included demo. Relative paths resolve from `backend/`. |
| `SQL_ALLOWED_TABLES` | Comma-separated tables the API and agent may see. The example approves seven Chinook tables. Empty means no table is approved. Review before using another database. |
| `SQL_ALLOWED_COLUMNS`, `SQL_DENIED_TABLES`, `SQL_DENIED_COLUMNS` | Optional table and column policy refinements. |
| `GEMINI_API_KEY` and `LLM_MODEL` | Set both for live Gemini analytical questions. Choose a model available to your account. Schema exploration, health, and database discovery work without an LLM key. |
| `OPENAI_API_KEY` / `OPENAI_MODEL`, `GROQ_API_KEY` / `GROQ_MODEL` | Optional additional providers. Set each key and its model together. |
| `LLM_INTENT_ROUTE`, `LLM_SQL_ROUTE`, `LLM_REPAIR_ROUTE`, `LLM_ANSWER_ROUTE` | Optional ordered provider chains, for example `gemini,openai,groq`. Leave blank for the legacy provider setting. `LLM_MAX_ATTEMPTS` bounds fallback attempts. |
| `LLM_PRICING_USD_PER_MILLION` | Optional cost estimates in the format documented in `.env.example`; unknown prices remain unavailable. |
| `AGENT_ALLOW_EXTERNAL_RESULTS` | Keep `false` unless your data-transfer policy explicitly permits sending query rows to an external answer model. |
| `METRICS_BEARER_TOKEN` | Optional token for `/metrics`. If blank, only local loopback clients can read it. Use a strong token for Docker Prometheus scraping and set the same token in the frontend. |
| `LANGFUSE_ENABLED`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_BASE_URL`, `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | Optional monitoring export. Leave disabled or blank if you do not use these services. |

The remaining timeout, row, result-size, and agent-budget settings in `.env.example` have local defaults. Review them before serving real data. Never enter a provider key in the browser dashboard.

### Frontend: `frontend/.env.local`

| Setting | What to set |
| --- | --- |
| `BACKEND_URL` | URL reachable **from the Next.js server**. For local development use `http://127.0.0.1:8000`. In deployment use the backend's private service URL. This is server-only. |
| `BACKEND_METRICS_TOKEN` | Set to the same value as backend `METRICS_BEARER_TOKEN` when protected metrics are enabled. This is server-only. |
| `EVALUATION_REPORT_PATH` | Optional absolute path, accessible to the Next.js server, to a Phase 8 `report.json`. Leave blank to show the honest unavailable state. |
| `NEXT_PUBLIC_GRAFANA_URL`, `NEXT_PUBLIC_LANGFUSE_URL` | Optional browser links. These are public URLs, never credentials. |

Restart the relevant server after changing its environment file. Next.js reads `.env.local` from `frontend/`; the backend reads `.env` from `backend/`.

## 2. Set up the database

The current database is a local, read-only **Chinook SQLite demo**. No database server or account is needed. The setup script downloads a pinned upstream release, verifies its checksum and integrity, and writes `backend/data/chinook.sqlite`. That database file is ignored by Git.

```powershell
cd backend
py -3.13 -m venv .venv # Use your installed Python 3.12+ launcher version
.\.venv\Scripts\python.exe -m pip install -e '.[dev]'
.\.venv\Scripts\python.exe scripts\setup_database.py
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

The setup script can be run again: it verifies an existing file and does not replace it when valid. It needs network access for the first download. From another PowerShell window, verify:

```powershell
Invoke-RestMethod http://127.0.0.1:8000/health
Invoke-RestMethod http://127.0.0.1:8000/api/v1/database/health
Invoke-RestMethod http://127.0.0.1:8000/api/v1/database/tables
```

If database health is unavailable, confirm that `backend/data/chinook.sqlite` exists and `DATABASE_URL` points to it. The application does not create an empty replacement. If tables are missing from discovery, check `SQL_ALLOWED_TABLES` and column policy. The schema and results are filtered by backend policy.

PostgreSQL is **not a drop-in deployment switch** in this phase. The database layer is dialect aware, but production PostgreSQL needs a driver, least-privilege credentials, pooling, schema policy, and regression testing. See [database architecture](database-architecture.md).

## 3. Start the website locally

Keep the backend running. In a second PowerShell window:

```powershell
cd frontend
npm ci
npm run dev
```

Open <http://127.0.0.1:3001>. The dashboard uses the Next.js server as a same-origin proxy to the backend. The overview and explorer work without a provider key; natural-language analytics need a configured provider and model. A schema question such as “What tables are available?” can run without a model. The Evaluation page needs `EVALUATION_REPORT_PATH` for actual benchmark aggregates.

For a local production-mode check, run `npm run build` and then `npm run start` from `frontend/`.

## 4. Deployment status and requirements

**Production deployment is not implemented yet.** The repository includes a local monitoring Compose setup, but no application deployment stack, production database migration, or hosted environment configuration. Do not expose the current dashboard or backend to the public internet as-is: this phase has no user authentication, per-user authorization, or tenant isolation.

Before a public deployment, add and test:

1. User authentication and server-side authorization for the Next.js routes, FastAPI endpoints, metrics, reports, and approved datasets.
2. A production database plan: least-privilege read-only account, backup/restore, migrations, connection pooling, and policy tests. The local SQLite demo is for development.
3. HTTPS, private service networking, secret management, restricted CORS/hosts, and protected access to Grafana, Langfuse, and Prometheus.
4. Resource limits, persistent or appropriately configured telemetry, logging retention, CI checks, and deployment smoke tests.
5. A review of which approved columns may contain sensitive customer data and whether any provider may receive prompts, schema, or result rows.

For local monitoring only, see [observability setup](observability-architecture.md). For the dashboard's API flow and limits, see [frontend architecture](frontend-architecture.md).
