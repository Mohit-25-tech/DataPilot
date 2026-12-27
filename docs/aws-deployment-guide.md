# DataPilot — AWS Production Deployment Guide (Phase 14 — Complete)

> **Production status (LIVE):** Deployed at **<https://datapilot-ai.duckdns.org>** in **`ap-south-1` (Mumbai)**.
> **Active deployed image tag:** `865b6718f503642843da3bedb2db8224261134c8` (PR #36 merged; Phase 15 complete).
> **Closure report & Phase 15 backlog:** [`docs/phase-14-production-closure.md`](phase-14-production-closure.md).

This guide covers deploying and operating DataPilot cost-consciously on AWS **Mumbai (`ap-south-1`)** using a single EC2 `t3.small` instance, Amazon ECR, Docker Compose, Caddy (automatic HTTPS), GitHub Actions with AWS OIDC, CloudWatch monitoring, Langfuse, and existing Supabase services.

> **Cost-conscious design:** No ECS, EKS, RDS, NAT Gateway, or paid load balancers. Only ports `80/tcp`, `443/tcp`, and `443/udp` are publicly exposed via Caddy; `backend` and `frontend` stay strictly private on the internal Docker bridge network.

---

## 1. Architecture Summary

```text
Internet (HTTPS :443 / HTTP :80 — https://datapilot-ai.duckdns.org)
          │
          ▼
   ┌──────────────────────────────────────────────────────────┐
   │ AWS EC2 t3.small (Amazon Linux 2023 x86_64, 20 GiB EBS)  │
   │  ┌───────────┐    private bridge network                 │
   │  │   Caddy   │───► frontend:3001 (Next.js standalone)    │
   │  │ (TLS 1.3) │            │  same-origin /api/backend    │
   │  └───────────┘            ▼                              │
   │                     backend:8000 (FastAPI, 1 worker)     │
   │                       ├──► Chinook SQLite (ro mount)     │
   │                       ├──► Supabase Auth + Postgres      │
   │                       ├──► External user Postgres        │
   │                       ├──► Groq / Gemini APIs            │
   │                       └──► Langfuse traces               │
   └──────────────────────────────────────────────────────────┘
```

> **OS note:** The live production EC2 instance runs **Amazon Linux 2023 (`x86_64`)** with IAM role `datapilot-ec2-role`. The helper script `infrastructure/aws/ec2-setup.sh` targets Ubuntu 24.04 (`apt-get`/`ufw`) and should **not** be run on Amazon Linux 2023. All Docker images, Compose, Caddyfile, IAM policies, and GitHub Actions workflows are OS-agnostic.

### Key Architectural Decisions
- **Single Uvicorn worker (`--workers 1`):** Keeps in-process `ConversationStore`, `QueryPlanCache`, `SchemaCache`, and Prometheus metrics consistent without adding Redis/external cache costs.
- **No backend CORS middleware required:** All browser requests go through Next.js same-origin proxy `/api/backend/*`.
- **Reverse-proxy origin & redirect safety:** Both `frontend/app/api/backend/[...path]/route.ts` and `frontend/app/auth/callback/route.ts` honor `X-Forwarded-Proto` and `X-Forwarded-Host` sent by Caddy so CSRF origin checks and Supabase email/OAuth redirects stay on `https://<APP_DOMAIN>`.
- **Zero SSH exposure:** Deployments and shell access use AWS Systems Manager (SSM) Session Manager / Run Command instead of opening port `22`.
- **Memory budget (`t3.small`, 2 GB RAM + 2 GB swapfile):**
  - `backend`: `768 MB` limit (`memswap_limit: 1280m`, `1.0` CPU)
  - `frontend`: `512 MB` limit (`memswap_limit: 768m`, `0.75` CPU)
  - `caddy`: `128 MB` limit (`memswap_limit: 256m`, `0.25` CPU)
  - Headroom: ~`600 MB` RAM for Ubuntu 24.04, Docker daemon, and CloudWatch Agent.
- **Chinook SQLite mount:** `*.sqlite` is gitignored, so `chinook.sqlite` is uploaded once to `/opt/datapilot/data/chinook.sqlite` and bind-mounted read-only (`:ro`).

---

## 2. Estimated Monthly AWS Cost (`ap-south-1`, USD)

| Service | Configuration | Est. Monthly Cost |
| --- | --- | --- |
| EC2 `t3.small` (On-Demand) | 2 vCPU, 2 GB RAM, 730 hrs | ~\$16.00 – \$17.00 |
| EBS `gp3` | 20 GB root volume | ~\$1.80 – \$2.00 |
| Public IPv4 address | 1 static Elastic IP (attached) | ~\$3.65 |
| Amazon ECR | 2 repos, lifecycle keeps last 5 images (~1–2 GB) | ~\$0.10 – \$0.25 |
| CloudWatch Logs & Metrics | 2 log groups (14-day retention) + 3 custom metrics | ~\$0.50 – \$2.00 |
| Data transfer out | Low-traffic SaaS demo (<10 GB/mo) | ~\$0.00 – \$1.00 |
| Supabase / Groq / Gemini / Langfuse | Existing free tiers | \$0.00 |
| **Estimated Total** | | **~\$22 – \$26 / month** |

> With **\$100 in AWS credits**, this architecture runs comfortably for **~3.5 to 4.5 months** (longer if stopped when idle — note EBS + Elastic IP still incur ~\$5.50/mo while stopped).

---

## 3. Billing Safeguards (Set Up FIRST!)

1. In **AWS Billing and Cost Management → Budgets**, create a **Zero/Low-Spend Budget** (monthly):
   - Budget amount: **\$25**
   - Alerts: actual spend at **50% (\$12.50)**, **80% (\$20)**, **100% (\$25)**, and forecasted **100%** via email.
2. Create a second hard-cap alert budget at **\$75** (so you always keep a \$25 buffer before credits expire).
3. Enable **Cost Anomaly Detection** (free) with an email subscription.
4. Confirm you are **only** creating resources in **`ap-south-1`** and verify no NAT Gateway, ALB, RDS, or unattached Elastic IPs exist.

---

## 4. Exact AWS Console Setup Steps (Phase 14B)

### Step 1: Create ECR Repositories
In **Amazon ECR → Repositories (`ap-south-1`)**, create two private repositories:
- `datapilot-backend`
- `datapilot-frontend`

For each repository:
- Enable **Scan on push** (free basic scanning).
- Apply `infrastructure/aws/ecr-lifecycle-policy.json` (retains last 5 images, expires untagged after 1 day).

### Step 2: Create IAM Policies & Roles
1. **GitHub OIDC Identity Provider** (skip if already present):
   - IAM → Identity providers → Add provider → **OpenID Connect**
   - Provider URL: `https://token.actions.githubusercontent.com`
   - Audience: `sts.amazonaws.com`
2. **GitHub Actions Role (`DataPilot-GitHub-OIDC-Role`):**
   - Custom trust policy: `infrastructure/aws/iam/github-oidc-trust-policy.json` (replace `<ACCOUNT_ID>`).
   - Attach inline policy: `infrastructure/aws/iam/github-ecr-deploy-policy.json` (replace `<ACCOUNT_ID>` and `<INSTANCE_ID>` after launching EC2).
3. **EC2 Instance Role (`DataPilot-EC2-Role`):**
   - Trusted entity: EC2.
   - Attach AWS-managed policy: **`AmazonSSMManagedInstanceCore`**.
   - Attach inline policy: `infrastructure/aws/iam/ec2-instance-role-policy.json` (replace `<ACCOUNT_ID>`).

### Step 3: Launch EC2 Instance
In **EC2 → Launch instance (`ap-south-1`)**:
- Name: `datapilot-prod` (tag **`Project=DataPilot`** — required by the SSM IAM policy condition).
- AMI: **Ubuntu Server 24.04 LTS (amd64)**.
- Instance type: **`t3.small`**.
- Key pair: **Proceed without a key pair** (SSM Session Manager is used instead).
- Security group (`datapilot-prod-sg`):
  - Inbound: `HTTP 80/tcp` from `0.0.0.0/0` (`::/0`)
  - Inbound: `HTTPS 443/tcp` from `0.0.0.0/0` (`::/0`)
  - Inbound: `HTTPS 443/udp` from `0.0.0.0/0` (`::/0`) *(optional HTTP/3)*
  - **Do NOT open ports `22`, `8000`, `3001`, or `9090`.**
  - Outbound: Allow all (required for Supabase, LLM APIs, ECR, Let's Encrypt, apt).
- Storage: **20 GB `gp3`** (encrypted).
- Advanced details → IAM instance profile: **`DataPilot-EC2-Role`**.
- Advanced details → Metadata version: **V2 only (IMDSv2 required)** (prevents SSRF metadata leaks!).
- Allocate and associate one **Elastic IP** to `datapilot-prod`.

### Step 4: DNS & Supabase Auth Callback Setup
1. Create a DNS **`A` record** pointing your domain (e.g. `app.yourdomain.com`) to the Elastic IP.
2. In **Supabase Dashboard → Authentication → URL Configuration**:
   - **Site URL:** `https://app.yourdomain.com`
   - **Additional Redirect URLs:** add:
     - `https://app.yourdomain.com/auth/callback`
     - `https://app.yourdomain.com/auth/reset-password`

### Step 5: Bootstrap EC2 via SSM Session Manager
Connect via **EC2 → Connect → Session Manager**, then:
1. Run `infrastructure/aws/ec2-setup.sh`.
2. Copy into `/opt/datapilot/`:
   - `docker-compose.prod.yml`
   - `Caddyfile`
   - `cloudwatch-agent-config.json`
3. Populate `/opt/datapilot/env/` (all `chmod 600`):
   - `deploy.env` (from `.env.deploy.prod.example`)
   - `backend.env` (from `.env.backend.prod.example` — **MUST reuse existing `CONNECTION_ENCRYPTION_KEY`** so saved PostgreSQL connections remain decryptable!)
   - `frontend.env` (from `.env.frontend.prod.example` — **`BACKEND_METRICS_TOKEN` MUST match `METRICS_BEARER_TOKEN`**; set runtime `LANGFUSE_URL` / `GRAFANA_URL` here — no image rebuild needed to change them; legacy `NEXT_PUBLIC_LANGFUSE_URL` / `NEXT_PUBLIC_GRAFANA_URL` remain supported at runtime)
4. Upload `chinook.sqlite` to `/opt/datapilot/data/chinook.sqlite` (`chmod 644`).
5. Apply CloudWatch Agent config:
   ```bash
   sudo /opt/aws/amazon-cloudwatch-agent/bin/amazon-cloudwatch-agent-ctl \
     -a fetch-config -m ec2 -s -c file:/opt/datapilot/cloudwatch-agent-config.json
   ```

### Step 6: Configure GitHub Repository Variables & Secrets
In **GitHub → Settings → Secrets and variables → Actions**:
- **Secrets:**
  - `AWS_GITHUB_OIDC_ROLE_ARN`: ARN of `DataPilot-GitHub-OIDC-Role`
  - `AWS_EC2_INSTANCE_ID`: `i-...`
- **Variables:**
  - `AWS_ECR_ENABLED`: set to `true` to enable `.github/workflows/ecr-publish.yml`
  - `AWS_DEPLOY_ENABLED`: set to `true` to enable manual `.github/workflows/deploy-ec2.yml`
  - `ECR_BACKEND_REPO`: `datapilot-backend`
  - `ECR_FRONTEND_REPO`: `datapilot-frontend`
  - `NEXT_PUBLIC_SUPABASE_URL`: your Supabase project URL
  - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: your publishable/anon key (never service-role!)
  - *(Monitoring links `LANGFUSE_URL` and `GRAFANA_URL` are runtime variables in `/opt/datapilot/env/frontend.env`, not GitHub build-time variables.)*
- Create a GitHub **Environment** named `production` with required reviewers enabled.

---

## 5. Deployment, Restart, Rollback & Monitoring Procedures

### Deploy via GitHub Actions
1. Push/merge to `main` (with `AWS_ECR_ENABLED=true`) so `ecr-publish.yml` builds and pushes immutable `<GIT_SHA>` tags to `datapilot-backend` and `datapilot-frontend`.
2. Go to **Actions → Deploy EC2 (Manual) → Run workflow**, enter the `<GIT_SHA>`, approve the `production` environment gate.

### Direct Deploy / Verify on EC2 (via SSM Session Manager)
```bash
cd /opt/datapilot
aws ecr get-login-password --region ap-south-1 \
  | docker login --username AWS --password-stdin <ACCOUNT_ID>.dkr.ecr.ap-south-1.amazonaws.com
docker compose --env-file /opt/datapilot/env/deploy.env -f docker-compose.prod.yml pull
docker compose --env-file /opt/datapilot/env/deploy.env -f docker-compose.prod.yml up -d --remove-orphans

# Verify container health
docker compose -f docker-compose.prod.yml ps
curl -fsS https://datapilot-ai.duckdns.org/api/health
```

### Restart Services / Reload Runtime Environment Variables
After editing `/opt/datapilot/env/backend.env` or `/opt/datapilot/env/frontend.env` (e.g. changing runtime `LANGFUSE_URL` / `GRAFANA_URL`):
```bash
cd /opt/datapilot
docker compose --env-file /opt/datapilot/env/deploy.env -f docker-compose.prod.yml up -d --force-recreate frontend
# Or restart backend:
docker compose --env-file /opt/datapilot/env/deploy.env -f docker-compose.prod.yml up -d --force-recreate backend
```
*(No image rebuild required for runtime env changes or updating `/opt/datapilot/evaluation-reports/report.json`.)*

### Rollback
Re-run **Actions → Deploy EC2 (Manual)** with a previous retained `<GIT_SHA>` (last 5 images kept by ECR lifecycle policy). Alternatively, via SSM Session Manager:
```bash
cd /opt/datapilot
# Replace <PREV_SHA> with the previous good image tag
sed -i 's|^BACKEND_IMAGE=.*|BACKEND_IMAGE=<ACCOUNT_ID>.dkr.ecr.ap-south-1.amazonaws.com/datapilot-backend:<PREV_SHA>|' env/deploy.env
sed -i 's|^FRONTEND_IMAGE=.*|FRONTEND_IMAGE=<ACCOUNT_ID>.dkr.ecr.ap-south-1.amazonaws.com/datapilot-frontend:<PREV_SHA>|' env/deploy.env
docker compose --env-file env/deploy.env -f docker-compose.prod.yml pull
docker compose --env-file env/deploy.env -f docker-compose.prod.yml up -d --remove-orphans
```

### Operational Monitoring & Health Checks
```bash
# Container status & live resource usage
docker compose -f /opt/datapilot/docker-compose.prod.yml ps
docker stats --no-stream --format 'table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}'

# Recent logs (json-file rotation capped at 10m x 3 per container)
docker logs --tail 50 datapilot-backend
docker logs --tail 50 datapilot-frontend
docker logs --tail 50 datapilot-caddy

# Host disk, RAM, and swap
df -h / && free -h && swapon --show
```
- **External health check:** `curl -fsS https://datapilot-ai.duckdns.org/api/health`
- **Traces:** Langfuse (runtime link configured via `LANGFUSE_URL` in `/opt/datapilot/env/frontend.env`).
- **Evaluation Lab:** Displays `/opt/datapilot/evaluation-reports/report.json` (currently the **mocked/offline** 105-case benchmark — distinct from live LLM measurements).
- **Cost safeguards:** Monitor AWS Budgets (**\$25** / **\$75**) and Cost Anomaly Detection in `ap-south-1`.

---

## 6. Security Checklist
- [x] TLS 1.3 via Let's Encrypt; HTTP `308` redirect to HTTPS; HSTS + security headers enabled.
- [x] Caddy blocks `/metrics`, `/docs`, `/docs/*`, `/redoc`, and `/openapi.json` externally (`404`).
- [x] Ports `22`, `3001`, `8000`, and `9090` closed publicly.
- [x] Cross-origin CSRF rejected (`403`) behind HTTPS proxy; auth callback preserves HTTPS origin.
- [x] Evaluation Lab report mounted read-only; no secrets tracked in Git.
- [ ] Periodic SSM spot-check: IMDSv2 enforced (`HttpTokens: required`), `CONNECTION_ALLOW_PRIVATE_NETWORKS=false`, `AGENT_ALLOW_EXTERNAL_RESULTS=false`, `chmod 600` on `/opt/datapilot/env/*.env`, and AWS Budgets active.

---

## 7. Known Pending Issues (Phase 15)
See [`docs/phase-14-production-closure.md`](phase-14-production-closure.md#5-known-issues--deferred-items-phase-15-backlog) for the categorized Phase 15 backlog:
- **Functional bugs:** logout `0.0.0.0:3001` redirect & landing destination, missing forgot-password flow, follow-up chart persistence, top-N ascending reorder bug, stale KPI during clarification, explicit return-rate clarification tuning, and Caddy URL log question sanitization.
- **UX improvements:** chronological workspace ordering, enumeration-safe existing-account signup messaging, direct dashboard selection/creation in Save Chart, and individual dashboard chart refresh controls.
- **Observability & deferred:** guardrail rejection counter semantics, Langfuse request-level trace grouping, live evaluation, model pricing, and optional Grafana.
