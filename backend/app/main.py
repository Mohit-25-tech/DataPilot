"""FastAPI application entry point."""

import hmac
from contextlib import asynccontextmanager
from time import perf_counter
from uuid import uuid4

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse, Response

from app.api.account import router as account_router
from app.api.agent import router as agent_router
from app.api.connections import router as connections_router
from app.api.database import router as database_router
from app.api.query import router as query_router
from app.api.workspace import router as workspace_router
from app.auth import require_user
from app.connection_pool import pool_manager
from app.core.config import settings
from app.observability import (
    configure_logging,
    current_trace_id,
    metrics_payload,
    record_api,
    request_id_var,
    span,
)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    pool_manager.dispose_all()


app = FastAPI(title=settings.app_name, lifespan=lifespan)
configure_logging()
app.include_router(database_router, dependencies=[Depends(require_user)])
app.include_router(query_router, dependencies=[Depends(require_user)])
app.include_router(agent_router, dependencies=[Depends(require_user)])
app.include_router(connections_router)
app.include_router(workspace_router)
app.include_router(account_router)


@app.middleware("http")
async def observe_request(request: Request, call_next):
    request_id = str(uuid4())
    token = request_id_var.set(request_id)
    started = perf_counter()
    known = {
        "/health",
        "/metrics",
        "/openapi.json",
        "/api/v1/database/health",
        "/api/v1/database/schema",
        "/api/v1/database/tables",
        "/api/v1/query/generate",
        "/api/v1/query/validate",
        "/api/v1/query/ask",
        "/api/v1/agent/ask",
        "/api/v1/account/me",
        "/api/v1/account/preferences",
        "/api/v1/connections",
        "/api/v1/connections/test",
        "/api/v1/workspace/history",
        "/api/v1/workspace/saved-queries",
        "/api/v1/workspace/visualizations",
        "/api/v1/workspace/dashboards",
    }
    path = request.url.path
    route = (
        path
        if path in known
        else (
            "/api/v1/database/tables/{table_name}"
            if path.startswith("/api/v1/database/tables/")
            else (
                "/api/v1/connections/{connection_id}/test"
                if path.startswith("/api/v1/connections/") and path.endswith("/test")
                else (
                    "/api/v1/connections/{connection_id}"
                    if path.startswith("/api/v1/connections/")
                    else (
                        "/api/v1/workspace/*"
                        if path.startswith("/api/v1/workspace/")
                        else "other"
                    )
                )
            )
        )
    )
    try:
        with span("api.request") as observation:
            if observation is not None:
                observation.set_attribute("http.route", route)
                observation.set_attribute("http.request.method", request.method)
                observation.set_attribute("datapilot.request_id", request_id)
            response = await call_next(request)
            if observation is not None:
                observation.set_attribute(
                    "http.response.status_code", response.status_code
                )
            response.headers["X-Request-ID"] = request_id
            trace_id = current_trace_id()
            if trace_id:
                response.headers["X-Trace-ID"] = trace_id
            return response
    except Exception:
        record_api(route, request.method, 500, perf_counter() - started)
        raise
    finally:
        if "response" in locals() and route != "/metrics":
            record_api(
                route, request.method, response.status_code, perf_counter() - started
            )
        request_id_var.reset(token)


@app.get("/metrics", include_in_schema=False)
def prometheus_metrics(request: Request) -> Response:
    configured = settings.metrics_bearer_token
    if configured:
        supplied = request.headers.get("Authorization", "")
        expected = "Bearer " + configured.get_secret_value()
        permitted = hmac.compare_digest(supplied, expected)
    else:
        permitted = request.client is not None and request.client.host in {
            "127.0.0.1",
            "::1",
            "localhost",
        }
    if not permitted or not settings.observability_enabled:
        return Response(status_code=403)
    body, content_type = metrics_payload()
    return Response(content=body, media_type=content_type)


@app.middleware("http")
async def limit_query_request_size(request: Request, call_next):
    if request.url.path.startswith(
        ("/api/v1/query/", "/api/v1/agent/", "/api/v1/connections", "/api/v1/workspace")
    ):
        limit = max(settings.sql_max_length, settings.question_max_length) * 8 + 1024
        content_length = request.headers.get("content-length")
        if content_length and (
            not content_length.isdecimal() or int(content_length) > limit
        ):
            return JSONResponse(
                status_code=413,
                content={
                    "detail": {
                        "code": "REQUEST_TOO_LARGE",
                        "message": "Request body is too large",
                    }
                },
            )
        chunks = []
        size = 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > limit:
                return JSONResponse(
                    status_code=413,
                    content={
                        "detail": {
                            "code": "REQUEST_TOO_LARGE",
                            "message": "Request body is too large",
                        }
                    },
                )
            chunks.append(chunk)
        request._body = b"".join(chunks)
    return await call_next(request)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
