# Phase 6: LLM routing and fallback

DataPilot routes four model tasks through one request-scoped `LLMRouter`: intent
classification, SQL generation, SQL repair, and optional answer synthesis. SQL
generation is invoked through the existing MCP tool; the MCP server creates its
own router and returns provider attempts with the draft. LangGraph uses the same
router for its other model tasks. Neither provider output nor fallback can approve
SQL: the Phase 3 validator and read-only executor remain mandatory.

## Providers and configuration

The router uses the official Google GenAI, OpenAI and Groq Python SDKs. OpenAI
uses its typed chat completion parser; Groq uses JSON object mode followed by
Pydantic validation. Gemini keeps its existing structured output implementation.
All SDK clients are created only for configured requests and closed after use.
No credential or model identifier is hardcoded.

Set `GEMINI_API_KEY`/`LLM_MODEL`, `OPENAI_API_KEY`/`OPENAI_MODEL`, and
`GROQ_API_KEY`/`GROQ_MODEL` in the ignored `backend/.env` or process environment.
`LLM_PROVIDER=gemini` remains the default when no task-specific route is set.
Each `LLM_INTENT_ROUTE`, `LLM_SQL_ROUTE`, `LLM_REPAIR_ROUTE`, and
`LLM_ANSWER_ROUTE` is an ordered comma-separated list such as
`gemini,openai,groq`. Missing keys or model names skip a provider. Unsupported
provider names fail closed. `LLM_MAX_ATTEMPTS` defaults to three and caps
configured provider attempts per model task. Repeated names are removed.

```mermaid
flowchart LR
  T[Intent, SQL, repair or answer task] --> R[Task route]
  R --> G[Configured primary]
  G -->|eligible failure| F[Next configured provider]
  G -->|success| V[Typed Pydantic result]
  F -->|success| V
  V --> S[SQLGlot validation before any execution]
```

Fallback applies to rate limits, timeouts, transient provider failures,
unavailable models and malformed structured output. Authentication failures and
unsupported provider configuration stop the chain. SDK automatic retries are
disabled for OpenAI and Groq. The router enforces a per-attempt timeout; the
LangGraph request deadline still bounds the complete workflow. SQL policy
rejection, denied tables or columns, and SQLite execution failure never trigger
model fallback to bypass security. A model repair remains separately bounded by
the Phase 5 SQL retry budget and must be validated again.

## Metrics and pricing

Each attempted model records task, provider, actual model, success or failure,
sanitized reason, latency, input and output token counts, and estimated USD cost.
SQL generation exposes `provider_attempts`; the agent response aggregates those
with intent, repair and synthesis attempts, fallback count, token totals and
estimated cost. Pricing is optional and server controlled through
`LLM_PRICING_USD_PER_MILLION`, a comma-separated list of
`provider/model:input_rate:output_rate`. For example, a configured model priced
at 2 USD input and 8 USD output per million tokens would cost 0.000056 USD for
12 input and 4 output tokens. Unknown usage or price yields `null` rather than
an invented estimate. Rates are supplied by the operator; they are not fetched
or assumed to remain current.

Operational logs contain sanitized categories and model identifiers, not API
keys, raw prompts, SQL results or database rows. The existing
`AGENT_ALLOW_EXTERNAL_RESULTS=false` default keeps approved result rows out of
all external answer-synthesis providers. Schema and SQL generation still use the
existing permitted-schema filter and query guardrails.

## Verification

From `backend` in PowerShell:

```powershell
.\.venv\Scripts\python.exe -m pip install -e '.[dev]'
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m ruff check .
.\.venv\Scripts\python.exe -m ruff format --check .
.\.venv\Scripts\python.exe -m pip check
```

The normal suite mocks SDK responses and requires no live credentials. For a
manual route check, configure an explicit `SQL_ALLOWED_TABLES`, provider keys,
model identifiers and task routes in the ignored `.env`, start FastAPI with
`.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload`, and call
`POST /api/v1/agent/ask` or `POST /api/v1/query/generate`. Check
`metrics.provider_attempts` on the agent response or `provider_attempts` on
the generation response. Live calls incur provider cost and should use models
supported by each account.

## Limits

Cost is an estimate based on operator-supplied rates and reported token usage;
it excludes taxes, caching adjustments and other provider charges. Groq JSON
mode still needs Pydantic validation and may fail on malformed output. Cross
process MCP requests do not share an in-memory router; generation attempts are
transmitted in the typed MCP response. The router is per request and does not
persist historical provider health, circuit breakers or global rate limits.
