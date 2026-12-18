# DataPilot Phase 5 agent orchestration

## Architecture

[LangGraph](https://docs.langchain.com/oss/python/langgraph/overview) runs a
compiled `StateGraph` with explicit nodes, conditional edges and a repair loop.
Each HTTP request creates a fresh agent service, graph state and local MCP stdio
session. The graph uses the Phase 4 server through the official MCP Python client;
it never imports server tool functions or uses FastAPI as an internal proxy.

The separate `langchain-mcp-adapters` repository is archived and directs users to
the newer `langchain.mcp` beta integration. This graph calls a fixed set of tools
in deterministic nodes, so the existing official MCP client is the smaller,
stable integration. The client discovers tool names and input schemas at runtime,
checks arguments against those schemas, and allows only the six granular tools.
It discovers `ask_database` but does not invoke it; that tool would skip the graph
workflow. The client owns subprocess startup and cleanup.

```mermaid
flowchart LR
  U[HTTP client] --> A[POST /api/v1/agent/ask]
  A --> G[LangGraph StateGraph]
  G --> C[Allowlisted MCP client]
  C <-->|local stdio| M[DataPilot MCP server]
  M --> P[Shared schema and SQL policies]
  M --> E[Read-only SQLite executor]
  G --> L[Configured Gemini provider]
```

```mermaid
flowchart TD
  START --> input[validate_input]
  input --> classify[classify_intent]
  classify -->|clarification or unsupported| finish[finalize_response]
  classify -->|dataset question| schema[discover_schema]
  schema -->|schema exploration| answer[synthesize_answer]
  schema -->|analytical query| generate[generate_sql]
  generate -->|cannot answer| finish
  generate --> validate[validate_sql]
  validate -->|approved| execute[execute_query]
  validate -->|eligible error and budget| repair[repair_sql]
  validate -->|security rejection| failure[handle_failure]
  repair -->|new draft| validate
  repair -->|no progress| failure
  execute -->|approved result| answer
  execute -->|tool failure| failure
  answer --> finish
  failure --> finish
  finish --> END
```

```mermaid
sequenceDiagram
  participant G as LangGraph node
  participant C as Agent MCP client
  participant M as DataPilot MCP server
  participant E as Secure executor
  G->>C: call execute_safe_query(exact validated SQL)
  C->>C: Check allowlist and discovered input schema
  C->>M: MCP tools/call
  M->>E: Validate the SQL again, then execute if approved
  E-->>M: Bounded rows or rejection
  M-->>C: Structured content or tool error
  C-->>G: Typed result or sanitized code
```

```mermaid
flowchart LR
  V[Validation failure] --> C{Code and retry budget}
  C -->|Write, restricted access, unsafe function, repeated SQL| STOP[Reject]
  C -->|Eligible syntax or reference error| R[Generate corrected SQL]
  R -->|New SQL| V2[Validate complete SQL again]
  V2 -->|Approved| E[Execute through MCP revalidation]
  V2 -->|Eligible error, retries remain| C
  V2 -->|Otherwise| STOP
```

## State and routing

The typed state holds a request ID, question, intent, discovered and selected tools,
permitted schema context, generated and validated SQL, validation and execution
results, status, retry and tool counts, model usage, and a bounded operational
trace. Each node returns state updates to LangGraph; there is no checkpoint or
cross-request memory. State excludes credentials, raw provider responses, system
prompts and hidden reasoning. Public responses expose only the approved SQL on
success, structured validation, bounded result rows, trace and measured metrics.

Intent classification returns one of `analytical_query`, `schema_exploration`,
`clarification_required`, or `unsupported_question`. Clear schema, ambiguity and
unrelated requests use deterministic rules; other requests use the existing
Gemini provider's typed response method. Model classification is advisory: only
application code chooses graph edges and MCP tools. Ambiguous rankings require a
metric. Unsupported questions do not generate or execute SQL.

Schema discovery calls `list_tables` and `get_database_schema`; it calls
`get_table_details` when an exact permitted table name appears in the question.
It filters MCP metadata again with the server's configured policy, bounds schema
context, and does not invent table names. The Phase 4 `generate_sql` contract
accepts only a question; its service independently receives the permitted live
schema. The agent's selected schema context is used in repair prompts. The
question and schema are treated as data.

SQL validation uses the existing `validate_sql` MCP tool. Only `INVALID_SQL`,
`UNKNOWN_COLUMN`, `AMBIGUOUS_COLUMN`, and grounded near-miss `UNKNOWN_TABLE`
errors may enter repair. Writes, restricted identifiers, unsafe functions,
multiple statements, internal SQLite references and policy bypasses terminate.
Repair sends the original question, permitted schema and sanitized violation code
to Gemini. It withholds the failed SQL, prevents repeated drafts, limits SQL
length, and revalidates every correction. The default is two attempts. The
`execute_safe_query` MCP tool independently validates the exact SQL again and
retains SQLite read-only mode, authorizer, timeout, row and byte limits. No
graph-state flag or model output can authorize execution.

Successful scalar and empty results receive deterministic answers. By default,
`AGENT_ALLOW_EXTERNAL_RESULTS=false` keeps database rows out of external answer
synthesis prompts; multirow answers point to structured results. If explicitly
enabled, the agent sends only bounded, approved rows to the existing Gemini
provider, treats cell values as data and rejects answers with unsupported numeric
tokens. If synthesis fails, it preserves the result and returns a deterministic
fallback without rerunning SQL. Truncation is disclosed.

## Budgets and trace

| Setting | Default | Effect |
| --- | ---: | --- |
| `AGENT_MAX_SQL_RETRIES` | 2 | Maximum repair attempts |
| `AGENT_MAX_TOOL_CALLS` | 12 | Maximum MCP calls in one request |
| `AGENT_MAX_GRAPH_STEPS` | 25 | LangGraph recursion limit |
| `AGENT_TIMEOUT_SECONDS` | 90 | Deadline including MCP session lifetime |
| `AGENT_MAX_CONTEXT_CHARS` | 50000 | Maximum schema and synthesis context |
| `AGENT_ALLOW_EXTERNAL_RESULTS` | false | Permit approved rows in Gemini answer prompts |

Client input cannot override these settings. Individual provider and SQL timeout
limits still apply. Graph cancellation exits the MCP context and closes the child
process. Traces record node, tool, duration, retry number, sanitized code and
route. They omit prompts, SQL text, credentials and row values. This small trace
can later map to an observability system without installing one now.

## API and local verification

Start from the repository root in PowerShell after installing `backend` and
creating the ignored Chinook database, as described in the README:

```powershell
cd backend
$env:SQL_ALLOWED_TABLES = 'Artist,Album,Track,Genre,Invoice,InvoiceLine,Customer'
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

Send a request from another PowerShell window:

```powershell
$body = @{ question = 'What tables and columns are available?' } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:8000/api/v1/agent/ask' -ContentType 'application/json' -Body $body
```

For natural-language analytical queries, configure `GEMINI_API_KEY` and
`LLM_MODEL` in the ignored `backend/.env` or server environment. For example,
ask “How many customers are in the database?”; the Chinook fixture used here has
59. Other useful checks include country revenue, artist revenue, ambiguous
“best customers,” and unrelated weather questions. Live model calls incur
provider cost. Schema exploration and existing non-LLM endpoints work without a
Gemini key. The API returns statuses `completed`, `clarification_required`,
`unsupported`, `cannot_answer`, `rejected`, `failed`, `timeout`, or
`budget_exceeded` with an appropriate HTTP status.

```powershell
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m ruff check .
.\.venv\Scripts\python.exe -m ruff format --check .
.\.venv\Scripts\python.exe -m pip check
```

Tests use mocked model responses and isolated SQLite files. One test starts the
real MCP stdio subprocess and verifies policy, tool discovery, invocation and
shutdown. There is no live Gemini credential requirement for the suite.

## Limits

This is a local development agent, without production identity, tenant isolation,
persistent memory or remote MCP transport. Intent rules are deliberately narrow;
ambiguous domain language may still need clarification. The Phase 4 generation
tool does not accept a preselected schema subset, so it uses all permitted schema
while repair uses the agent's bounded context. Optional LLM prose cannot be
formally proven against every semantic inference; the structured query rows remain
the source of truth. Future phases can add model routing and observability after
their own security and data-transfer reviews.
