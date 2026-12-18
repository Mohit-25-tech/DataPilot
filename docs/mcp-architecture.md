# DataPilot MCP architecture

## Purpose and roles

Model Context Protocol (MCP) lets an AI host discover and invoke typed tools through
a standard client/server exchange. The host controls the agent experience; its MCP
client negotiates a session and calls tools; the DataPilot MCP server owns database
access, model configuration, policy, and execution. Phase 4 exposes local tools over
stdio. It does not expose a network MCP endpoint or authenticate remote clients.

The server uses the official Python MCP SDK 2.3.0 `MCPServer` API. In SDK v2 this
replaces the older `FastMCP` name. `Client(StdioServerParameters(...))` negotiates
the protocol when entering its context, discovers tools, and shuts down its child
process on exit.

```mermaid
flowchart LR
  H[AI host] --> C[MCP client]
  C <-->|local stdio| M[DataPilot MCP server]
  M --> S[Shared schema and Text to SQL services]
  M --> V[SQLGlot validator and access policy]
  M --> E[Read-only SQLite executor]
  S --> D[(SQLite database)]
  V --> D
  E --> D
  A[FastAPI routes] --> S
  A --> V
  A --> E
```

```mermaid
sequenceDiagram
  participant Host as MCP client
  participant MCP as DataPilot MCP server
  participant Policy as Schema and SQL policy
  participant DB as Read-only SQLite
  Host->>MCP: Start stdio and negotiate session
  Host->>MCP: list_tools
  MCP-->>Host: Seven typed tools
  Host->>MCP: execute_safe_query(sql)
  MCP->>Policy: Inspect live schema and validate exact SQL
  alt Rejected
    Policy-->>MCP: Violation code
    MCP-->>Host: MCP tool error, no rows
  else Approved
    Policy-->>MCP: Allowed
    MCP->>DB: Execute exact approved SQL with query_only, authorizer and limits
    DB-->>MCP: Bounded rows
    MCP-->>Host: Structured result and validation
  end
```

## Tool contracts

All tool inputs are typed and all successful outputs are SDK structured content
from Pydantic models. Anticipated failures become MCP tool errors with sanitized
codes; a disallowed `validate_sql` request instead returns a structured
`allowed=false` result. A caller cannot supply a database URL, allowlist, timeout,
credential, result limit, or prior approval token.

| Tool | Input | Successful output | Client SQL execution |
| --- | --- | --- | --- |
| `list_tables` | none | Dialect, permitted table names and column counts, permitted table count; row counts omitted | No |
| `get_database_schema` | none | Bounded permitted tables, columns, types, keys and relationships | No |
| `get_table_details` | `table_name: str` | One permitted table's metadata | No |
| `generate_sql` | `question: str` | Draft SQL, explanation, status, model, latency, usage; marked unvalidated and unexecuted | No |
| `validate_sql` | `sql: str` | `allowed`, policy version, latency, structured violations | No |
| `execute_safe_query` | `sql: str` | Validation, columns, rows, row count, truncation, execution latency, status and request ID | Yes, if approved |
| `ask_database` | `question: str` | Generation, validation and bounded execution outcome; cannot-answer and rejection have no rows | Yes, if approved |

The schema tools use the same `SQL_ALLOWED_TABLES`, denied table/column settings,
and `policy_for_schema` as SQL validation and execution. With no explicit table
allowlist, discovery returns no tables and SQL execution denies dataset access.
Denied columns, foreign keys involving denied identifiers, defaults and row counts
are removed from visible metadata. The same filtered schema is sent to the LLM.
The existing FastAPI discovery routes also apply this filter. SQL clients still
receive policy violations from the full live schema validator.

`execute_safe_query` revalidates every supplied SQL string inside the existing
`QueryExecutionService`; calling `validate_sql` first is optional and grants no
authority. The executor opens SQLite in read-only mode, enables `query_only`,
installs a SQLite authorizer, enforces a progress timeout and bounds row count and
serialized result size. Phase 3's executor also clears timeout handlers and
disposes its engine. Model generated SQL follows this same path through
`AnalyticsService`. Tool annotations describe read-only behavior but do not enforce
security. Model calls may incur cost, so they are not annotated as idempotent.

Tool logs include request ID, tool, outcome, duration, reason code, row count and
truncation where available. They exclude raw prompts, SQL, rows and credentials.
Server logging uses stderr; stdout carries only MCP protocol messages. These
fields can later be mapped to OpenTelemetry or Langfuse spans without adding those
systems now.

## Start and test on Windows PowerShell

Run these commands from the repository root after creating `backend/.venv` and
installing `backend` as in the README. The Chinook database setup script creates
the ignored local database. An explicit allowlist is required even for the demo.

```powershell
cd backend
$env:SQL_ALLOWED_TABLES = 'Artist,Album,Track,Genre,Invoice,InvoiceLine,Customer'
.\.venv\Scripts\python.exe -m app.mcp_server
```

The server will wait silently for MCP messages on stdin. For a reproducible
automated client instead, run:

```powershell
.\.venv\Scripts\python.exe scripts\mcp_client_demo.py
```

This starts and closes a real server subprocess, discovers all seven tools,
inspects Artist, validates and executes `SELECT COUNT(*) FROM Customer`, and
checks rejection of `DELETE FROM Customer` and `sqlite_master`. The official
Chinook sample has 59 customers. To call `generate_sql` and `ask_database` too,
configure `GEMINI_API_KEY` and `LLM_MODEL` in the environment or ignored
`backend/.env`, then pass `--with-llm`. The default demo needs no Gemini key.

For automated tests and static checks:

```powershell
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m ruff check .
.\.venv\Scripts\python.exe -m ruff format --check .
.\.venv\Scripts\python.exe -m pip check
```

## MCP Inspector

The [official MCP Inspector](https://github.com/modelcontextprotocol/inspector)
can run the server as a local stdio child. Its current CLI accepts a command and
arguments. Use a recent supported Node.js release and run this from `backend`:

```powershell
$env:SQL_ALLOWED_TABLES = 'Artist,Album,Track,Genre,Invoice,InvoiceLine,Customer'
npx @modelcontextprotocol/inspector .\.venv\Scripts\python.exe -m app.mcp_server
```

In Inspector, choose **STDIO** if prompted. The command is the absolute path to
`backend\.venv\Scripts\python.exe` (or the relative path above when launched from
`backend`); arguments are `-m` and `app.mcp_server`. Keep the working directory at
`backend`. Connect, list tools, and inspect each tool's input and output schemas.
Call `list_tables`, `get_database_schema`, `get_table_details` with `Artist`, and
`validate_sql` with `SELECT COUNT(*) FROM Customer`. Then call
`execute_safe_query` with that SELECT and with `DELETE FROM Customer`. The latter
must show an error and no row data. Inspect the structured content panel for the
successful calls. Keep Inspector on localhost; do not port forward or publish it.

If using Inspector's UI configuration instead of the CLI, set transport to
**STDIO**, command to the virtual environment's Python executable, and arguments
to `-m app.mcp_server`. Inherit the allowlist environment from the PowerShell
session or configure it in the UI. Do not enter secrets in a shared Inspector
configuration.

## Limits and next phases

This phase supports local trusted hosts and SQLite file databases. There is no
MCP level identity, tenant isolation, remote access, or live observability stack.
The server does not retain database connections between calls; services open and
close them per operation. Large schema metadata is rejected at the configured
bound rather than paginated. Provider calls need separately configured Gemini
credentials and a permitted model. Future LangGraph agents can consume the same
tools; future authenticated Streamable HTTP transport needs an explicit security
design before exposure.
