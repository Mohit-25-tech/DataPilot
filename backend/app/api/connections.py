"""Authenticated, owner-scoped dynamic analytics database connection endpoints."""

from __future__ import annotations

import asyncio
from time import perf_counter
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.exc import SQLAlchemyError

from app.analytics_context import DEMO_CONNECTION_ID, schema_cache
from app.app_database import ApplicationDatabaseUnavailable
from app.auth import AuthUser, require_user
from app.connection_crypto import DecryptionError, EncryptionConfigurationError
from app.connection_pool import pool_manager
from app.connection_security import ConnectionSecurityError, validate_connection_target
from app.connection_store import (
    ConnectionCreateRequest,
    ConnectionSummary,
    ConnectionTestRequest,
    ConnectionTestResponse,
    ConnectionUpdateRequest,
    create_connection,
    delete_connection,
    get_connection_summary,
    get_connection_with_secret,
    list_connections,
    record_connection_status,
    update_connection,
)
from app.conversation_context import conversation_store
from app.observability import record_connection_test
from app.query_plan_cache import query_plan_cache

router = APIRouter(prefix="/api/v1/connections", tags=["connections"])


def _demo_summary() -> ConnectionSummary:
    return ConnectionSummary(
        id=DEMO_CONNECTION_ID,
        name="Chinook Demo",
        db_type="sqlite",
        host=None,
        port=None,
        database_name="chinook",
        username=None,
        tls_mode=None,
        allowed_schemas=[],
        allowed_tables=[],
        credential_version=0,
        last_status="connected",
        last_tested_at=None,
        is_demo=True,
    )


def _parse_id(connection_id: str) -> UUID:
    try:
        return UUID(connection_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail="Connection not found") from exc


def _security_http_error(exc: ConnectionSecurityError) -> HTTPException:
    return HTTPException(
        status_code=400, detail={"code": exc.code, "message": str(exc)}
    )


@router.get("", response_model=list[ConnectionSummary])
def list_user_connections(
    user: AuthUser = Depends(require_user),
) -> list[ConnectionSummary]:
    demo = _demo_summary()
    try:
        owned = list_connections(user.id)
    except ApplicationDatabaseUnavailable:
        # Keep Chinook demo selectable even if the optional app-DB migration is pending.
        return [demo]
    return [demo, *owned]


@router.get("/{connection_id}", response_model=ConnectionSummary)
def get_user_connection(
    connection_id: str, user: AuthUser = Depends(require_user)
) -> ConnectionSummary:
    if connection_id == DEMO_CONNECTION_ID:
        return _demo_summary()
    conn_uuid = _parse_id(connection_id)
    try:
        summary = get_connection_summary(user.id, conn_uuid)
    except ApplicationDatabaseUnavailable as exc:
        raise HTTPException(
            status_code=503, detail="Application database unavailable"
        ) from exc
    if summary is None:
        raise HTTPException(status_code=404, detail="Connection not found")
    return summary


@router.post("/test", response_model=ConnectionTestResponse)
async def test_connection_payload(
    request: ConnectionTestRequest, _user: AuthUser = Depends(require_user)
) -> ConnectionTestResponse:
    started = perf_counter()
    try:
        latency_ms = await asyncio.to_thread(
            pool_manager.test_connection,
            db_type=request.db_type,
            host=request.host,
            port=request.port,
            database_name=request.database_name,
            username=request.username,
            password=request.password,
            tls_mode=request.tls_mode,
        )
        record_connection_test("connected", perf_counter() - started)
        return ConnectionTestResponse(
            ok=True,
            status="connected",
            latency_ms=latency_ms,
            message="Connection succeeded.",
        )
    except ConnectionSecurityError as exc:
        record_connection_test("blocked", perf_counter() - started)
        raise _security_http_error(exc) from exc
    except (SQLAlchemyError, OSError):
        record_connection_test("failed", perf_counter() - started)
        return ConnectionTestResponse(
            ok=False,
            status="failed",
            latency_ms=None,
            message="Could not connect. Verify host, port, TLS mode, and credentials.",
        )


@router.post("", response_model=ConnectionSummary, status_code=201)
def create_user_connection(
    request: ConnectionCreateRequest, user: AuthUser = Depends(require_user)
) -> ConnectionSummary:
    try:
        validate_connection_target(
            db_type=request.db_type,
            host=request.host,
            port=request.port,
            database_name=request.database_name,
            tls_mode=request.tls_mode,
        )
        return create_connection(user.id, request)
    except ConnectionSecurityError as exc:
        raise _security_http_error(exc) from exc
    except EncryptionConfigurationError as exc:
        raise HTTPException(
            status_code=503, detail="Connection encryption is not configured"
        ) from exc
    except ApplicationDatabaseUnavailable as exc:
        raise HTTPException(
            status_code=503, detail="Application database unavailable"
        ) from exc


