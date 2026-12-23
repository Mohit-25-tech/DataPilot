"""Authenticated, owner-scoped personal workspace endpoints."""

from __future__ import annotations

import asyncio
from datetime import datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel

from app.analytics_context import (
    ConnectionNotFoundError,
    resolve_analytics_context,
)
from app.app_database import ApplicationDatabaseUnavailable
from app.auth import AuthUser, require_user
from app.connection_crypto import DecryptionError, EncryptionConfigurationError
from app.connection_security import ConnectionSecurityError
from app.database import DatabaseConfigurationError, get_engine
from app.query_execution import (
    ExecutionFailure,
    GuardrailRejected,
    QueryExecutionService,
)
from app.schema_service import SchemaService
from app.security_schemas import QueryRows, ValidationResult
from app.workspace_store import (
    DashboardCreate,
    DashboardDetail,
    DashboardItemAdd,
    DashboardItemReorder,
    DashboardRecord,
    DashboardUpdate,
    QueryHistoryPage,
    SavedQueryCreate,
    SavedQueryRecord,
    SavedQueryUpdate,
    VisualizationCreate,
    VisualizationRecord,
    VisualizationUpdate,
    add_dashboard_item,
    clear_query_history,
    create_dashboard,
    create_saved_query,
    create_visualization,
    delete_dashboard,
    delete_query_history_item,
    delete_saved_query,
    delete_visualization,
    get_dashboard_detail,
    get_saved_query,
    list_dashboards,
    list_query_history,
    list_saved_queries,
    list_visualizations,
    record_query_history,
    remove_dashboard_item,
    reorder_dashboard_items,
    update_dashboard,
    update_saved_query,
    update_visualization,
)

router = APIRouter(prefix="/api/v1/workspace", tags=["workspace"])
_MAX_DASHBOARD_CONCURRENCY = 2
_MAX_DASHBOARD_ITEMS_REFRESH = 20


class SavedQueryExecuteResponse(BaseModel):
    saved_query_id: str
    connection_id: str
    status: str
    sql: str
    validation: ValidationResult | None = None
    result: QueryRows | None = None
    execution_latency_ms: float | None = None
    error_code: str | None = None
    error_message: str | None = None


class DashboardItemRefreshResult(BaseModel):
    item_id: str
    visualization_id: str
    status: str
    result: QueryRows | None = None
    execution_latency_ms: float | None = None
    error_code: str | None = None
    error_message: str | None = None


class DashboardRefreshResponse(BaseModel):
    dashboard_id: str
    items: list[DashboardItemRefreshResult]


def _parse_uuid(raw: str, label: str = "Resource") -> UUID:
    try:
        return UUID(raw)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=f"{label} not found") from exc


def _db_unavailable(exc: Exception) -> HTTPException:
    return HTTPException(status_code=503, detail="Application database unavailable")


def _execute_guarded_sql(
    owner_id: UUID, *, connection_id: str, sql_text: str, request_id: str
) -> tuple[ValidationResult, QueryRows, float, str]:
    context = resolve_analytics_context(owner_id, connection_id)
    if context.is_demo:
        executor = QueryExecutionService(
            database_url=context.sqlite_database_url,
            schema_loader=lambda: SchemaService(get_engine()).schema(),
        )
    else:
        executor = QueryExecutionService(
            database_url=None,
            schema_loader=context.load_schema,
            policy_factory=context.policy,
            engine_factory=context.engine_factory,
        )
    validation, rows, latency_ms = executor.execute(sql_text, request_id=request_id)
    return validation, rows, latency_ms, context.display_name


# --- Query History ---


@router.get("/history", response_model=QueryHistoryPage)
def get_history(
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    q: str | None = Query(default=None, max_length=120),
    connection_id: str | None = Query(default=None, max_length=64),
    status: str | None = Query(default=None, max_length=32),
    date_from: datetime | None = Query(default=None),
    date_to: datetime | None = Query(default=None),
    user: AuthUser = Depends(require_user),
) -> QueryHistoryPage:
    try:
        return list_query_history(
            user.id,
            limit=limit,
            offset=offset,
            q=q,
            connection_id=connection_id,
            status=status,
            date_from=date_from,
            date_to=date_to,
        )
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc


