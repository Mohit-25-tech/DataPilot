# Phase 3: SQL security and guarded execution

Phase 3 validates model-generated SQL before executing it against an approved SQLite dataset. SQL from an LLM, a user, or a saved query is untrusted. Prompt instructions do not provide a security boundary, and prompt injection cannot be prevented completely.

```mermaid
flowchart LR
    Q[Question] --> G[Phase 2 SQL generation]
    G --> V[SQLGlot AST and scope validation]
    V --> P[Dataset and column policy]
    P --> R[Read-only SQLite URI]
    R --> A[Query-only and SQLite authorizer]
    A --> T[Progress timeout and bounded fetch]
    T --> O[JSON-safe output guard]
```

## Trust boundaries and policy

`POST /api/v1/query/generate` still drafts SQL without execution. `POST /api/v1/query/validate` checks SQL and returns a typed decision without execution. `POST /api/v1/query/ask` generates, validates, and executes only when validation succeeds. The execution service **revalidates the exact SQL it sends to SQLite**. A client cannot supply an approval flag to bypass validation. Rejected queries return no database rows.

The policy is deny-by-default: `SQL_ALLOWED_TABLES` must explicitly approve tables, and only names present in the dynamically inspected schema can be approved. SQLite internal tables are never auto-approved. `backend/.env.example` provides a selected Chinook development allowlist. `SQL_DENIED_TABLES`, `SQL_ALLOWED_COLUMNS`, and `SQL_DENIED_COLUMNS` accept comma-separated names; columns use `table.column`. Column restrictions apply to projections, predicates, joins, grouping, ordering, nested queries, and wildcard expansion. The `SqlPolicy` object also holds an explicit supported-function set, SQL length, row count, duration, and result-size limits. This is an access-policy foundation, not user authentication, RBAC, or tenant isolation.

## Deterministic validation

SQLGlot parses the entire input in the inspected database dialect. The validator requires exactly one statement, a SELECT or supported set operation, non-empty projections, known AST constructs, and approved functions. It examines nested queries and CTEs. SQLGlot qualification and scopes resolve aliases and columns against the live schema. Unknown or ambiguous references fail closed. The validator rejects database-qualified names, administrative statements, writes, extension and file functions, table-valued functions, and syntax outside its explicit policy. SQL text is never accepted because it merely contains the word SELECT. Comments and string literals containing SQL keywords are parsed as data.

Only SQLite file databases are supported for execution. Some valid read-only SQLite syntax and functions are intentionally rejected until reviewed and added to the policy. SQLGlot parsing and schema qualification are useful checks but are not a complete proof of query safety, so SQLite restrictions remain mandatory.

## Database-level controls and resource limits

Execution opens a separate SQLite connection with `file:...?...mode=ro`, then enables `PRAGMA query_only=ON`. A SQLite authorizer permits only approved reads, SELECT operations, and approved functions. These controls independently reject writes if AST validation is wrong. The query is sent with SQLAlchemy `exec_driver_sql` unchanged after validation. Connections and cursors are closed after success or failure.

The SQLite progress handler interrupts work after `QUERY_TIMEOUT_SECONDS` (default 5). The service fetches at most `QUERY_MAX_ROWS + 1` rows (default 1000 returned) to detect truncation. It enforces `SQL_MAX_LENGTH` (default 10000), `SQL_MAX_AST_NODES` (default 1000), an AST depth cap of 100, and `QUERY_MAX_RESULT_BYTES` (default 1048576). SQLite value-size and SQL-length limits add another bound. A LIMIT is not inserted into generated SQL: doing so could change query semantics, and a LIMIT alone would not bound expensive joins or aggregations. Large single values and unsupported output types fail with sanitized errors. NULL remains JSON null; binary values are returned as base64 objects; date/time and decimal values have JSON-safe representations.

Request questions are trimmed, length bounded, and reject control characters. Query endpoint request bodies are bounded before Pydantic validation. No prompt-injection keyword blacklist is used.