@router.post("/{connection_id}/test", response_model=ConnectionTestResponse)
async def test_saved_connection(
    connection_id: str, user: AuthUser = Depends(require_user)
) -> ConnectionTestResponse:
    if connection_id == DEMO_CONNECTION_ID:
        return ConnectionTestResponse(
            ok=True,
            status="connected",
            latency_ms=0.0,
            message="Chinook demo database is available.",
        )
    conn_uuid = _parse_id(connection_id)
    try:
        secret = get_connection_with_secret(user.id, conn_uuid)
    except DecryptionError as exc:
        raise HTTPException(
            status_code=503, detail="Stored credentials could not be decrypted"
        ) from exc
    except EncryptionConfigurationError as exc:
        raise HTTPException(
            status_code=503, detail="Connection encryption is not configured"
        ) from exc
    except ApplicationDatabaseUnavailable as exc:
        raise HTTPException(
            status_code=503, detail="Application database unavailable"
        ) from exc
    if secret is None:
        raise HTTPException(status_code=404, detail="Connection not found")
    started = perf_counter()
    try:
        latency_ms = await asyncio.to_thread(
            pool_manager.test_connection,
            db_type=secret.db_type,
            host=secret.host,
            port=secret.port,
            database_name=secret.database_name,
            username=secret.username,
            password=secret.password,
            tls_mode=secret.tls_mode,
        )
        record_connection_status(user.id, conn_uuid, "connected")
        record_connection_test("connected", perf_counter() - started)
        return ConnectionTestResponse(
            ok=True,
            status="connected",
            latency_ms=latency_ms,
            message="Connection succeeded.",
        )
    except ConnectionSecurityError as exc:
        record_connection_status(user.id, conn_uuid, "failed")
        record_connection_test("blocked", perf_counter() - started)
        raise _security_http_error(exc) from exc
    except (SQLAlchemyError, OSError):
        record_connection_status(user.id, conn_uuid, "failed")
        record_connection_test("failed", perf_counter() - started)
        return ConnectionTestResponse(
            ok=False,
            status="failed",
            latency_ms=None,
            message="Could not connect. Verify host, port, TLS mode, and credentials.",
        )


@router.patch("/{connection_id}", response_model=ConnectionSummary)
def update_user_connection(
    connection_id: str,
    request: ConnectionUpdateRequest,
    user: AuthUser = Depends(require_user),
) -> ConnectionSummary:
    if connection_id == DEMO_CONNECTION_ID:
        raise HTTPException(
            status_code=400, detail="The Chinook demo connection cannot be modified"
        )
    conn_uuid = _parse_id(connection_id)
    try:
        existing = get_connection_summary(user.id, conn_uuid)
        if existing is None:
            raise HTTPException(status_code=404, detail="Connection not found")
        if any(
            val is not None
            for val in (
                request.host,
                request.port,
                request.database_name,
                request.tls_mode,
            )
        ):
            validate_connection_target(
                db_type=existing.db_type,
                host=request.host
                if request.host is not None
                else (existing.host or ""),
                port=request.port
                if request.port is not None
                else (existing.port or 5432),
                database_name=(
                    request.database_name
                    if request.database_name is not None
                    else existing.database_name
                ),
                tls_mode=(
                    request.tls_mode
                    if request.tls_mode is not None
                    else (existing.tls_mode or "require")
                ),
            )
        updated = update_connection(user.id, conn_uuid, request)
        if updated is None:
            raise HTTPException(status_code=404, detail="Connection not found")
        # Retire stale pools, cached schemas, query plans, and conversation context.
        pool_manager.dispose_connection(user.id, conn_uuid)
        schema_cache.invalidate(user.id, conn_uuid)
        query_plan_cache.invalidate(user.id, conn_uuid)
        conversation_store.invalidate_connection(user.id, conn_uuid)
        return updated
    except ConnectionSecurityError as exc:
        raise _security_http_error(exc) from exc
    except DecryptionError as exc:
        raise HTTPException(
            status_code=503, detail="Stored credentials could not be decrypted"
        ) from exc
    except EncryptionConfigurationError as exc:
        raise HTTPException(
            status_code=503, detail="Connection encryption is not configured"
        ) from exc
    except ApplicationDatabaseUnavailable as exc:
        raise HTTPException(
            status_code=503, detail="Application database unavailable"
        ) from exc


@router.delete("/{connection_id}", status_code=204)
def delete_user_connection(
    connection_id: str, user: AuthUser = Depends(require_user)
) -> Response:
    if connection_id == DEMO_CONNECTION_ID:
        raise HTTPException(
            status_code=400, detail="The Chinook demo connection cannot be deleted"
        )
    conn_uuid = _parse_id(connection_id)
    try:
        removed = delete_connection(user.id, conn_uuid)
    except ApplicationDatabaseUnavailable as exc:
        raise HTTPException(
            status_code=503, detail="Application database unavailable"
        ) from exc
    if not removed:
        raise HTTPException(status_code=404, detail="Connection not found")
    pool_manager.dispose_connection(user.id, conn_uuid)
    schema_cache.invalidate(user.id, conn_uuid)
    query_plan_cache.invalidate(user.id, conn_uuid)
    conversation_store.invalidate_connection(user.id, conn_uuid)
    return Response(status_code=204)
