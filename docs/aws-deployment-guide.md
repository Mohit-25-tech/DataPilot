# DataPilot — AWS Production Deployment Guide (Phase 14A / 14B)

This guide covers deploying DataPilot cost-consciously on AWS **Mumbai (`ap-south-1`)** using a single EC2 `t3.small` instance, Amazon ECR, Docker Compose, Caddy (automatic HTTPS), GitHub Actions with AWS OIDC, CloudWatch monitoring, and existing Supabase services.

> **Cost-conscious design:** No ECS, EKS, RDS, NAT Gateway, or paid load balancers. Only ports `80/tcp`, `443/tcp`, and `443/udp` are publicly exposed via Caddy; `backend` and `frontend` stay strictly private on the internal Docker bridge network.

---

## 1. Architecture Summary

```text
Internet (HTTPS :443 / HTTP :80)
          │
          ▼
   ┌──────────────────────────────────────────────────────┐
   │ AWS EC2 t3.small (Ubuntu 24.04, 20 GB gp3, ap-south-1)│
   │  ┌───────────┐    private bridge network              │
   │  │   Caddy   │───► frontend:3001 (Next.js standalone) │
   │  │ (auto TLS)│            │  same-origin /api/backend │
   │  └───────────┘            ▼                           │
   │                     backend:8000 (FastAPI, 1 worker)  │
   │                       ├──► Chinook SQLite (ro mount)  │
   │                       ├──► Supabase Auth + Postgres   │
   │                       ├──► External user Postgres     │
   │                       ├──► Groq / Gemini APIs         │
   │                       └──► Langfuse (optional)        │
   └──────────────────────────────────────────────────────┘
```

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

## 5. Deployment & Rollback Commands

### Initial / Manual Deploy via GitHub Actions
1. Push to `main` (with `AWS_ECR_ENABLED=true`) so `ecr-publish.yml` builds and pushes immutable `<GIT_SHA>` tags.
2. Go to **Actions → Deploy EC2 (Manual) → Run workflow**, enter the `<GIT_SHA>`, approve the `production` environment gate.

### Direct Deploy / Verify on EC2 (via SSM)
```bash
cd /opt/datapilot
aws ecr get-login-password --region ap-south-1 \
  | docker login --username AWS --password-stdin <ACCOUNT_ID>.dkr.ecr.ap-south-1.amazonaws.com
docker compose --env-file /opt/datapilot/env/deploy.env -f docker-compose.prod.yml pull
docker compose --env-file /opt/datapilot/env/deploy.env -f docker-compose.prod.yml up -d --remove-orphans

# Verify container health
docker compose -f docker-compose.prod.yml ps
curl -fsS https://app.yourdomain.com/api/health
```

### Rollback
Re-run **Actions → Deploy EC2 (Manual)** with the previous working `<GIT_SHA>` (retained in ECR by the lifecycle policy keeping the last 5 images).

---

## 6. Security Checklist
- [ ] IMDSv2 enforced on EC2 (`HttpTokens: required`).
- [ ] `CONNECTION_ALLOW_PRIVATE_NETWORKS=false` in `backend.env`.
- [ ] `AGENT_ALLOW_EXTERNAL_RESULTS=false` in `backend.env`.
- [ ] `METRICS_BEARER_TOKEN` and `BACKEND_METRICS_TOKEN` set to the same random 32+ char token.
- [ ] `CONNECTION_ENCRYPTION_KEY` matches existing encrypted DB rows (keep a secure offline backup!).
- [ ] Caddy blocks `/metrics`, `/docs`, `/redoc`, and `/openapi.json` externally.
- [ ] Ports `22`, `8000`, `3001` closed in EC2 Security Group and UFW.
- [ ] Billing budgets configured at \$25 and \$75.
