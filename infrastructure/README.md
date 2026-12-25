# Infrastructure

Production AWS deployment assets (Phase 14A) live under `infrastructure/aws/`:

- `docker-compose.prod.yml` — single-EC2 production stack (`backend`, `frontend`, `caddy`).
- `Caddyfile` — automatic HTTPS reverse proxy (exposes only 80/443; blocks `/metrics`, `/docs`, `/openapi.json`).
- `ec2-setup.sh` — idempotent Ubuntu 24.04 LTS bootstrap script (`t3.small`, 2 GB swap, Docker, UFW, CloudWatch Agent).
- `cloudwatch-agent-config.json` — bounded-retention CloudWatch logs (14 days) and memory/swap/disk metrics (60s).
- `ecr-lifecycle-policy.json` — retains last 5 ECR images and expires untagged images after 1 day.
- `iam/` — least-privilege IAM trust and permission policies for GitHub OIDC and EC2 instance role.
- `.env.*.prod.example` — zero-secret production environment templates.

See [`docs/aws-deployment-guide.md`](../docs/aws-deployment-guide.md) for exact AWS Console setup, cost estimates, deployment, rollback, and billing safeguards.
