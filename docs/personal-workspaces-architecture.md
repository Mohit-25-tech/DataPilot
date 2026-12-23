# Phase 12: Personal Workspaces & Persistence

Phase 12 adds private, persistent workspaces for authenticated DataPilot users backed by Supabase PostgreSQL (`APP_DATABASE_URL`), while preserving Phase 10 authentication, Phase 11 dynamic database connections, Chinook SQLite demo access, and all SQL guardrails.

## Database Migration

Apply [`003_personal_workspaces.sql`](../backend/migrations/003_personal_workspaces.sql) using the existing migration runner (never modifies `001` or `002`):

```powershell
cd backend
.\.venv\Scripts\python.exe scripts\migrate_app_db.py --apply
```

Tables added (all with owner-only RLS policies for `authenticated` and `REVOKE ALL FROM anon`):

- `public.datapilot_preferences` (extended): `preferred_connection_id`, `default_chart_type`
- `public.datapilot_query_history`: question, redacted SQL, connection ID/name, status, duration, row count, safe error category, timestamp
- `public.datapilot_saved_queries`: title, description, question, SQL, connection ID
- `public.datapilot_visualizations`: reference to owned `saved_query_id`, title, validated `chart_type`, strictly allowlisted `config` JSONB (`x_label`, `y_label`, `show_legend`, `show_grid`)
- `public.datapilot_dashboards`: title, description
- `public.datapilot_dashboard_items`: owned join linking dashboard & visualization with `position`, `width`, and `UNIQUE (dashboard_id, visualization_id)`

## API Endpoints (`/api/v1/workspace`)

All endpoints require a verified Supabase bearer token (`Depends(require_user)`) and enforce ownership strictly from the authenticated user ID:

- **Query History:**
  - `GET /api/v1/workspace/history?limit=20&offset=0&q=&connection_id=&status=&date_from=&date_to=`
  - `DELETE /api/v1/workspace/history/{item_id}`
  - `DELETE /api/v1/workspace/history`
- **Saved Queries:**
  - `GET /api/v1/workspace/saved-queries`
  - `GET /api/v1/workspace/saved-queries/{query_id}`
  - `POST /api/v1/workspace/saved-queries`
  - `PATCH /api/v1/workspace/saved-queries/{query_id}`
  - `DELETE /api/v1/workspace/saved-queries/{query_id}`
  - `POST /api/v1/workspace/saved-queries/{query_id}/execute` — always re-validates through `resolve_analytics_context` + `QueryExecutionService.execute()`
- **Visualizations:**
  - `GET /api/v1/workspace/visualizations`
  - `POST /api/v1/workspace/visualizations`
  - `PATCH /api/v1/workspace/visualizations/{viz_id}`
  - `DELETE /api/v1/workspace/visualizations/{viz_id}`
- **Dashboards:**
  - `GET /api/v1/workspace/dashboards`
  - `GET /api/v1/workspace/dashboards/{dashboard_id}`
  - `POST /api/v1/workspace/dashboards`
  - `PATCH /api/v1/workspace/dashboards/{dashboard_id}`
  - `DELETE /api/v1/workspace/dashboards/{dashboard_id}`
  - `POST /api/v1/workspace/dashboards/{dashboard_id}/items`
  - `PATCH /api/v1/workspace/dashboards/{dashboard_id}/items/reorder`
  - `DELETE /api/v1/workspace/dashboards/{dashboard_id}/items/{item_id}`
  - `POST /api/v1/workspace/dashboards/{dashboard_id}/refresh` — bounded concurrency (`Semaphore(2)`, max 20 items)
- **Preferences (`PATCH /api/v1/account/preferences`):**
  - Supports `theme`, `preferred_connection_id` (auto-resets to `demo` if deleted/unauthorized), and `default_chart_type`.

`POST /api/v1/agent/ask` persists query history metadata and returns an explicit `X-History-Saved: true|false` header so clients always know whether persistence succeeded.

## Privacy & Security

- Never stores database passwords, credential-bearing DSNs, API keys, auth tokens, raw result datasets, or stack traces.
- `ChartConfig` uses `extra="forbid"` and allows only display flags — no HTML, JS, or raw data.
- Re-executing saved SQL or refreshing dashboards always re-validates against current SQLGlot AST guardrails and current connection ownership.
- Users can delete individual history entries, clear all history, or delete saved queries/visualizations/dashboards directly from the UI (cascading deletions clean up child rows).
- Cross-user IDs and nested references (`saved_query_id`, `visualization_id`, `connection_id`, `dashboard_id`) always return `404`.
