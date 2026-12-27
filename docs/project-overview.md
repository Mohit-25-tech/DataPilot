# Project Overview & Roadmap

DataPilot is a guardrailed, AI-powered natural-language database analytics platform built with FastAPI, Next.js (TypeScript), LangGraph, MCP, SQLGlot AST validation, Groq/Gemini LLM routing, Supabase Auth/PostgreSQL, Chinook SQLite, dynamic user PostgreSQL connections, and Langfuse observability.

**Live Production URL:** <https://datapilot-ai.duckdns.org>
**Deployed Image Tag:** `865b6718f503642843da3bedb2db8224261134c8` (AWS `ap-south-1`, EC2 `t3.small`, ECR, Docker Compose, Caddy TLS 1.3).

## Roadmap Status

| Phase | Scope | Status |
| --- | --- | --- |
| Phase 0–2 | Foundation, SQLite schema inspection, Text-to-SQL | Complete |
| Phase 3–4 | SQLGlot guardrails, read-only execution, MCP tools | Complete |
| Phase 5–6 | LangGraph agent orchestration, multi-provider LLM routing | Complete |
| Phase 7–8 | Observability (Prometheus/OTel/Langfuse), offline 105-case evaluation | Complete |
| Phase 9 | Frontend analytics dashboard | Complete |
| Phase 10 | Supabase Auth & PostgreSQL application database | Complete |
| Phase 11 | Dynamic user-owned PostgreSQL analytics connections | Complete |
| Phase 12 | Personal workspaces (history, saved queries, visualizations, dashboards) | Complete |
| Phase 13–13F | E2E/security verification, UI/UX redesign, analytical synthesis, caching, conversational intelligence | Complete |
| Phase 14 | AWS production deployment (EC2, ECR, Caddy HTTPS, GitHub Actions OIDC, smoke tests) | Complete |
| **Phase 15** | **Stabilization, auth finalization, cost tracking, log hygiene, idempotent ECR & final verification (PRs #29–#36)** | **Complete (LIVE)** |

See [`docs/phase-15-closure.md`](phase-15-closure.md) for final Phase 15 production verification and remaining non-blocking limitations, [`docs/phase-14-production-closure.md`](phase-14-production-closure.md) for the historical Phase 14 record, and [`docs/aws-deployment-guide.md`](aws-deployment-guide.md) for operational runbooks.
