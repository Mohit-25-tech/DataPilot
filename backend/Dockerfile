# Multi-stage production Dockerfile for DataPilot FastAPI backend.
# Targets low-memory single-EC2 deployment (e.g. AWS t3.small, 2 GB RAM).

FROM python:3.12-slim AS builder

ENV PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PYTHONDONTWRITEBYTECODE=1

WORKDIR /build

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

COPY pyproject.toml ./
COPY app ./app

RUN pip install --upgrade pip && \
    pip install .

FROM python:3.12-slim AS runner

ENV PATH="/opt/venv/bin:$PATH" \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DATABASE_URL="sqlite:////app/data/chinook.sqlite"

WORKDIR /app

# Create unprivileged runtime user and directories for read-only data mounts.
RUN groupadd --system --gid 10001 datapilot && \
    useradd --system --uid 10001 --gid datapilot --no-create-home --shell /usr/sbin/nologin datapilot && \
    mkdir -p /app/data /app/evaluation-reports && \
    chown -R datapilot:datapilot /app

COPY --from=builder --chown=datapilot:datapilot /opt/venv /opt/venv
COPY --from=builder --chown=datapilot:datapilot /build/app /app/app

USER datapilot

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)" || exit 1

# Single worker intentionally preserves process-local caches, conversation context,
# and Prometheus metrics consistency on t3.small.
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--proxy-headers", "--forwarded-allow-ips=*", "--no-access-log"]
