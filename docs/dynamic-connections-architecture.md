# Phase 11: Dynamic Database Connections

Phase 11 allows authenticated users to securely register, test, manage, and query their own **read-only PostgreSQL** analytics databases alongside the existing **Chinook SQLite** demo database.

MySQL, MongoDB, Snowflake, BigQuery, arbitrary SQLite file paths, and billing/team features are intentionally out of scope.

## Architecture

- **Application database (`APP_DATABASE_URL`, Supabase PostgreSQL):** stores user profiles, preferences, connection metadata, ownership (`owner_id`), and AES-256-GCM encrypted passwords in `public.datapilot_connections`. Never executes generated analytics SQL.
- **Analytics databases:**
  - Built-in Chinook SQLite (`connection_id="demo"`): preserves the existing read-only URI, SQLite authorizer, progress handler, and allowlist.
  - User-owned PostgreSQL (`connection_id="<uuid>"`): resolved through an immutable, request-scoped `AnalyticsContext` containing zero plaintext passwords.
- **Dynamic context propagation:** `AnalyticsContext` threads through database discovery (`/api/v1/database/*`), text-to-SQL (`/api/v1/query/*`), the LangGraph agent (`/api/v1/agent/ask`), and the local stdio MCP server (`app.mcp_server`). The MCP client spawns one isolated subprocess per request and passes only opaque `DATAPILOT_CONNECTION_ID` and `DATAPILOT_OWNER_ID` identifiers — never passwords or DSNs.
- **Schema cache isolation:** `SchemaCache` keys entries by `(owner_id, connection_id, credential_version)` with a 60-second TTL and explicit invalidation on update, credential rotation, or deletion.
- **Connection pool lifecycle:** `ConnectionPoolManager` maintains bounded LRU pools (`CONNECTION_POOL_MAX_SOURCES`, `CONNECTION_POOL_SIZE`, `CONNECTION_POOL_IDLE_SECONDS`), retires stale credential versions immediately, disposes pools on delete/update, and disposes all pools on FastAPI shutdown.

## Database Migration

Review [`002_analytics_connections.sql`](../backend/migrations/002_analytics_connections.sql) before applying. It creates `public.datapilot_connections` with owner-only RLS policies for `authenticated` and revokes all privileges from `anon`.

Run from `backend` (applies both pending `001` and `002` migrations in order):

```powershell
.\.venv\Scripts\python.exe scripts\migrate_app_db.py --apply
```

## Credential Encryption & Key Rotation

`backend/app/connection_crypto.py` uses **AES-256-GCM** with random 12-byte nonces and Additional Authenticated Data (AAD) bound to `(owner_id, connection_id, credential_version)`, so ciphertexts cannot be transplanted between users, connections, or rotated versions.

Generate a 32-byte base64url key and place it **only** in ignored `backend/.env` or your secret manager:

```powershell
python -c "import os, base64; print(base64.urlsafe_b64encode(os.urandom(32)).decode())"
```

Set:

- `CONNECTION_ENCRYPTION_KEY=<new-primary-key>`
- `CONNECTION_ENCRYPTION_PREVIOUS_KEYS=<old-key-1>,<old-key-2>` (optional during rotation)

To rotate keys: promote the new key to `CONNECTION_ENCRYPTION_KEY`, keep the old key in `CONNECTION_ENCRYPTION_PREVIOUS_KEYS`, re-encrypt stored rows via an update or maintenance script, then remove the old key.

## Network Security & SSRF Protections

`backend/app/connection_security.py` enforces:

- PostgreSQL protocol only; ports `1..65535`.
- TLS required (`require`, `verify-ca`, or `verify-full`).
- Rejects loopback, RFC 1918 private, link-local, multicast, reserved, unspecified, CGNAT (`100.64.0.0/10`), IPv4-mapped IPv6, and cloud metadata endpoints (`169.254.169.254`, `metadata.google.internal`, etc.).
- Rejects registering the internal `APP_DATABASE_URL` endpoint or `SUPABASE_URL` hostname.
- Pins the validated resolved IP (`hostaddr`) while preserving hostname for TLS SNI / certificate verification to defend against DNS rebinding.
- Redacts passwords, DSNs, and `password=...` tokens from sanitized messages.

> **Deployment note:** Keep `CONNECTION_ALLOW_PRIVATE_NETWORKS=false` in production and pair application checks with firewall / VPC egress rules denying access to cloud metadata services and internal control-plane subnets.

## Least-Privilege PostgreSQL Analytics Role

Always connect with a dedicated read-only PostgreSQL role:

```sql
CREATE ROLE datapilot_ro WITH LOGIN PASSWORD 'change-me';
GRANT USAGE ON SCHEMA public TO datapilot_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO datapilot_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO datapilot_ro;
REVOKE CREATE ON SCHEMA public FROM datapilot_ro;
```

## PostgreSQL SQL Guardrails

`SqlValidator` (`postgresql-analytics-v1`) and `_execute_postgres` enforce defense-in-depth:

- Single statement only; SQLGlot `postgres` dialect AST allowlist.
- Rejects DDL/DML anywhere in the AST, including **data-modifying CTEs** (`WITH x AS (DELETE ...) SELECT ...`).
- Rejects locking clauses (`FOR UPDATE`, `FOR SHARE`) and `SELECT ... INTO`.
- Strict PostgreSQL function allowlist blocking `pg_sleep`, `pg_read_file`, `dblink`, `lo_*`, `set_config`, `nextval`, `query_to_xml`, and other unsafe functions.
- Blocks system schemas (`pg_catalog`, `information_schema`, `auth`, `storage`, `vault`, `datapilot_private`, etc.) and cross-database catalog names.
- Executes inside `SET TRANSACTION READ ONLY`, `SET LOCAL statement_timeout`, `SET LOCAL lock_timeout`, bounded `search_path`, row limits, and byte limits; rolls back cleanly after every query.

## API Endpoints

All endpoints require a verified Supabase bearer token (`Depends(require_user)`):

- `GET /api/v1/connections` — list Chinook Demo + caller-owned PostgreSQL connections (no passwords/DSNs).
- `GET /api/v1/connections/{connection_id}` — retrieve safe metadata for an owned connection.
- `POST /api/v1/connections/test` — test a PostgreSQL configuration without storing it.
- `POST /api/v1/connections` — validate target, encrypt password, and create connection.
- `POST /api/v1/connections/{connection_id}/test` — test a saved owned connection and record status.
- `PATCH /api/v1/connections/{connection_id}` — update metadata, schemas/tables, or rotate password (retires pools and schema cache).
- `DELETE /api/v1/connections/{connection_id}` — delete an owned connection and dispose pools/cache.

Analytics endpoints accept optional `connection_id` (default `"demo"`):

- `GET /api/v1/database/health?connection_id=...`
- `GET /api/v1/database/tables?connection_id=...`
- `GET /api/v1/database/schema?connection_id=...`
- `GET /api/v1/database/tables/{table_name}?connection_id=...`
- `POST /api/v1/query/generate`, `/api/v1/query/validate`, `/api/v1/query/ask` (`connection_id` in JSON body)
- `POST /api/v1/agent/ask` (`connection_id` in JSON body)

## Observability

Low-cardinality Prometheus metrics added:

- `datapilot_connection_tests_total{outcome}` (`connected`, `failed`, `blocked`)
- `datapilot_connection_test_seconds`

No passwords, hostnames, DSNs, or user IDs are emitted in metric labels or spans.
