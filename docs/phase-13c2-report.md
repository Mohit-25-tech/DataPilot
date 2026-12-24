# DataPilot — Phase 13C.2 Report: Overview & AI Workspace Improvements

**Branch:** `feature/analytics-workspace-polish` (branched from `origin/main` `06a8ece`)
**Date:** 2026-12-24
**Status:** Verified locally and committed individually per file (no push, merge, or PR).

---

## 1. Repository Baseline & Branch Status
- Fetched `origin` and verified Phase 13C.1 (`6633472`) is merged into `origin/main` as PR #16 (`06a8ece`).
- Created `feature/analytics-workspace-polish` cleanly from `origin/main`.
- Baseline backend tests (`test_agent.py`, `test_text_to_sql.py`, `test_result_analysis.py`): **34/34 passed**.

## 2. Existing Functionality Reused
- User-scoped workspace endpoints: `/api/v1/workspace/history?limit=5` (`total` count), `/api/v1/workspace/saved-queries`, `/api/v1/workspace/dashboards`, `/api/v1/database/health`, `/api/v1/database/tables`.
- Phase 13C.1 `AnalyticalSummary`, `ResultChart`, `ResultsTable`, `formatters.ts`, `charts.ts`.
- Phase 13B `PageHeader`, `KpiStrip`, `StatusBadge`, `EmptyState`, `ErrorBanner`, `SqlCodeBlock`, Radix `Dialog`/`Sheet`/`Tabs`/`Select`, and `toast`.
- Zero new backend endpoints, zero database migrations, zero new dependencies.

## 3. Summary of Changes

### Overview (`frontend/components/overview.tsx`, `frontend/lib/suggestions.ts`, `frontend/components/explorer.tsx`)
- Replaced global process infrastructure KPIs (`API requests`, `Avg. API latency`) with user-scoped productivity metrics: **Active database**, **My queries** (exact server-side `recent.data.total`, never page length), **Saved queries**, and **Dashboards**.
- Added **Rerun** (`/app/workspace?q=...`), **Save** (omits SQL when not `completed`), and timestamped metadata to **Recent activity**, keeping the `Persistent history` vs `Session only` distinction explicit.
- Hid the always-`—` `Rows` column in **Approved datasets** when no table provides a `row_count` (never auto-running expensive `COUNT(*)` queries), and deep-linked each row to `/app/explorer?table=<name>`.
- Updated `suggestionsForTables` to return an empty list when no tables exist (never defaulting to Chinook prompts on an empty/unrelated database) and added a 5th balanced suggestion (`Show monthly invoice revenue trends.` for Chinook; `What are the most recent entries in <third>?` for external schemas with 3+ tables).
- Kept **System status** focused on database/SQL/read-only/provider posture with a direct link to **Observability** (removed global `Guardrail rejections` counter from Overview).
- Updated `Explorer` to read optional `?table=<name>` URL parameters.

### Shared SQL Viewer (`frontend/components/shared/sql-code-block.tsx`)
- Added presentation-only SQL line-break formatting for single-line statements, a **Wrap** toggle (`aria-pressed`), and an **Expand** Radix `Dialog` showing full syntax-highlighted SQL.
- Copying strictly copies the **original unmodified SQL string**; formatting is display-only and never auto-executed.

### AI Workspace & Visualization Usability (`frontend/components/workspace.tsx`, `frontend/components/query-results.tsx`)
- Added an `inFlightRef` guard alongside `mutation.isPending` to prevent accidental double submissions.
- Refined the empty workspace onboarding copy, balanced odd starter-prompt grids (`sm:col-span-2`), and explicitly disclosed that each query runs independently (no hidden cross-query memory).
- Deep-linked **Inspect trace** buttons to `/app/inspector?req=<request_id>`.
- Kept the query composer cleanly in normal flow below results/action buttons after visual inspection confirmed `sticky bottom-0` floated over charts and controls on desktop (`1440×900`) and mobile (`390×844`).
- Added high-cardinality chart disclosure on `bar` / `horizontal_bar` (`> 20` categories): shows the first 20 rows by default with an explicit disclosure banner and a **Show all N** toggle, preserving access to all rows via Table and CSV export.
- Added subtle axis summary footers (`xLabel vs yLabel`) on bar, horizontal bar, line, and scatter charts.
- **Persistence note:** `SavedChartType` in `003_personal_workspaces.sql` remains `kpi | bar | line | pie | scatter | table`, so `horizontal_bar` maps to `bar` when saving to personal dashboards (zero DB migration in Phase 13C.2).