@router.delete("/history/{item_id}", status_code=204)
def remove_history_item(
    item_id: str, user: AuthUser = Depends(require_user)
) -> Response:
    uid = _parse_uuid(item_id, "History item")
    try:
        removed = delete_query_history_item(user.id, uid)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    if not removed:
        raise HTTPException(status_code=404, detail="History item not found")
    return Response(status_code=204)


@router.delete("/history", status_code=204)
def clear_history(user: AuthUser = Depends(require_user)) -> Response:
    try:
        clear_query_history(user.id)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    return Response(status_code=204)


# --- Saved Queries ---


@router.get("/saved-queries", response_model=list[SavedQueryRecord])
def get_saved_queries(
    user: AuthUser = Depends(require_user),
) -> list[SavedQueryRecord]:
    try:
        return list_saved_queries(user.id)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc


@router.get("/saved-queries/{query_id}", response_model=SavedQueryRecord)
def get_one_saved_query(
    query_id: str, user: AuthUser = Depends(require_user)
) -> SavedQueryRecord:
    uid = _parse_uuid(query_id, "Saved query")
    try:
        record = get_saved_query(user.id, uid)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    if record is None:
        raise HTTPException(status_code=404, detail="Saved query not found")
    return record


@router.post("/saved-queries", response_model=SavedQueryRecord, status_code=201)
def create_one_saved_query(
    request: SavedQueryCreate, user: AuthUser = Depends(require_user)
) -> SavedQueryRecord:
    try:
        return create_saved_query(user.id, request)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc


@router.patch("/saved-queries/{query_id}", response_model=SavedQueryRecord)
def update_one_saved_query(
    query_id: str,
    request: SavedQueryUpdate,
    user: AuthUser = Depends(require_user),
) -> SavedQueryRecord:
    uid = _parse_uuid(query_id, "Saved query")
    try:
        record = update_saved_query(user.id, uid, request)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    if record is None:
        raise HTTPException(status_code=404, detail="Saved query not found")
    return record


@router.delete("/saved-queries/{query_id}", status_code=204)
def delete_one_saved_query(
    query_id: str, user: AuthUser = Depends(require_user)
) -> Response:
    uid = _parse_uuid(query_id, "Saved query")
    try:
        removed = delete_saved_query(user.id, uid)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    if not removed:
        raise HTTPException(status_code=404, detail="Saved query not found")
    return Response(status_code=204)


@router.post(
    "/saved-queries/{query_id}/execute", response_model=SavedQueryExecuteResponse
)
async def execute_saved_query(
    query_id: str, user: AuthUser = Depends(require_user)
) -> SavedQueryExecuteResponse:
    """Re-validate saved SQL against current guardrails & ownership before executing."""
    uid = _parse_uuid(query_id, "Saved query")
    try:
        record = get_saved_query(user.id, uid)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    if record is None:
        raise HTTPException(status_code=404, detail="Saved query not found")
    if not record.sql_text or not record.sql_text.strip():
        raise HTTPException(status_code=400, detail="Saved query has no SQL to execute")
    req_id = str(uuid4())
    try:
        validation, rows, latency_ms, conn_name = await asyncio.to_thread(
            _execute_guarded_sql,
            user.id,
            connection_id=record.connection_id,
            sql_text=record.sql_text,
            request_id=req_id,
        )
        try:
            record_query_history(
                owner_id=user.id,
                question=record.question,
                sql_text=record.sql_text,
                connection_id=record.connection_id,
                connection_name=conn_name,
                status="completed",
                duration_ms=latency_ms,
                row_count=rows.returned_row_count,
                error_category=None,
            )
        except ApplicationDatabaseUnavailable:
            pass
        return SavedQueryExecuteResponse(
            saved_query_id=record.id,
            connection_id=record.connection_id,
            status="completed",
            sql=record.sql_text,
            validation=validation,
            result=rows,
            execution_latency_ms=latency_ms,
        )
    except GuardrailRejected as exc:
        return SavedQueryExecuteResponse(
            saved_query_id=record.id,
            connection_id=record.connection_id,
            status="rejected",
            sql=record.sql_text,
            validation=exc.validation,
            error_code=exc.validation.violations[0].code
            if exc.validation.violations
            else "POLICY_REJECTED",
            error_message="Saved SQL was blocked by current security guardrails.",
        )
    except ConnectionNotFoundError:
        return SavedQueryExecuteResponse(
            saved_query_id=record.id,
            connection_id=record.connection_id,
            status="connection_unavailable",
            sql=record.sql_text,
            error_code="CONNECTION_NOT_FOUND",
            error_message=(
                "The analytics connection no longer exists or is unauthorized."
            ),
        )
    except (
        ExecutionFailure,
        ConnectionSecurityError,
        DecryptionError,
        EncryptionConfigurationError,
        DatabaseConfigurationError,
    ) as exc:
        return SavedQueryExecuteResponse(
            saved_query_id=record.id,
            connection_id=record.connection_id,
            status="failed",
            sql=record.sql_text,
            error_code=getattr(exc, "code", "EXECUTION_FAILED"),
            error_message="Saved query could not be executed safely.",
        )


