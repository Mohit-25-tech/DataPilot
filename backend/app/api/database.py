"""Read-only, versioned database discovery endpoints."""

from collections.abc import Callable
from typing import TypeVar

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse
from sqlalchemy.exc import SQLAlchemyError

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


def _inspect(operation: Callable[[SchemaService], Result]) -> Result:
    try:
        return operation(SchemaService(get_engine()))
    except (DatabaseConfigurationError, SQLAlchemyError, OSError, ImportError) as exc:
        raise HTTPException(status_code=503, detail="Database unavailable") from exc


def _visible_schema() -> SchemaResponse:
    schema = _inspect(lambda service: service.schema())
    return filter_schema(schema, policy_for_schema(schema))


@router.get("/health", response_model=DatabaseHealth)
def database_health() -> DatabaseHealth | JSONResponse:
    try:
        engine = get_engine()
        available = database_is_available(engine)
        database_type = engine.dialect.name
    except (DatabaseConfigurationError, SQLAlchemyError, OSError, ImportError):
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
def database_schema() -> SchemaResponse:
    return _visible_schema()


@router.get("/tables", response_model=TablesResponse)
def database_tables() -> TablesResponse:
    schema = _visible_schema()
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
def database_table(table_name: str) -> TableInfo:
    if (
        not table_name
        or len(table_name) > 128
        or any(ord(char) < 32 for char in table_name)
    ):
        raise HTTPException(status_code=404, detail="Table not found")
    for table in _visible_schema().tables:
        if table.name.casefold() == table_name.casefold():
            return table
    raise HTTPException(status_code=404, detail="Table not found")