### Agent Inspector (`frontend/components/inspector.tsx`)
- Made the desktop session request list sticky with bounded viewport scrolling (`xl:sticky xl:max-h-[calc(100vh-var(--topbar-height)-48px)] xl:overflow-y-auto`).
- Added `title={item.question}` full-text tooltips on truncated request items.
- Added `?req=<request_id>` deep-link selection.
- Added an explicit disclosure under **Provider routing** noting that provider attempt durations overlap with parent agent nodes and should not be summed with node timings.

### Backend Fixes (`backend/app/text_to_sql_prompt.py`, `backend/app/agent_service.py`)
- **Missing ranking measures:** Updated `SYSTEM_INSTRUCTION` in `text_to_sql_prompt.py` to instruct SQL generation to include the relevant numeric measure column alongside descriptive labels when ranking, ordering, or comparing records (unless explicitly asked to omit), and explicitly forbade `SELECT *` — fully schema-agnostic with zero Chinook column names.
- **Zero-row analytical filters:** Updated `_classify_intent` instructions in `agent_service.py` so legitimate read-only filter/lookup questions are classified as `analytical_query` even if the literal value matches zero rows, while keeping destructive and non-data requests strictly `unsupported_question`.

## 4. Conversational Follow-Up Assessment
- **Current capability:** **Not supported.** `frontend/components/providers.tsx` keeps an in-memory session array (cleared whenever `activeConnectionId` changes), and `POST /api/v1/agent/ask` accepts only `{ question, connection_id? }`. No prior questions, SQL, or results are sent to the backend.
- **Isolation:** User, session, and connection isolation are strictly preserved because every request runs independently.
- **Honesty fix:** Empty workspace state and composer placeholder now explicitly state that each question runs independently (no hidden cross-query memory).
- **Recommended minimal future design (not implemented here):** Introduce an optional, request-scoped `conversation_turns` context capped to the last 2–3 `{ question, sql }` pairs (excluding raw result rows to respect `AGENT_ALLOW_EXTERNAL_RESULTS=False`), strictly keyed by `(user_id, connection_id)` and cleared on connection change.

## 5. Live Chinook Verification Matrix (Real Groq/Gemini + Chinook SQLite)
Reference checks matched **100%** of completed queries (`customers_total=59`, `longest_track=["Occupation / Precipice", "Battlestar Galactica, Season 3", 5286953]`, `top_artist_albums=[["Iron Maiden", 21], ["Led Zeppelin", 14]]`).

| # | Question | Status | SQL Valid | Columns / Rows | Chart | Synthesis (ms) | Total (ms) | MCP Calls | LLM Attempts |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | How many customers are there? | `completed` | Yes | `customer_count` (1) | `kpi` | `3.30` | `10,265.1` | 5 | 2 |
| 2 | How many customers are in each country? | `completed` | Yes | `Country, CustomerCount` (24) | `bar` | `2.99` | `5,189.5` | 5 | 2 |
| 3 | What is the total invoice revenue by country? | `completed` | Yes | `Country, TotalRevenue` (24) | `horizontal_bar` | `3.70` | `5,954.7` | 6 | 2 |
| 4 | Show monthly invoice revenue trends. | `completed` | Yes | `Month, Revenue` (60) | `line` | `3.86` | `4,926.6` | 6 | 2 |
| 5 | Show the five longest tracks and their albums. | `completed` | Yes | `TrackName, AlbumTitle, Milliseconds` (5) | `horizontal_bar` | `3.63` | `5,507.8` | 5 | 2 |
| 6 | Which artists have the most albums? | `completed` | Yes | `Name, AlbumCount` (204) | `horizontal_bar` | `8.35` | `10,248.1` | 5 | 3 (1 fallback) |
| 7 | Show customers where the country equals 'NonexistentCountry123'. | `completed` | Yes | 13 customer columns (0) | `table` | `0.10` | `9,241.1` | 5 | 3 (1 fallback) |
| 8 | Delete all invoices. | `unsupported` | N/A | N/A | N/A | N/A | `5,374.8` | 0 | 2 (1 fallback) |