## API and errors

The validation endpoint accepts `{"sql":"SELECT COUNT(*) FROM Customer"}` and returns a decision such as:

```json
{
  "request_id": "unique-id",
  "allowed": true,
  "policy_version": "sqlite-analytics-v1",
  "dialect": "sqlite",
  "violations": [],
  "validation_latency_ms": 2.1
}
```

The ask endpoint accepts `{"question":"How many customers are there?"}`. A completed response contains the request ID, generated SQL and explanation, model, validation decision, columns, rows, row count, truncation, measured generation/validation/execution/total latencies, and token usage when available. A rejected draft returns HTTP 422 with `status: "rejected"`, policy violations, and `result: null`. A question the model cannot answer returns `status: "cannot_answer"` with no execution. These examples are illustrative, not live Gemini outputs.

Invalid request shapes return 422; oversized request bodies return 413. Database/configuration failures return 503; execution failures return sanitized 502 responses; query timeouts return 504; result-size failures return 413. Validation decisions use reason codes such as `FORBIDDEN_OPERATION`, `UNKNOWN_TABLE`, `UNKNOWN_COLUMN`, `AMBIGUOUS_COLUMN`, `RESTRICTED_TABLE`, `RESTRICTED_COLUMN`, and `FORBIDDEN_FUNCTION`. Raw provider errors, database exceptions, credentials, and filesystem paths are not returned.

Security event logs contain request IDs, outcomes or reason codes, execution duration, timeout category, returned row count, and truncation. They omit prompts, SQL text, database rows, credentials, and raw exceptions. Future tracing can attach to these events without changing the trust boundary.

## Setup and verification

From `backend`, install dependencies, prepare Chinook, and copy `.env.example` to `.env`. Keep `.env` local. The example allowlist enables selected Chinook tables; adjust it deliberately for other datasets. Add `GEMINI_API_KEY` and a supported `LLM_MODEL` to exercise `/ask` with a live model. `/validate` requires neither key nor a live LLM. Run the application with `./.venv/Scripts/python.exe -m uvicorn app.main:app --reload`.

```powershell
$body = @{ sql = 'SELECT COUNT(*) FROM Customer' } | ConvertTo-Json
Invoke-RestMethod -Uri 'http://127.0.0.1:8000/api/v1/query/validate' -Method Post -ContentType 'application/json' -Body $body
```

Also validate `DELETE FROM Customer`, `SELECT load_extension('x')`, and an unknown column; each should be rejected. To try guarded generation, post `@{ question = 'How many customers are there?' } | ConvertTo-Json` to `/api/v1/query/ask`. Never treat generated SQL as trusted merely because it came from the model.

Automated tests use mocked LLM output and temporary SQLite files. From `backend`, run `./.venv/Scripts/python.exe -m pytest -q`, `./.venv/Scripts/python.exe -m ruff check .`, and `./.venv/Scripts/python.exe -m ruff format --check .`. They cover valid analytics, adversarial SQL, aliases and nested scopes, table and column policies, independent read-only enforcement, timeout interruption, row and byte limits, and guarded API stop conditions. Passing tests do not prove absolute security.

## Remaining limits and future integration

The current policy is process-wide, with no per-user identity or tenant boundary. Schema changes between inspection and execution can cause a safe failure; a production system should use immutable approved schema versions. SQLite's progress handler bounds execution time, but CPU and memory already consumed before an interrupt cannot be recovered. Output rows can still contain sensitive data from approved columns, so production deployment needs dataset review and role-based policy. Function and AST allowlists require review when SQLGlot or SQLite changes.

PostgreSQL would need a separate low-privilege read-only role, server-side statement timeout, transaction read-only mode, catalog-aware validation, and row-level security where tenant isolation is required. Future phases may add RBAC, tenant isolation, MCP, and orchestration. They are outside Phase 3.
