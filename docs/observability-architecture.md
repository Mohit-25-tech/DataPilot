# Phase 7 observability

DataPilot records bounded Prometheus metrics, correlated JSON application logs, and optional traces. OpenTelemetry spans cover HTTP requests, the agent workflow and nodes, local MCP calls and subprocess operations, SQL validation and execution, and provider attempts. Langfuse v5 uses the same OpenTelemetry provider for LLM generation observations, so model attempts are not traced twice. Phase 6 model attempts remain the source of token, cost, latency, and fallback data.

## Configuration and privacy

`OBSERVABILITY_ENABLED=true` enables local spans and metrics. Set it to `false` to disable both. `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` enables bounded HTTP OTLP export. `LANGFUSE_ENABLED=true` plus `LANGFUSE_PUBLIC_KEY` and `LANGFUSE_SECRET_KEY` enables Langfuse export; `LANGFUSE_BASE_URL` selects the account region or self-hosted URL. Missing credentials leave the application functional. The exporter queue is capped at 256 spans and sends batches of 32 with a three-second timeout. Monitoring setup failures are logged with a fixed message.

Trace attributes contain operation names, provider/model/task identifiers, policy codes, status, and request ID. Prompts, SQL text, model responses, result rows, credentials, and provider exception messages are not added to traces. Metric labels use bounded operation names and codes; unknown model identifiers become `other`. Application logs use JSON with request and trace IDs. Existing application messages contain fixed event names, counts, policy codes, and timings. Keep monitoring infrastructure inside a trusted network and apply its own access controls and retention settings.

The API returns `X-Request-ID` and `X-Trace-ID`. A W3C `traceparent` and request ID are supplied as environment variables to the local MCP stdio subprocess. The child attaches this parent context for its tool spans. Other MCP hosts will create independent traces unless they supply compatible context; the local agent path is covered.

## Prometheus and Grafana locally

`GET /metrics` is hidden from OpenAPI. When `METRICS_BEARER_TOKEN` is empty, only loopback clients can access it. When set, the exact bearer token is required. Set a long random token in `backend/.env` and place the same token in ignored `monitoring/secrets/metrics_token` before starting Compose. Bind the API to the host interface reachable from Docker, and restrict that interface with a firewall. The example Compose binds Prometheus and Grafana only to host loopback and retains Prometheus data for seven days. Docker metrics scraping is unavailable with the default empty token because the container is not a loopback client.

From the repository root in PowerShell:

```powershell
New-Item -ItemType Directory -Force monitoring/secrets | Out-Null
$token = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
Set-Content -NoNewline monitoring/secrets/metrics_token $token
# Put the same value in backend/.env as METRICS_BEARER_TOKEN (do not commit it).
$env:GRAFANA_ADMIN_PASSWORD = Read-Host 'Grafana admin password'
docker compose -f monitoring/docker-compose.yml config --quiet
docker compose -f monitoring/docker-compose.yml up -d
```

Run the backend separately. Visit `http://127.0.0.1:9090/targets` to check the scrape target and `http://127.0.0.1:3000` for four provisioned DataPilot dashboards. The dashboards in `monitoring/grafana/dashboards/` are standalone JSON files that can also be imported manually. Without Docker, verify local metrics with `Invoke-WebRequest http://127.0.0.1:8000/metrics`; use `-Headers @{Authorization='Bearer <token>'}` when a token is configured. To inspect trace correlation, call `/health` and compare response headers with a JSON log entry. To check SQL security counters, submit a rejected query to `/api/v1/query/validate`, then inspect `datapilot_sql_rejections_total`.

## Limits

Prometheus counters are process local; a multiprocess production server would need a multiprocess metrics setup. Estimated cost appears only for configured pricing and reported token usage. Trace export is optional and was tested with local/mock behavior, not a live Langfuse or OTLP account. The local Compose setup is for development; it does not deploy Langfuse or a production collector.
