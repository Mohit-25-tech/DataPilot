# DataPilot

**Guardrailed AI-powered database analytics platform** — turn natural-language questions into AST-validated, read-only SQL with interactive charts, persistent dashboards, and end-to-end observability.

[**Live Application → datapilot-ai.duckdns.org**](https://datapilot-ai.duckdns.org)

![CI](https://github.com/Mohit-25-tech/DataPilot/actions/workflows/ci.yml/badge.svg)
[![License: MIT](https://img.shields.io/badge/License-MIT-10B981.svg)](LICENSE)
![Python](https://img.shields.io/badge/Python-3.12%2B-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-16-000000?logo=nextdotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![AWS](https://img.shields.io/badge/AWS-EC2%20%2B%20ECR-232F3E?logo=amazonwebservices&logoColor=white)

[Architecture](#system-architecture) · [Capabilities](#key-capabilities) · [Monitoring](#execution-transparency--monitoring) · [Security](#security-architecture) · [Quick Start](#local-development) · [Testing](#testing--quality-assurance) · [Deployment](#production-deployment)

> **Current release:** `865b6718f503642843da3bedb2db8224261134c8` — live on AWS `ap-south-1` with automated HTTPS, Supabase Auth, Groq/Gemini routing, and Langfuse observability. See [Phase 15 closure report](docs/phase-15-closure.md).

![DataPilot public landing page](docs/screenshots/prod/landing.png)
*Public landing page running in production at [datapilot-ai.duckdns.org](https://datapilot-ai.duckdns.org) with static illustrative previews (no live database queries on unauthenticated pages).*

---

## Why DataPilot

Teams want fast answers from relational databases without writing repetitive SQL, while engineers cannot expose raw database credentials or trust unvalidated LLM-generated SQL against production data.

DataPilot bridges that gap by combining a conversational analytics workspace with **server-enforced SQLGlot AST guardrails**, **read-only execution**, **encrypted dynamic PostgreSQL connections**, and **transparent trace and cost inspection**. It is designed for analysts, developers, and product teams exploring SQLite or PostgreSQL datasets safely.

## AI Workspace Showcase

![DataPilot AI Workspace](docs/screenshots/prod/workspace.png)
*Completed Chinook query showing natural-language summary, KPIs, key insights, `LIMIT` warning disclosure, interactive bar chart, and live execution details (`1,253 ms`, `groq` / `openai/gpt-oss-120b`, `$0.00090521` estimated cost, SQL validation approved).*

---

## Key Capabilities

- **Natural-language analytics & deterministic insights:** Converts questions into SQL, executes read-only queries, and produces human-readable summaries, KPIs, non-additive warnings (for averages and percentages), and automatic chart recommendations without extra LLM calls.
- **Conversational follow-ups & clarification continuity:** Maintains bounded session context (`ConversationStore`) for follow-ups like top-N reordering, sorting, and metric refinement. Reordering an existing top-N subset runs deterministically via SQLGlot without calling an LLM; genuinely ambiguous metrics request clarification and preserve context across transient retries.
- **SQL generation, validation & repair:** Drafts dialect-aware SQL (SQLite and PostgreSQL), validates AST rules and table/column allowlists with SQLGlot, performs outer-join semantic checks, and runs bounded repair loops for eligible errors.
- **Model Context Protocol (MCP) tools:** Exposes seven typed tools via the official Python MCP SDK (`list_tables`, `get_database_schema`, `get_table_details`, `generate_sql`, `validate_sql`, `execute_safe_query`, `ask_database`) orchestrated through a bounded LangGraph workflow.
- **Multi-provider LLM routing & cost tracking:** Routes intent, SQL, repair, and answer tasks across Groq, Gemini, and OpenAI with bounded fallbacks, configurable pricing overrides (`LLM_PRICING_USD_PER_MILLION`), and verified pay-as-you-go defaults for `groq/openai/gpt-oss-120b` and `gemini/gemini-2.5-flash`. Unpriced models report `Unavailable` rather than `$0`.
- **Dynamic PostgreSQL connections:** Connects external read-only PostgreSQL sources alongside the built-in Chinook SQLite demo, with AES-256-GCM credential encryption, TLS configuration, SSRF blocking, connection pooling, and per-user isolation.
- **Personal workspaces & dashboards:** Private query history, saved queries (re-validated on every execution), reusable visualizations, and personal dashboards supporting direct assignment from both AI Workspace and Saved Queries plus independent per-chart refresh.
- **Hardened authentication:** Email/password authentication via Supabase Auth with required email verification (`verifyOtp` → explicit sign-in), cross-browser `token_hash` password recovery, recovery-session isolation across both Next.js and FastAPI, enumeration-safe messaging, and direct landing-page logout.

| Personal Dashboards | External Connections |
| :---: | :---: |
| ![DataPilot Personal Dashboards](docs/screenshots/prod/dashboards.png) | ![DataPilot Database Connections](docs/screenshots/prod/connections.png) |
| *Saved chart grid with top-N readability disclosure, reordering, and per-widget refresh.* | *Built-in Chinook demo alongside an external PostgreSQL source (endpoint redacted).* |

---

## Execution Transparency & Monitoring

Every analytical request records structured, sanitized execution metadata without leaking prompts, SQL results, or secrets.

| Agent Inspector | Observability |
| :---: | :---: |
| ![DataPilot Agent Inspector](docs/screenshots/prod/inspector.png) | ![DataPilot Observability](docs/screenshots/prod/observability.png) |
| *Sanitized per-request timeline showing node timings, MCP tool calls, SQL validation, and model attribution.* | *Process-lifetime HTTP, latency, token, estimated API cost, cache, and disjoint guardrail rejection counters.* |

- **Observability & Langfuse:** Correlated OpenTelemetry traces, Langfuse request-level trace grouping, and bounded Prometheus metrics protected behind bearer auth.
- **Evaluation Lab:** Deterministic 105-case offline Chinook benchmark runner (labeled `mocked`/`offline`, distinct from live LLM metrics).

---

## System Architecture

```mermaid
flowchart TB
    User["Browser Client"] --> Caddy["Caddy 2.9 Reverse Proxy (TLS 1.3, Ports 80/443)"]
    Caddy --> Web["Next.js 16 Frontend (App Router, Same-Origin Proxy)"]
    Web --> Auth["Supabase Auth (Email/Password + Verification + Recovery)"]
    Web --> API["FastAPI Backend (Single Worker, Non-Root)"]

    API --> Guard["Auth + Recovery JWT Guard (require_user)"]
    Guard --> Agent["LangGraph AgentService (Context + Plan/Schema Cache)"]
    Agent --> MCP["MCP Server (7 Typed Tools, in-process or stdio)"]
    Agent --> Router["LLMRouter (Groq / Gemini / OpenAI Fallback)"]
    MCP --> SQL["SQLGlot AST Validator + Semantic Checks"]
    SQL --> Demo["Chinook SQLite (Read-Only Mount)"]
    SQL --> ExtPG["User PostgreSQL Sources (TLS + SSRF Guard + Read-Only)"]

    API --> AppDB["Supabase PostgreSQL (History, Saved Queries, Dashboards, Encrypted Conns)"]
    API --> Obs["Observability (Prometheus /metrics + OTel + Langfuse)"]
    Obs -.-> Langfuse["Langfuse Cloud / Self-Hosted"]
```

## Request Lifecycle

```mermaid
flowchart LR
    Q["Natural-Language Question"] --> C["Conversation Resolution & Intent"]
    C -->|Write / Unsafe| R["Rejected (Policy Counter)"]
    C -->|Ambiguous Rate/Metric| CL["Clarification Prompt"]
    C -->|Pure Top-N Reorder| RE["Deterministic SQLGlot Rewrite"]
    C -->|Analytical Query| S["Schema Discovery (MCP + Cache)"]
    S --> P{"Query Plan Cache Hit?"}
    P -->|Miss| G["SQL Generation (LLMRouter)"]
    G --> V["SQLGlot AST & Semantic Validation"]
    P -->|Hit| V
    RE --> V
    V -->|Repairable Error| RP["Bounded SQL Repair (<=2 Retries)"]
    RP --> V
    V -->|Policy Violation| R
    V -->|Approved| E["Read-Only Execution (Row & Timeout Limits)"]
    E --> A["Deterministic Result Analysis & Chart Selection"]
    A --> UI["KPIs, Table, Chart, SQL & Trace Inspector"]
```

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | Next.js 16 (App Router, Turbopack), React 19, TypeScript 5.9, Tailwind CSS v4, Radix UI, Recharts, TanStack Query, Lucide Icons, Sonner, Motion |
| **Backend** | Python 3.12+, FastAPI, Pydantic v2, SQLAlchemy 2, psycopg 3, SQLGlot 30.40+, Cryptography (AES-256-GCM), httpx |
| **AI & Tooling** | LangGraph 1.3.4, Model Context Protocol SDK 2.3.0 (`mcp`), Groq SDK, Google GenAI SDK, OpenAI SDK |
| **Auth & Storage** | Supabase Auth (SSR cookies + `token_hash` OTP), Supabase PostgreSQL (app metadata), SQLite (Chinook demo), external read-only PostgreSQL |
| **Observability & Eval** | Langfuse SDK 5.3+, OpenTelemetry SDK, Prometheus (`prometheus-client`), Grafana dashboards (optional), deterministic 105-case evaluation runner |
| **Testing & Quality** | pytest, Ruff (lint + format), Vitest, Testing Library, Playwright E2E, ESLint, TypeScript (`tsc --noEmit`) |
| **Infrastructure** | AWS EC2 `t3.small` (`ap-south-1`, Amazon Linux 2023), Amazon ECR (immutable SHA tags), Docker Compose, Caddy 2.9 (Let's Encrypt TLS 1.3), GitHub Actions OIDC + SSM |

---

## Example Analytical Questions & Follow-Ups

Against the built-in **Chinook** database:
- *"How many customers are in each country?"*
- *"Show the top 5 countries by total invoice revenue."*
  - Follow-up: *"Show the same results in ascending order."* *(deterministic reorder preserving the exact top-5 subset and `LIMIT` warnings, zero extra LLM calls)*
  - Follow-up: *"Reverse the order."*
  - Follow-up: *"Now show the bottom 5 countries."*
- *"Show the average invoice total by country."* *(non-additive handling: suppresses misleading totals and percentage shares)*
- *"Show the five longest tracks and their albums."* *(duration formatting and automatic chart selection)*
- *"Delete all customers."* *(blocked at intent stage and counted under intent rejections without running SQL)*

Against connected **PostgreSQL** schemas:
- *"Show the return rate by product category, based on the number of orders."* *(explicit basis executes directly)*
- *"What is the return rate by category?"* *(ambiguous metric prompts for clarification before executing)*

---

## Security Architecture

- **Authentication & session isolation:** Email/password auth via Supabase Auth with mandatory email confirmation (`verifyOtp` clears auto-session and redirects to `/login?verified=1`). Password recovery uses server-side `token_hash` verification, marks recovery sessions via both JWT `amr` claims and an `HttpOnly` `datapilot_recovery` cookie, blocks recovery sessions on `/app`, `/login`, `/signup`, Next.js API routes, and directly inside FastAPI `require_user()` (`403`, including refreshed recovery JWTs), and forces logout cleanup after password update.
- **Per-user isolation:** Application records (history, saved queries, visualizations, dashboards, preferences, connection metadata) are scoped to the authenticated user ID, and client-side query caches/storage reset on logout or account switch.
- **Dynamic connection security:** External PostgreSQL passwords are encrypted at rest with AES-256-GCM (`CONNECTION_ENCRYPTION_KEY`), validated with TLS options, restricted by SSRF protections (blocking loopback, private, link-local, metadata, and internal app endpoints), and queried with read-only transactions.
- **SQL & agent guardrails:** Every generated, cached, or saved query is parsed and validated with SQLGlot AST checks (single statement, read-only, allowlisted tables/columns, denied functions) plus row count, byte size, and execution timeout caps.
- **Sanitized proxy & telemetry:** Caddy strips all query strings and sensitive headers (`Authorization`, `Cookie`, `Proxy-Authorization`, `X-Api-Key`, `Referer`, `Set-Cookie`) from access logs. `AGENT_ALLOW_EXTERNAL_RESULTS=false` keeps raw database rows out of external answer-synthesis prompts; Langfuse exports only allowlisted non-PII metadata and sanitized error categories.

See [security architecture](docs/security-architecture.md) and [Phase 15F authentication guide](docs/phase-15f-authentication-finalization.md) for full details.

---

## Local Development

### Prerequisites

- Git
- Python 3.12+
- Node.js 22 LTS and npm
- Supabase project (for Auth and the application PostgreSQL database) and at least one LLM API key (`GROQ_API_KEY` or `GEMINI_API_KEY`) for natural-language queries

### 1. Backend setup

PowerShell (Windows):

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev]"
.\.venv\Scripts\python.exe scripts/setup_database.py
Copy-Item .env.example .env
# Edit backend/.env with SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, APP_DATABASE_URL,
# CONNECTION_ENCRYPTION_KEY, and your LLM provider key/model settings.
.\.venv\Scripts\python.exe scripts/migrate_app_db.py --apply
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

POSIX shell (macOS/Linux):

```bash
cd backend
python3 -m venv .venv
.venv/bin/python -m pip install -e ".[dev]"
.venv/bin/python scripts/setup_database.py
cp .env.example .env
# Edit backend/.env before applying migrations.
.venv/bin/python scripts/migrate_app_db.py --apply
.venv/bin/python -m uvicorn app.main:app --reload
```

The API runs at `http://127.0.0.1:8000` (`GET /health` returns `{"status":"ok"}`).

### 2. Frontend setup

```powershell
cd frontend
npm ci
Copy-Item .env.example .env.local
# Edit frontend/.env.local with NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
# and BACKEND_URL=http://127.0.0.1:8000 (plus optional LANGFUSE_URL / EVALUATION_REPORT_PATH).
npm run dev
```

Open `http://127.0.0.1:3001`. For Supabase local redirect URLs and email templates, see [Phase 15F authentication finalization](docs/phase-15f-authentication-finalization.md).

### 3. Optional MCP standalone check & offline benchmark

```powershell
cd backend
$env:SQL_ALLOWED_TABLES = "Artist,Album,Track,Genre,Invoice,InvoiceLine,Customer"
.\.venv\Scripts\python.exe scripts/mcp_client_demo.py
.\.venv\Scripts\python.exe -m evaluation.runner --output ../evaluation-reports/latest
```

The evaluation runner executes the 105-case **offline/mocked** Chinook suite (`measurement: "mocked"`, `mode: "offline"`) without paid LLM API calls.

---

## Testing & Quality Assurance

Verified on the Phase 15F release branch (`5adecef` / merged as `865b671`):

| Check | Command | Result |
| --- | --- | --- |
| Backend unit & integration | `pytest -q -p no:cacheprovider` (from `backend/`) | **294 passed** |
| Backend lint & formatting | `ruff check app tests` & `ruff format --check app tests` | **Passed** (77 files) |
| Frontend unit & component | `npm test` (from `frontend/`) | **119 passed** (27 files) |
| Frontend types & lint | `npm run typecheck` & `npm run lint` | **Passed** (0 errors) |
| Frontend production build | `npm run build` | **Passed** (22/22 routes) |
| Browser E2E (unauth/public) | `npm run test:e2e` (from `frontend/`) | **4 passed** *(prior run before final doc pass)* |

Production smoke tests (signup verification, explicit login, logout, cross-browser password recovery, workspace workflows, analytics, cost tracking, and Langfuse ingestion) are recorded in [Phase 15 closure report](docs/phase-15-closure.md).

---

## Production Deployment

DataPilot runs on **AWS `ap-south-1` (Mumbai)** with immutable image releases:

- **Compute & registry:** Single EC2 `t3.small` (Amazon Linux 2023, `x86_64`) and private Amazon ECR repositories (`datapilot-backend`, `datapilot-frontend`) with immutable Git SHA tags and lifecycle retention.
- **Ingress & TLS:** Caddy 2.9 exposes only ports `80`/`443` with automatic Let's Encrypt TLS 1.3, blocks `/metrics`, `/docs`, `/redoc`, and `/openapi.json` externally, and sanitizes access logs.
- **Runtime:** Docker Compose runs non-root read-only backend (single Uvicorn worker for consistent in-process cache/conversation/metrics state) and frontend containers on a private bridge network.
- **CI/CD:** `.github/workflows/ci.yml` runs backend/frontend checks, Compose validation, and Caddy log-redaction checks; `.github/workflows/ecr-publish.yml` publishes images idempotently per service via AWS OIDC; `.github/workflows/deploy-ec2.yml` deploys manually via AWS SSM with Caddyfile validation and paired rollback.

See [AWS deployment guide](docs/aws-deployment-guide.md) and [Phase 14 production closure](docs/phase-14-production-closure.md) for runbooks and rollback procedures.

---

## Repository Structure

```text
.
├── .github/workflows/   # CI, idempotent ECR OIDC publish, manual SSM EC2 deploy
├── backend/             # FastAPI API, LangGraph agent, MCP server, SQL guardrails, migrations, evaluation, tests
├── frontend/            # Next.js 16 App Router UI, auth routes, same-origin proxy, Vitest & Playwright tests
├── infrastructure/aws/  # Production Docker Compose, Caddyfile, IAM policies, CloudWatch config, env templates
├── monitoring/          # Optional local Prometheus & Grafana stack and dashboards
└── docs/                # Architecture guides, phase reports, AWS deployment runbooks, production screenshots
```

---

## Detailed Documentation

- [Project Overview & Roadmap](docs/project-overview.md)
- [Phase 15 Closure Report](docs/phase-15-closure.md) · [Phase 14 Production Closure](docs/phase-14-production-closure.md)
- [Phase 15F Authentication & Supabase Setup](docs/phase-15f-authentication-finalization.md)
- [AWS Deployment Guide](docs/aws-deployment-guide.md)
- [Security Architecture](docs/security-architecture.md) · [Agent Orchestration](docs/agent-orchestration.md) · [MCP Architecture](docs/mcp-architecture.md)
- [LLM Routing](docs/llm-routing-architecture.md) · [Observability](docs/observability-architecture.md) · [Evaluation](docs/evaluation-architecture.md)
- [Dynamic Connections](docs/dynamic-connections-architecture.md) · [Personal Workspaces](docs/personal-workspaces-architecture.md)
- [Design System](docs/design-system.md) · [Frontend Architecture](docs/frontend-architecture.md)

---

## Known Limitations & Future Improvements

- Authentication emails currently use Gmail SMTP for low volume; a dedicated transactional SMTP provider is recommended for higher-volume production use.
- Estimated LLM costs use standard uncached input and candidate-output rates; cached-token discounts and separate Gemini reasoning-token counts are not yet split in token accounting, and unpriced models remain `Unavailable` rather than `$0`.
- One-time email verification/recovery links can be pre-fetched by automated corporate email scanners; a confirmation interstitial page is a future hardening option.
- Paid live LLM benchmark evaluation (`--live`) and optional Grafana/Prometheus deployment remain deferred.
- Refund attribution by category requires a defensible allocation model where order-level return records lack line-item quantities.
- Individual Langfuse generation cost and session correlation warrant ongoing visual spot-checks in the Langfuse dashboard.

---

## Author

**Mohit Nirmal** — [@Mohit-25-tech](https://github.com/Mohit-25-tech)

## License

This project is licensed under the [MIT License](LICENSE) © 2026 Mohit Nirmal.

Third-party packages installed via `pip` and `npm` remain governed by their own licenses (including `psycopg` under LGPL-3.0-only), and the Chinook SQLite sample database is downloaded separately from its upstream release at setup time.