# --- Visualizations ---


@router.get("/visualizations", response_model=list[VisualizationRecord])
def get_visualizations(
    user: AuthUser = Depends(require_user),
) -> list[VisualizationRecord]:
    try:
        return list_visualizations(user.id)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc


@router.post("/visualizations", response_model=VisualizationRecord, status_code=201)
def create_one_visualization(
    request: VisualizationCreate, user: AuthUser = Depends(require_user)
) -> VisualizationRecord:
    try:
        return create_visualization(user.id, request)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc


@router.patch("/visualizations/{viz_id}", response_model=VisualizationRecord)
def update_one_visualization(
    viz_id: str,
    request: VisualizationUpdate,
    user: AuthUser = Depends(require_user),
) -> VisualizationRecord:
    uid = _parse_uuid(viz_id, "Visualization")
    try:
        record = update_visualization(user.id, uid, request)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    if record is None:
        raise HTTPException(status_code=404, detail="Visualization not found")
    return record


@router.delete("/visualizations/{viz_id}", status_code=204)
def delete_one_visualization(
    viz_id: str, user: AuthUser = Depends(require_user)
) -> Response:
    uid = _parse_uuid(viz_id, "Visualization")
    try:
        removed = delete_visualization(user.id, uid)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    if not removed:
        raise HTTPException(status_code=404, detail="Visualization not found")
    return Response(status_code=204)


# --- Dashboards ---


@router.get("/dashboards", response_model=list[DashboardRecord])
def get_dashboards(user: AuthUser = Depends(require_user)) -> list[DashboardRecord]:
    try:
        return list_dashboards(user.id)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc


@router.post("/dashboards", response_model=DashboardRecord, status_code=201)
def create_one_dashboard(
    request: DashboardCreate, user: AuthUser = Depends(require_user)
) -> DashboardRecord:
    try:
        return create_dashboard(user.id, request)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc


@router.get("/dashboards/{dashboard_id}", response_model=DashboardDetail)
def get_one_dashboard(
    dashboard_id: str, user: AuthUser = Depends(require_user)
) -> DashboardDetail:
    uid = _parse_uuid(dashboard_id, "Dashboard")
    try:
        detail = get_dashboard_detail(user.id, uid)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    if detail is None:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    return detail


@router.patch("/dashboards/{dashboard_id}", response_model=DashboardRecord)
def update_one_dashboard(
    dashboard_id: str,
    request: DashboardUpdate,
    user: AuthUser = Depends(require_user),
) -> DashboardRecord:
    uid = _parse_uuid(dashboard_id, "Dashboard")
    try:
        record = update_dashboard(user.id, uid, request)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    if record is None:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    return record


@router.delete("/dashboards/{dashboard_id}", status_code=204)
def delete_one_dashboard(
    dashboard_id: str, user: AuthUser = Depends(require_user)
) -> Response:
    uid = _parse_uuid(dashboard_id, "Dashboard")
    try:
        removed = delete_dashboard(user.id, uid)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    if not removed:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    return Response(status_code=204)


