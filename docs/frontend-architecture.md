# Phase 9 frontend architecture

DataPilot's frontend is a Next.js 16 App Router application with TypeScript, Tailwind CSS 4, locally adapted shadcn/ui foundations, Motion, Recharts, TanStack Query, and Lucide React. The existing Vite placeholder was replaced. Dark and light themes share semantic CSS tokens. Navigation collapses on desktop and becomes a keyboard-accessible drawer on mobile. Motion is limited to a short page entrance and respects reduced-motion preferences.

## Start locally on Windows

From the repository root, start the backend in one PowerShell window:

```powershell
cd backend
.\.venv\Scripts\python.exe scripts\setup_database.py
if (!(Test-Path .env)) { Copy-Item .env.example .env }
# Review SQL_ALLOWED_TABLES in the ignored backend/.env before exposing any tables.
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

In a second PowerShell window:

```powershell
cd frontend
npm ci
if (!(Test-Path .env.local)) { Copy-Item .env.example .env.local }
npm run dev
```

Open <http://127.0.0.1:3001>. Port 3001 avoids the local Grafana port 3000. `BACKEND_URL` is used only by Next.js server routes and defaults to `http://127.0.0.1:8000`. `BACKEND_METRICS_TOKEN` is optional when `/metrics` is locally accessible and must match the backend token when one is configured. `EVALUATION_REPORT_PATH` may point to a real Phase 8 `report.json`; no benchmark score is shown when it is unset. `NEXT_PUBLIC_GRAFANA_URL` and `NEXT_PUBLIC_LANGFUSE_URL` are optional navigation links, never credentials. The app does not accept or display provider API keys.

## Data flow and pages

The centralized [`lib/api.ts`](../frontend/lib/api.ts) client calls allowlisted same-origin `/api/backend/*` routes. The Next.js proxy forwards only backend health, authorized database schema/table discovery, and `POST /api/v1/agent/ask`. It enforces body and response limits and a timeout; the browser has cancellation and a 100-second agent timeout. Structured 4xx agent responses remain visible, so SQL rejection and clarification states can be inspected. The proxy does not accept arbitrary backend paths or expose provider credentials.

- **Overview:** live API/database status, policy-visible tables, process metrics when available, session-only recent questions, and suggested prompts.
- **AI Workspace:** submits a single real agent request; displays its final answer, validated SQL, policy outcome, model attempts, fallback, usage, and returned rows. The waiting state reflects the pending HTTP request; it does not simulate streaming or intermediate agent progress.
- **Database Explorer:** searches the authorized schema, shows column types, primary/foreign keys, and a selectable relationship map. The backend applies policy filtering before the UI receives schema.
- **Agent Inspector:** renders the sanitized node/tool timeline and provider attempts from the current session's agent responses. It never shows internal prompts or hidden reasoning.
- **Observability:** parses an allowlist of Prometheus counters server-side and shows process-lifetime totals. It does not expose raw metric labels. Links to Grafana and Langfuse are optional.
- **Evaluation:** reads only aggregate fields from a configured Phase 8 report. It visibly distinguishes mocked from live runs. Provider comparisons and history remain unavailable without appropriate live reports.
- **Settings:** connectivity, theme, supported provider names, and data-handling information. Server-side policies are not editable.

History lives in a React context and is cleared on reload. No query or result data is persisted by the frontend. React renders all SQL and database values as text; no HTML insertion or Markdown execution is used. CSV export includes only returned authorized rows, quotes cells, and prefixes formula-like strings to reduce spreadsheet injection risk. Large results are paginated in the table; truncated results are clearly marked and exports include only returned rows. Charts are chosen from actual column/value shapes: KPI for scalar, line for dates, bar/pie for categorical values, scatter for numeric pairs, and table otherwise. Nulls stay visible in tables and are excluded from chart points.

The metrics and evaluation summaries are intended for a local or otherwise protected frontend deployment. This phase does not add authentication; do not publish these read-only dashboard routes to an untrusted network. Missing monitoring credentials, absent reports, and offline backend services produce explicit unavailable states.

## Verification

```powershell
cd frontend
npm run lint
npm run typecheck
npm test
npm run test:e2e
npm run build
```

Playwright downloads a compatible Chromium build with `npx playwright install chromium` if necessary. Browser checks capture [overview](screenshots/overview-desktop.png), [workspace](screenshots/workspace-desktop.png), [a completed schema answer](screenshots/workspace-answer.png), [schema explorer](screenshots/explorer-desktop.png), [agent inspector](screenshots/inspector-desktop.png), [observability](screenshots/observability-desktop.png), [evaluation's unavailable state](screenshots/evaluation-desktop.png), and [mobile navigation](screenshots/mobile-navigation.png). The screenshots are local verification artifacts and show only policy-visible or aggregate data.

Run backend regressions separately from `backend`:

```powershell
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m ruff check .
.\.venv\Scripts\python.exe -m ruff format --check .
.\.venv\Scripts\python.exe -m pip check
```

## Limits

No authentication, persistence, streaming, or production deployment is added. The existing backend does not expose historical query analytics or benchmark series, so those panels show session data or unavailable states. Prometheus values are process-local counters, not cross-deployment trends. The Phase 8 report is static until a new report is generated and configured.
