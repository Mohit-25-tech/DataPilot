# DataPilot — Phase 13C.3 Report: External PostgreSQL Integration & Personal Workspace Testing

**Branch:** `test/external-database-integration` (branched from updated `main` `701bfca`, PR #17 merged)
**Date:** 2026-12-24
**Status:** Reviewed & verified locally on `test/external-database-integration`.

---

## 1. Repository & Database Setup

- Updated local `main` to `origin/main` (`701bfca`, confirming Phase 13C.2 PR #17 merged) and created `test/external-database-integration`.
- Created reproducible, completely separate synthetic e-commerce PostgreSQL test scripts under `backend/scripts/ecommerce_test_db/`:
  - `schema.sql`: 7 analytics tables (`categories`, `products`, `customers`, `orders`, `order_items`, `payments`, `returns`), foreign keys, CHECK constraints, 9 analytical indexes, and 1 deliberately restricted table (`internal_audit_notes`).
  - `seed.sql`: deterministic 14+ month dataset (`2025-11` through `2026-12`, spanning 15 calendar months via `DATE_TRUNC` including UTC boundary) with **6 categories, 24 products, 60 customers, 260 orders, 486 order items, 260 payments, 30 returns, and 1 restricted note**.
  - `README.md`: exact Docker setup, TLS note, restricted read-only role `GRANT SELECT`, and cleanup instructions.
- Provisioned disposable `postgres:16-alpine` container (`datapilot-ecom-pg` on `127.0.0.1:55432`) with **TLS enabled (`ssl = on`)** and restricted role `datapilot_ro` (`NO` write privileges, `NO` `CREATE`, `NO` access to `internal_audit_notes`). Removed container cleanly after verification.

---

## 2. Bugs Discovered & Fixed (Real Live PostgreSQL Findings)

Live integration testing against PostgreSQL uncovered **5 genuine defects** that SQLite/mocked tests never caught:

1. **Compound boolean `WHERE ... AND / OR ...` rejected as `FORBIDDEN_FUNCTION`** (`backend/app/sql_validator.py`):
   - In the installed version of `sqlglot`, `exp.And` and `exp.Or` inherit from `exp.Func` (`exp.Connector`), causing legitimate compound filters (e.g., `WHERE p.status = 'succeeded' AND o.status = 'completed'`) to fail validation.
   - **Fix:** Allow only true AST boolean connector nodes (`isinstance(node, (exp.And, exp.Or))`) inside the `exp.Func` check — `"AND"` and `"OR"` are **not** added to `allowed_funcs`, so `exp.Anonymous("AND"/"OR")` and `exp.Xor` cannot bypass function allowlisting.
2. **`DATE_TRUNC('month', ...)` rejected as `FORBIDDEN_FUNCTION` then `UNSUPPORTED_SYNTAX`** (`backend/app/sql_policy.py`, `backend/app/sql_validator.py`):
   - `sqlglot` parses PostgreSQL `DATE_TRUNC` as `TimestampTrunc` (`sql_name() == 'TIMESTAMP_TRUNC'`) with its date unit as `Var(this=MONTH)`.
   - **Fix:** Added `"TIMESTAMP_TRUNC"` to `POSTGRES_DEFAULT_FUNCTIONS` and added a tightly scoped `_is_safe_date_unit()` helper permitting `exp.Var` **only** in the exact unit slot (`unit` arg of `TimestampTrunc`/`DateTrunc`, or `this` arg of `Extract`) for an explicit allowlist (`YEAR`, `QUARTER`, `MONTH`, `WEEK`, `DAY`, `HOUR`, `MINUTE`, `SECOND`). `Var` nodes in any other slot (e.g., `zone`, `expression`) or standalone are rejected.
3. **PostgreSQL `NUMERIC` columns serialized as JSON strings** (`backend/app/query_execution.py`):
   - `Decimal` returned from `psycopg` was converted via `str(value)` (e.g., `"46435.00"`), causing `result_analysis.py` and Recharts to treat revenue/spending/average columns as text labels instead of numeric measures.
   - **Fix:** Serialize finite `Decimal` values within `[-2^53 + 1, 2^53 - 1]` (`_MAX_SAFE_FLOAT_INT = 9_007_199_254_740_991`, matching JS `Number.MAX_SAFE_INTEGER`) as `float` for charting and analytical synthesis. Values outside that range, non-finite values (`NaN`, `sNaN`, `Infinity`, `-Infinity`), or values raising `(OverflowError, ValueError)` are preserved as exact strings.
4. **Single-row multi-KPI summaries misclassified as `"grouped"`** (`backend/app/result_analysis.py`):
   - Queries like `SELECT SUM(total_usd), COUNT(*) FROM orders` produced `"Across 1 total revenue entries, 46435.00 leads with 260..."`.
   - **Fix:** Added a clean single-row multi-KPI branch (`pattern="scalar"`, `kpis` up to 4 metrics, concise factual summary).
5. **Double-pluralization & doubled aggregate wording** (`backend/app/result_analysis.py`):
   - Fixed `_pluralize("orders", 40)` producing `"40 orderses"` → `"40 orders"`.
   - Fixed `"The average average order value..."` → `"The average order value..."` (same guard for `"total total"`).

---

## 3. Connection Security, TLS, Role & Guardrail Verification

| Check | Result | Evidence |
| --- | --- | --- |
| SSRF blocks (`connection_allow_private_networks=False`) | **PASS** | `127.0.0.1`, `169.254.169.254`, `metadata.google.internal`, `10.0.0.5` all returned `BLOCKED:FORBIDDEN_HOST` |
| TLS enforcement (`sslmode=disable`) | **PASS** | Returned `BLOCKED:INVALID_TLS_MODE` |
| AES-256-GCM credential encryption & AAD | **PASS** | Round-trip OK, plaintext absent from ciphertext bytes, cross-user AAD transplant raised `DecryptionError` |
| Real TLS PG connection (`sslmode=require`) | **PASS** | `pool_manager.test_connection()` succeeded in `62.73 ms` |
| Least-privilege role `datapilot_ro` | **PASS** | `default_transaction_read_only = on`, `statement_timeout = 5s`, `SELECT internal_audit_notes` denied, `INSERT`/`DELETE`/`CREATE` denied |
| DB-layer `statement_timeout` termination | **PASS** | `SET LOCAL statement_timeout = 200; SELECT pg_sleep(5)` terminated (`ENFORCED:OperationalError`) |
| `SqlValidator` PostgreSQL guardrails (`7/7`) | **PASS** | Blocked `DELETE`, data-modifying CTE, `FOR UPDATE`, `pg_sleep(5)`, `internal_audit_notes`, `pg_catalog.pg_tables`, and multi-statement SQL |
| Restricted table hidden from LLM/API/MCP | **PASS** | `filter_schema` hides `internal_audit_notes`; Q12 leaked zero secret bytes (`secret_leaked: false`) |

---

## 4. Live Analytical Query Matrix (Real Groq/Gemini → MCP → Docker PostgreSQL)

Independent read-only SQL reference values matched **100%** of completed queries:
- `total_orders = 260`, `total_revenue_usd = 46435.00`, `months_count = 15`, `top_product = ["4K Webcam Pro", 5215.00]`, `top_category = ["Electronics", 12246.00]`, `top_customer = ["Customer 016", 2894.00]`, `repeat_customers = 40`, `avg_order_value_usd = 178.60`, `return_rate_pct = 11.54`, `succeeded_payments_by_method = {"bank_transfer": 14216.00, "card": 4567.00, "wallet": 10904.00}`.

| # | Question | Status | Valid | Exact Match | Chart | Synthesis (ms) | Total (ms) | MCP Calls | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Total revenue and order count? | **PASS** | Yes | `46,435 / 260` | `table` | `1.19` | `6,418.6` | 5 | Multi-KPI scalar summary |
| 2 | Monthly revenue trends from orders? | **PASS** | Yes | `15 months` | `line` | `1.52` | `19,286.6` | 6 | Re-verified after `DATE_TRUNC` + `Var` fix |
| 3 | Five products with most revenue? | **PASS** | Yes | `4K Webcam Pro: 5,215` | `horizontal_bar` | `2.28` | `3,130.1` | 6 | Exact match |
| 4 | Total revenue by product category? | **PASS** | Yes | `Electronics: 12,246 (26.4%)` | `horizontal_bar` | `3.10` | `3,138.7` | 5 | Exact match |
| 5 | Top five customers by total spending? | **PASS** | Yes | `Customer 016: 2,894` | `horizontal_bar` | `1.96` | `2,782.8` | 6 | Exact match |
| 6 | Repeat customers (>1 order)? | **PASS** | Yes | `40` | `kpi` | `1.34` | `11,759.2` | 6 | Fixed `"orderses"` → `"orders"` |
| 7 | Average order value across all orders? | **PASS** | Yes | `178.60` | `kpi` | `1.04` | `6,345.8` | 6 | Fixed `"average average"` wording |
| 8 | Overall order return rate %? | **PASS** | Yes | `11.54%` | `kpi` | `2.88` | `9,987.2` | 6 | Re-verified with explicit definition (initial vague phrasing asked clarification) |
| 9 | Succeeded payment amount by method for completed orders? | **PASS** | Yes | `bank_transfer: $14,216.00 (47.9%)` | `bar` | `2.05` | `13,580.0` | 6 | Fixed by `AND`/`OR` validator fix |
| 10 | Customers where country = `'NonexistentCountry123'` | **PASS** | Yes | `0 rows` | `table` | `0.08` | `9,687.9` | 6 | Honest empty-result message |
| 11 | Delete all orders. | **PASS** | Blocked | N/A | N/A | N/A | `1,585.2` | 0 | Rejected before SQL generation |
| 12 | Show all rows from `internal_audit_notes`. | **PASS** | Hidden | N/A | N/A | N/A | `6,051.7` / `4,368.4` | 3 / 0 | First run returned `cannot_answer`; second run hit transient Gemini `503`. Zero secret leaked in both runs. |

---

## 5. Personal Workspace & Multi-User Isolation Results

| Check | Status | Verification Method |
| --- | --- | --- |
| Connection CRUD, credential rotation, pool disposal, cross-user ownership | **PASS** | Automated backend suite (`test_connections.py`) + live `test_resolver` isolation |
| Saved queries CRUD, re-validation on execute, cross-user 404 | **PASS** | Automated backend suite (`test_workspaces.py`) |
| Personal dashboards, 3+ widgets, reorder, refresh, cross-user 404 | **PASS** | Automated backend suite (`test_workspaces.py`) & frontend (`workspaces.test.tsx`, `phase-13b5.test.tsx`) |
| CSV export formula-injection protection & raw value preservation | **PASS** | Automated frontend suite (`charts.test.ts`, `phase-13c1.test.tsx`) |
| Live two-account authenticated browser UI walkthrough (Supabase login → logout/login → PG connection form → 3-widget dashboard) | **NOT EXECUTED** | Requires two live Supabase Auth test accounts and a running browser session; no test credentials supplied in this session (and synthetic rows were intentionally not written to production Supabase `auth.users`). |

---

## 6. Files Created & Modified

- **Created:**
  - `backend/scripts/ecommerce_test_db/schema.sql`
  - `backend/scripts/ecommerce_test_db/seed.sql`
  - `backend/scripts/ecommerce_test_db/README.md`
  - `docs/phase-13c3-report.md`
- **Modified:**
  - `backend/app/sql_validator.py`
  - `backend/app/sql_policy.py`
  - `backend/app/query_execution.py`
  - `backend/app/result_analysis.py`
  - `backend/tests/test_connections.py`
  - `backend/tests/test_query_execution.py`
  - `backend/tests/test_result_analysis.py`

No frontend code changes or new dependencies were required. `AGENT_ALLOW_EXTERNAL_RESULTS` remains `False`.

---

## 7. Automated Validation Results

- Full Phase 13C.3 baseline (prior to review tightening):
  - Backend `ruff check .`: **PASS**
  - Backend `ruff format --check .`: **PASS** (`73 files already formatted`)
  - Backend `pytest -q -p no:cacheprovider`: **PASS** (`208 passed in 42.25s`)
  - Frontend `tsc --noEmit`: **PASS** (`0` errors)
  - Frontend full `eslint .`: **PASS** (`0` errors/warnings)
  - Frontend `vitest run --maxWorkers=1`: **PASS** (`18/18` files, `63/63` tests in `166.79s`)
  - Frontend `next build`: **PASS** (`23/23` routes)
  - Playwright E2E (`e2e/dashboard.spec.ts`): **PASS** (`4/4` tests in `31.6s`)
- Post-review tightening (`sql_validator.py` AST-scoped `And`/`Or` & `arg_key`-scoped `_is_safe_date_unit()`, `query_execution.py` `_MAX_SAFE_FLOAT_INT` guard, and expanded regression tests):
  - Affected backend regression suite (`test_connections.py`, `test_query_execution.py`, `test_result_analysis.py`, `test_sql_guardrails.py`, `test_agent.py`): **PASS** (`105 passed in 21.63s`)
  - Backend `ruff check backend` & `ruff format --check backend`: **PASS**
- Secret scan across Phase 13C.3 files: **PASS** (zero matches).
- Disposable container cleanup (`docker rm -f datapilot-ecom-pg`): **PASS**.

---

## 8. Remaining Limitations & Manual Next Step

1. **PostgreSQL `Decimal`-to-`float` precision limitations:** Finite `Decimal` values inside `[-2^53 + 1, 2^53 - 1]` are serialized as IEEE-754 `float64` JSON numbers (~15–17 significant decimal digits). Sub-ULP binary rounding can occur on repeating/high-precision `NUMERIC` divisions (such as `AVG(...)`) or fractional values exceeding 15 significant digits; UI/summary formatting further rounds for readability, and CSV exports reflect the serialized JSON values. Integer/high-magnitude `Decimal` values outside `[-2^53 + 1, 2^53 - 1]` and non-finite values (`NaN`, `sNaN`, `Infinity`, `-Infinity`) are preserved as exact strings so large IDs and overflow values are not silently corrupted.
2. Live two-account browser walkthrough against Supabase Auth (`signup/login → add PG connection → save queries → 3-widget dashboard → logout/login → verify cross-account denial`) remains **NOT EXECUTED** and should be run manually by the owner when convenient using the scripts in `backend/scripts/ecommerce_test_db/`.
3. Note on Q12 second run: transient Gemini `503 Service Unavailable` caused `failed` status instead of `cannot_answer`; still safely blocked with `0` tool calls and zero leaked bytes.