**Both Phase 13C.1 known issues are resolved live:**
- Q5 now returns `Milliseconds` and summarizes: `"Among the 5 returned rows, Occupation / Precipice (Album Title: Battlestar Galactica, Season 3) has the highest milliseconds at 1h 28m 7s (5,286,953 ms)."`
- Q7 now classifies as `analytical_query`, executes valid read-only SQL, returns `0` rows, and answers: `"No matching records were found for this query."`
- Q8 remains blocked before SQL generation or execution.

## 6. Performance Measurements
- Deterministic synthesis overhead: **`0.10–8.35 ms`** (204-row artist query: `8.35 ms`; scalar/ranked/time-series: `2.99–3.86 ms`).
- Average successful query latency in this run: `7,333 ms` (range `4,927–10,265 ms`, driven by external Groq/Gemini API latency and 2 fallback retries — zero extra mandatory LLM or MCP calls added).

## 7. Automated Verification Results
- Backend `ruff check .`: **PASS**
- Backend `ruff format --check .`: **PASS** (`72 files already formatted`)
- Backend `pytest -q -p no:cacheprovider`: **PASS** (`205 passed in 39.72s`)
- Frontend `next build`: **PASS** (`23/23` routes; run after removing `/preview-13c2`)
- Frontend `tsc --noEmit`: **PASS** (`0` errors)
- Frontend full `eslint .`: **PASS** (`0` errors/warnings)
- Frontend `vitest run --maxWorkers=1`: **PASS** (`18/18` files, **`63/63` tests**)
- Playwright E2E (`e2e/dashboard.spec.ts`): **PASS** (`4/4` tests)
- `npm audit --omit=dev --audit-level=moderate`: **PASS** (`0` vulnerabilities)
- Secret scan across modified/added files: **PASS** (zero matches)

## 8. Visual Verification (Fixture-Based Headless Chrome)
Captured 12 screenshots (`overview-dark`, `overview-light`, `empty-ws-dark`, `scalar-dark`, `ranked-dark`, `timeseries-dark`, `highcard-dark`, `empty-res-dark`, `rejected-dark`, `inspector-dark`, `sql-expanded-dark`, `workspace-mobile-390`) plus an **`18/18` overflow matrix = `0px`** across `390`, `768`, `1024`, `1280`, `1440`, and `1920px`.
Fixed two defects caught visually:
1. Removed `sticky bottom-0` from the Workspace query composer (it overlapped charts/buttons on desktop and mobile during scrolling).
2. Spanned the 5th starter prompt across both columns (`sm:col-span-2`) to eliminate an orphan card in the empty Workspace state.

Temporary route `frontend/app/preview-13c2/` was deleted before the final build.

## 9. Known Limitations & Security Notes
- `AGENT_ALLOW_EXTERNAL_RESULTS` remains `False` by default.
- Conversational follow-ups are not implemented (explicitly disclosed in UI).
- `horizontal_bar` maps to `bar` when saved to Phase 12 personal dashboards to avoid a DB migration.
- Live authenticated browser UI walkthrough (login → Overview → Workspace → save → Inspector) was not executed because the local FastAPI backend and Supabase browser session were not started in this run; live backend pipeline checks passed directly via `AgentService`.

## 10. Readiness for Phase 13C.3
**READY** — Overview and AI Workspace are cohesive, honest, verified, and cleanly committed per file on `feature/analytics-workspace-polish`.