@router.post("/dashboards/{dashboard_id}/items", response_model=DashboardDetail)
def add_item_to_dashboard(
    dashboard_id: str,
    request: DashboardItemAdd,
    user: AuthUser = Depends(require_user),
) -> DashboardDetail:
    uid = _parse_uuid(dashboard_id, "Dashboard")
    try:
        return add_dashboard_item(user.id, uid, request)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc


@router.patch(
    "/dashboards/{dashboard_id}/items/reorder", response_model=DashboardDetail
)
def reorder_items(
    dashboard_id: str,
    request: DashboardItemReorder,
    user: AuthUser = Depends(require_user),
) -> DashboardDetail:
    uid = _parse_uuid(dashboard_id, "Dashboard")
    try:
        detail = reorder_dashboard_items(user.id, uid, request.item_ids)
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    if detail is None:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    return detail


@router.delete("/dashboards/{dashboard_id}/items/{item_id}", status_code=204)
def delete_dashboard_item(
    dashboard_id: str, item_id: str, user: AuthUser = Depends(require_user)
) -> Response:
    dash_uid = _parse_uuid(dashboard_id, "Dashboard")
    item_uid = _parse_uuid(item_id, "Dashboard item")
    try:
        removed = remove_dashboard_item(user.id, dash_uid, item_uid)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    if not removed:
        raise HTTPException(status_code=404, detail="Dashboard item not found")
    return Response(status_code=204)


@router.post(
    "/dashboards/{dashboard_id}/refresh", response_model=DashboardRefreshResponse
)
async def refresh_dashboard(
    dashboard_id: str, user: AuthUser = Depends(require_user)
) -> DashboardRefreshResponse:
    """Re-execute dashboard visualizations with bounded concurrency and guardrails."""
    uid = _parse_uuid(dashboard_id, "Dashboard")
    try:
        detail = get_dashboard_detail(user.id, uid)
    except ApplicationDatabaseUnavailable as exc:
        raise _db_unavailable(exc) from exc
    if detail is None:
        raise HTTPException(status_code=404, detail="Dashboard not found")
    semaphore = asyncio.Semaphore(_MAX_DASHBOARD_CONCURRENCY)

    async def _run_item(item) -> DashboardItemRefreshResult:
        if not item.sql_text or not item.sql_text.strip():
            return DashboardItemRefreshResult(
                item_id=item.id,
                visualization_id=item.visualization_id,
                status="failed",
                error_code="NO_SQL",
                error_message="Visualization query has no SQL to run.",
            )
        async with semaphore:
            try:
                _val, rows, latency_ms, _name = await asyncio.to_thread(
                    _execute_guarded_sql,
                    user.id,
                    connection_id=item.connection_id,
                    sql_text=item.sql_text,
                    request_id=str(uuid4()),
                )
                return DashboardItemRefreshResult(
                    item_id=item.id,
                    visualization_id=item.visualization_id,
                    status="completed",
                    result=rows,
                    execution_latency_ms=latency_ms,
                )
            except GuardrailRejected as exc:
                return DashboardItemRefreshResult(
                    item_id=item.id,
                    visualization_id=item.visualization_id,
                    status="rejected",
                    error_code=exc.validation.violations[0].code
                    if exc.validation.violations
                    else "POLICY_REJECTED",
                    error_message="Blocked by current security guardrails.",
                )
            except ConnectionNotFoundError:
                return DashboardItemRefreshResult(
                    item_id=item.id,
                    visualization_id=item.visualization_id,
                    status="connection_unavailable",
                    error_code="CONNECTION_NOT_FOUND",
                    error_message="Connection was deleted or is unauthorized.",
                )
            except (
                ExecutionFailure,
                ConnectionSecurityError,
                DecryptionError,
                EncryptionConfigurationError,
                DatabaseConfigurationError,
            ) as exc:
                return DashboardItemRefreshResult(
                    item_id=item.id,
                    visualization_id=item.visualization_id,
                    status="failed",
                    error_code=getattr(exc, "code", "EXECUTION_FAILED"),
                    error_message="Query could not be executed safely.",
                )

    results = await asyncio.gather(
        *[_run_item(item) for item in detail.items[:_MAX_DASHBOARD_ITEMS_REFRESH]]
    )
    return DashboardRefreshResponse(dashboard_id=detail.id, items=list(results))
