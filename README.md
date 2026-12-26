# DataPilot

DataPilot is a guardrailed agentic analytics platform allowing authenticated users to ask natural-language questions against SQLite and external PostgreSQL databases, generate and validate read-only SQL, inspect agent traces, and build persistent dashboards.

**Production URL (Phase 14 — Live):** <https://datapilot-ai.duckdns.org>
**Deployed image tag:** `d05b257cad1143656143288402287517b811f90e` (AWS `ap-south-1`, EC2 `t3.small`, Amazon Linux 2023, ECR, Docker Compose, Caddy TLS 1.3, GitHub Actions OIDC, Supabase, Groq/Gemini, Langfuse).

## Requirements

- Git
- Python 3.12 or newer
- Node.js 22 LTS and npm

The commands below use PowerShell on Windows. Replace `py -3.13` with your installed Python 3.12+ launcher version if needed.

## Backend

```powershell
cd backend
py -3.13 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e '.[dev]'
.\.venv\Scripts\python.exe scripts/setup_database.py
Copy-Item .env.example .env
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

The API is available at <http://127.0.0.1:8000>. `GET /health` returns `{"status":"ok"}`; database discovery is under `/api/v1/database`. The copied `.env` is optional for the default setup and is ignored by Git. The official Chinook database is downloaded once into the ignored `backend/data` directory. See the [database architecture and API guide](docs/database-architecture.md).

To use `POST /api/v1/query/generate`, set `GEMINI_API_KEY` and `LLM_MODEL` in `backend/.env`. Choose a Gemini model currently available to your account. The endpoint drafts SQL from the live schema and never executes it. The app and database endpoints work without these settings. See the [Text to SQL architecture and verification guide](docs/text-to-sql-architecture.md) for the request format, errors, tests, and manual live check.

Phase 3 adds `POST /api/v1/query/validate` for SQL policy checks and `POST /api/v1/query/ask` for generation followed by guarded, read-only execution. Copying `backend/.env.example` supplies a selected Chinook table allowlist; without `SQL_ALLOWED_TABLES`, execution policy denies all tables. `/validate` works without Gemini credentials. `/ask` needs the same Gemini settings as `/generate`. Review the [SQL security architecture and verification guide](docs/security-architecture.md) before approving other tables or columns. This is a development policy foundation, not production authentication or tenant isolation.

Phase 4 adds a standalone local MCP server using the official Python SDK. It exposes seven typed tools for policy-filtered discovery, SQL drafting, validation, guarded execution, and the complete analytics pipeline. The same table and column policy now filters FastAPI discovery and LLM schema context. Start and test it from `backend` without a Gemini key:

```powershell
$env:SQL_ALLOWED_TABLES = 'Artist,Album,Track,Genre,Invoice,InvoiceLine,Customer'
.\.venv\Scripts\python.exe scripts\mcp_client_demo.py
```

To run the server for an MCP host, use `.\.venv\Scripts\python.exe -m app.mcp_server` from `backend`. It communicates over stdio and has no public endpoint. See the [MCP architecture and Inspector guide](docs/mcp-architecture.md) for tool contracts, security boundaries, Inspector setup, and optional live Gemini checks.

Phase 5 adds a bounded LangGraph agent at `POST /api/v1/agent/ask`. It discovers approved schema and calls the existing MCP tools through a real local stdio session, validates generated SQL, makes at most two policy-eligible repair attempts by default, and executes only through the Phase 3 read-only pipeline. Ambiguous and unrelated questions stop before SQL generation. The request body is `{"question":"How many customers are in the database?"}`. Set `GEMINI_API_KEY` and `LLM_MODEL` for analytical questions; schema exploration works without either. Agent budgets and the default policy against sending query rows to an external model are configured in `backend/.env.example`. Read the [agent architecture and verification guide](docs/agent-orchestration.md) for routing, security boundaries, tests, and PowerShell commands.

Phase 6 adds task-specific routing and bounded fallback across the official Gemini, OpenAI, and Groq SDKs. Existing Gemini-only configuration still works. Set provider keys and model identifiers in the ignored `backend/.env`, then optionally set `LLM_INTENT_ROUTE`, `LLM_SQL_ROUTE`, `LLM_REPAIR_ROUTE`, and `LLM_ANSWER_ROUTE` to ordered provider lists such as `gemini,openai,groq`. `LLM_MAX_ATTEMPTS` bounds attempts per task. SQL and agent responses expose provider attempts, token usage, fallback counts, and estimated cost when pricing is configured. See the [LLM routing architecture guide](docs/llm-routing-architecture.md) for configuration, failure behavior, pricing format, tests, and limits.

Phase 7 adds correlated traces and JSON logs, bounded Prometheus metrics at protected `/metrics`, and optional Langfuse and OTLP export. Four importable Grafana dashboards and a local Prometheus/Grafana Compose stack live under `monitoring/`. No monitoring credentials are required to run the API. Read the [observability architecture and local setup guide](docs/observability-architecture.md) for privacy controls, token setup, dashboard verification, and limits.

Phase 8 adds a versioned 105-case Chinook benchmark and a deterministic offline runner that exercises the LangGraph agent, SQL validation, repair, and read-only execution. Run `.\.venv\Scripts\python.exe -m evaluation.runner --output ../evaluation-reports/latest` from `backend` after setting up Chinook. Live Gemini, OpenAI, and Groq benchmarking requires explicit `--live --authorize-paid-api` and configured budgets. Reports are written as JSON, CSV, and Markdown. See the [evaluation architecture guide](docs/evaluation-architecture.md) for scoring, provider comparisons, security tests, and commands.

In a second PowerShell window, run the checks from `backend`:

```powershell
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m ruff check .
.\.venv\Scripts\python.exe -m ruff format --check .
```

## Frontend

Phase 10 adds a public landing page, Supabase email/password authentication, and a separate application PostgreSQL database. The existing analytics dashboard is protected at `/app`; Chinook SQLite remains the analytics source. Start the backend first; the frontend uses a same-origin server proxy. The app listens on port 3001 so it can run beside the Phase 7 Grafana example on port 3000. See [Phase 10 setup and migration commands](docs/auth-application-architecture.md).

Phase 11 adds user-owned, read-only PostgreSQL analytics connections alongside Chinook Demo, with AES-256-GCM credential encryption, SSRF protections, bounded pools, PostgreSQL SQLGlot guardrails, isolated schema caching, and a `/app/connections` UI plus active database selector. See [Phase 11 dynamic database connections](docs/dynamic-connections-architecture.md).

Phase 12 adds private persistent workspaces: query history, saved queries (re-validated on every execute), saved visualizations, personal dashboards with bounded refresh, and persisted user preferences (`preferred_connection_id`, `default_chart_type`, `theme`). See [Phase 12 personal workspaces](docs/personal-workspaces-architecture.md).

Phase 13 documents the end-to-end testing, SQL/application security audit, observability checks, dependency audit, and local performance baseline. See [Phase 13 verification report](docs/phase-13-verification.md).

## Production Deployment (Phase 14 — Complete)

DataPilot is live at **<https://datapilot-ai.duckdns.org>** on AWS Mumbai (`ap-south-1`):

- **Stack:** Single EC2 `t3.small` (Amazon Linux 2023, `x86_64`), private ECR (`datapilot-backend`, `datapilot-frontend`, immutable SHA tags), Docker Compose, Caddy (automatic Let's Encrypt TLS 1.3), GitHub Actions OIDC + SSM deploy (no SSH port `22`), Supabase Auth/PostgreSQL, Groq/Gemini routing, and Langfuse tracing.
- **Security:** Only ports `80`/`443` exposed via Caddy; `/metrics`, `/docs`, `/redoc`, and `/openapi.json` return `404` externally; non-root read-only containers; cross-origin CSRF protection.
- **Evaluation Lab:** Serves the **mocked/offline** 105-case benchmark report (`measurement: "mocked"`, `mode: "offline"`) — distinct from live LLM production measurements.
- **Runbooks & Closure:** See [Phase 14 production closure report](docs/phase-14-production-closure.md) (including Phase 15 known issues) and [AWS deployment guide](docs/aws-deployment-guide.md) for deploy, restart, rollback, and monitoring commands.

**Known pending items (Phase 15):**
- *Functional bugs:* logout redirect to `0.0.0.0:3001`, direct logout redirect to landing page (`/`), missing forgot-password flow, follow-up chart persistence, top-5 ascending reorder returning bottom 5, stale KPI visible during clarification, unnecessary clarification for explicit return-rate queries, and analytical question text in Caddy URL logs.
- *UX improvements:* chronological ordering of new questions/indicators below previous results, enumeration-safe signup messaging for existing accounts, selecting/creating a dashboard directly from Save Chart, and per-chart dashboard refresh controls.
- *Deferred/observability:* guardrail rejection counter semantics audit, Langfuse request-level trace grouping, live evaluation, model pricing, and optional Grafana.

```powershell
cd frontend
npm ci
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm run dev
```

Open <http://127.0.0.1:3001>. Sign in to access `/app`. The dashboard displays unavailable states when the backend or optional monitoring data is not configured. To check the frontend, run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:e2e`, and `npm run build` from `frontend`.

Only `NEXT_PUBLIC_` variables are exposed to browser code. Keep `BACKEND_METRICS_TOKEN` and other server settings in ignored `.env.local`. See the [frontend architecture and startup guide](docs/frontend-architecture.md) for API integration, data handling, screenshots, and verification steps.

## Project layout

- `backend/`: FastAPI application, settings, and tests
- `frontend/`: Next.js App Router, TypeScript, and Tailwind application
- `docs/`: architecture guides, phase reports, AWS deployment runbook, and roadmap
- `infrastructure/`: AWS production Compose, Caddyfile, IAM policies, CloudWatch config, and env templates
- `.github/workflows/`: CI (with Docker smoke tests), ECR OIDC publish, and manual SSM EC2 deploy workflows

See [the project overview](docs/project-overview.md) for the current scope.

## UI foundation

The frontend uses Tailwind CSS v4 and is configured for shadcn/ui components and the free React Bits registry. Read the [DataPilot design system](docs/design-system.md) before building screens. The [design integration guide](docs/design-integrations.md) records the current 21st.dev, MotionSites, React Bits, and shadcn setup and the authentication steps that remain.
