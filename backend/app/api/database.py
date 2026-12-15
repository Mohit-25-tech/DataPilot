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
)
from app.schema_service import SchemaService

router = APIRouter(prefix="/api/v1/database", tags=["database"])
Result = TypeVar("Result")


def _inspect(operation: Callable[[SchemaService], Result]) -> Result:
    try:
        return operation(SchemaService(get_engine()))
    except (DatabaseConfigurationError, SQLAlchemyError, OSError, ImportError) as exc:
        raise HTTPException(status_code=503, detail="Database unavailable") from exc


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
    return _inspect(lambda service: service.schema())


@router.get("/tables", response_model=TablesResponse)
def database_tables() -> TablesResponse:
    return _inspect(lambda service: service.tables())


@router.get("/tables/{table_name}", response_model=TableInfo)
def database_table(table_name: str) -> TableInfo:
    result = _inspect(lambda service: service.table(table_name))
    if result is None:
        raise HTTPException(status_code=404, detail="Table not found")
    return result
