# Disposable E-Commerce PostgreSQL Test Database

This directory contains a completely separate, deterministic synthetic e-commerce database for verifying DataPilot's dynamic PostgreSQL connections, SQL guardrails, schema discovery, and personal workspaces.

**Never run these scripts against your Supabase application database.**

## Contents

- `schema.sql` — 7 analytics tables (`categories`, `products`, `customers`, `orders`, `order_items`, `payments`, `returns`), foreign keys, CHECK constraints, indexes, and 1 deliberately restricted table (`internal_audit_notes`).
- `seed.sql` — Deterministic 14-month dataset (`2025-11` through `2026-12`) with 60 customers, 6 categories, 24 products, 260 orders, multiple order statuses, payments, and returns.

## Quick Local Docker Setup (with TLS enabled)

```powershell
# 1. Start a disposable PostgreSQL container on localhost:55432
docker run -d --name datapilot-ecom-pg `
  -e POSTGRES_DB=ecommerce_analytics `
  -e POSTGRES_USER=pgadmin `
  -e POSTGRES_PASSWORD=ChangeMeAdmin123! `
  -p 127.0.0.1:55432:5432 `
  postgres:16-alpine

# 2. Apply schema and seed data
Get-Content backend\scripts\ecommerce_test_db\schema.sql -Raw | docker exec -i datapilot-ecom-pg psql -U pgadmin -d ecommerce_analytics
Get-Content backend\scripts\ecommerce_test_db\seed.sql -Raw | docker exec -i datapilot-ecom-pg psql -U pgadmin -d ecommerce_analytics

# 3. Create restricted read-only role (NO access to internal_audit_notes, NO write rights)
docker exec -i datapilot-ecom-pg psql -U pgadmin -d ecommerce_analytics -c "
  CREATE ROLE datapilot_ro WITH LOGIN PASSWORD 'ChangeMeRO123!';
  GRANT USAGE ON SCHEMA public TO datapilot_ro;
  GRANT SELECT ON public.categories, public.products, public.customers, public.orders, public.order_items, public.payments, public.returns TO datapilot_ro;
  REVOKE CREATE ON SCHEMA public FROM datapilot_ro;
"
```

## Cleanup

```powershell
docker rm -f datapilot-ecom-pg
```

> **Note:** DataPilot requires TLS (`sslmode=require|verify-ca|verify-full`). For local Docker testing, enable PostgreSQL SSL with a temporary self-signed certificate inside the container, and set `CONNECTION_ALLOW_PRIVATE_NETWORKS=true` only for the local test process (never in production).
