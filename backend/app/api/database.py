"""Read-only, versioned database discovery endpoints."""

from collections.abc import Callable
from typing import TypeVar

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

from app.analytics_context import (
    AnalyticsContext,
    ConnectionNotFoundError,
    demo_context,
    resolve_analytics_context,
)
from app.app_database import ApplicationDatabaseUnavailable
from app.auth import AuthUser, require_user
from app.connection_crypto import DecryptionError, EncryptionConfigurationError
from app.connection_security import ConnectionSecurityError
from app.database import (
    DatabaseConfigurationError,
    database_is_available,
    get_engine,
)
from app.database_schemas import (
    DatabaseHealth,
    SchemaResponse,
    TableInfo,
    TablesResponse,
    TableSummary,
)
from app.schema_access import filter_schema
from app.schema_service import SchemaService
from app.sql_policy import policy_for_schema

router = APIRouter(prefix="/api/v1/database", tags=["database"])
Result = TypeVar("Result")


def _context(user: AuthUser, connection_id: str | None) -> AnalyticsContext:
    if not connection_id or connection_id == "demo":
        # Reuse module-level get_engine so existing test monkeypatches keep working.
        return demo_context(engine_factory=get_engine)
    try:
        return resolve_analytics_context(user.id, connection_id)
    except ConnectionNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Connection not found") from exc
    except ConnectionSecurityError as exc:
        raise HTTPException(
            status_code=400, detail={"code": exc.code, "message": str(exc)}
        ) from exc
    except (
        ApplicationDatabaseUnavailable,
        DecryptionError,
        EncryptionConfigurationError,
        DatabaseConfigurationError,
    ) as exc:
        raise HTTPException(status_code=503, detail="Database unavailable") from exc


def _inspect(
    operation: Callable[[SchemaService], Result],
    context: AnalyticsContext | None = None,
) -> Result:
    try:
        if context is not None and not context.is_demo:
            return operation(
                SchemaService(
                    context.engine_factory(), allowed_schemas=context.allowed_schemas
                )
            )
        return operation(SchemaService(get_engine()))
    except (
        DatabaseConfigurationError,
        ConnectionSecurityError,
        SQLAlchemyError,
        OSError,
        ImportError,
    ) as exc:
        raise HTTPException(status_code=503, detail="Database unavailable") from exc


def _visible_schema(context: AnalyticsContext | None = None) -> SchemaResponse:
    if context is not None and not context.is_demo:
        try:
            schema = context.load_schema()
        except (
            DatabaseConfigurationError,
            ConnectionSecurityError,
            SQLAlchemyError,
            OSError,
            ImportError,
        ) as exc:
            raise HTTPException(status_code=503, detail="Database unavailable") from exc
        return filter_schema(schema, context.policy(schema))
    schema = _inspect(lambda service: service.schema())
    return filter_schema(schema, policy_for_schema(schema))


@router.get("/health", response_model=DatabaseHealth)
def database_health(
    connection_id: str | None = Query(default=None, max_length=64),
    user: AuthUser = Depends(require_user),
) -> DatabaseHealth | JSONResponse:
    try:
        context = _context(user, connection_id)
        engine = context.engine_factory()
        available = database_is_available(engine)
        database_type = engine.dialect.name
    except (
        HTTPException,
        DatabaseConfigurationError,
        ConnectionSecurityError,
        SQLAlchemyError,
        OSError,
        ImportError,
    ) as exc:
        if isinstance(exc, HTTPException) and exc.status_code == 404:
            raise
        available = False
        database_type = None

    health = DatabaseHealth(
        status="connected" if available else "unavailable",
        database_type=database_type,
        available=available,
    )
    if not available:
        return JSONResponse(status_code=503, content=health.model_dump())
    return health


@router.get("/schema", response_model=SchemaResponse)
def database_schema(
    connection_id: str | None = Query(default=None, max_length=64),
    user: AuthUser = Depends(require_user),
) -> SchemaResponse:
    return _visible_schema(_context(user, connection_id))


@router.get("/tables", response_model=TablesResponse)
def database_tables(
    connection_id: str | None = Query(default=None, max_length=64),
    user: AuthUser = Depends(require_user),
) -> TablesResponse:
    schema = _visible_schema(_context(user, connection_id))
    return TablesResponse(
        database=schema.database,
        tables=[
            TableSummary(
                name=table.name,
                column_count=table.column_count,
                row_count=None,
            )
            for table in schema.tables
        ],
    )


@router.get("/tables/{table_name}", response_model=TableInfo)
def database_table(
    table_name: str,
    connection_id: str | None = Query(default=None, max_length=64),
    user: AuthUser = Depends(require_user),
) -> TableInfo:
    if (
        not table_name
        or len(table_name) > 128
        or any(ord(char) < 32 for char in table_name)
    ):
        raise HTTPException(status_code=404, detail="Table not found")
    for table in _visible_schema(_context(user, connection_id)).tables:
        if table.name.casefold() == table_name.casefold():
            return table
    raise HTTPException(status_code=404, detail="Table not found")
