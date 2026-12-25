"""Local stdio MCP server backed by DataPilot's existing secured services."""

import asyncio
import logging
import os
from collections.abc import Awaitable, Callable
from contextlib import contextmanager
from contextvars import ContextVar
from time import perf_counter
from typing import TypeVar
from uuid import UUID, uuid4

from mcp.server import MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import BaseModel, ValidationError
from sqlalchemy.exc import SQLAlchemyError

from app.analytics_context import (
    AnalyticsContext,
    ConnectionNotFoundError,
    demo_context,
    resolve_analytics_context,
)
from app.analytics_service import SchemaUnavailable, get_analytics_service, validate_sql
from app.app_database import ApplicationDatabaseUnavailable
from app.connection_crypto import DecryptionError, EncryptionConfigurationError
from app.connection_security import ConnectionSecurityError
from app.core.config import settings
from app.database import DatabaseConfigurationError, get_engine
from app.database_schemas import (
    SchemaResponse,
    TableInfo,
    TablesResponse,
    TableSummary,
)
from app.llm import GenerationFailure
from app.mcp_server.schemas import GeneratedSQLResult, SafeQueryResult
from app.query_execution import (
    ExecutionFailure,
    GuardrailRejected,
    QueryExecutionService,
    get_last_db_acquire_ms,
)
from app.query_schemas import QueryGenerationRequest
from app.schema_access import filter_schema
from app.security_schemas import (
    AnalyticsResponse,
    SqlValidationRequest,
    ValidationResult,
)
from app.sql_policy import policy_for_schema
from app.text_to_sql_service import get_text_to_sql_service

logger = logging.getLogger(__name__)
mcp = MCPServer(
    "DataPilot",
    version="0.1.0",
    instructions="Use approved analytics datasets and guarded read-only tools.",
)

Result = TypeVar("Result", bound=BaseModel)
_SCHEMA_MAX_BYTES = 65536


class ToolFailure(Exception):
    def __init__(self, code: str) -> None:
        self.code = code
        super().__init__(code)


# Per-task request context for safe in-process MCP calls (never global mutable state).
_request_connection_var: ContextVar[tuple[str | None, str | None] | None] = ContextVar(
    "datapilot_request_connection", default=None
)
_request_context_var: ContextVar[AnalyticsContext | None] = ContextVar(
    "datapilot_request_context", default=None
)


@contextmanager
def connection_scope(
    connection_id: str | None,
    owner_id: str | None,
    context: AnalyticsContext | None = None,
):
    token = _request_connection_var.set((connection_id, owner_id))
    ctx_token = _request_context_var.set(context)
    try:
        yield
    finally:
        _request_context_var.reset(ctx_token)
        _request_connection_var.reset(token)


def _active_context() -> AnalyticsContext | None:
    scoped = _request_connection_var.get()
    pinned = _request_context_var.get()
    if scoped is not None:
        connection_id, owner_raw = scoped
    else:
        connection_id = os.environ.get("DATAPILOT_CONNECTION_ID")
        owner_raw = os.environ.get("DATAPILOT_OWNER_ID")
    if not connection_id or connection_id == "demo":
        return None
    if not owner_raw:
        raise ToolFailure("CONNECTION_NOT_AVAILABLE")
    # Reuse the immutable, owner-verified AnalyticsContext for this in-process request
    # instead of repeating app-DB lookup, decryption, and DNS validation per tool call.
    if (
        pinned is not None
        and not pinned.is_demo
        and pinned.connection_id == connection_id
        and str(pinned.owner_id) == owner_raw
    ):
        return pinned
    try:
        owner_id = UUID(owner_raw)
    except ValueError as exc:
        raise ToolFailure("CONNECTION_NOT_AVAILABLE") from exc
    return resolve_analytics_context(owner_id, connection_id)


def _demo_schema_loader() -> SchemaResponse:
    return demo_context(engine_factory=get_engine).load_schema()


def _filtered_schema() -> SchemaResponse:
    context = _active_context()
    if context is not None:
        schema = context.load_schema()
        return filter_schema(schema, context.policy(schema))
    schema = _demo_schema_loader()
    return filter_schema(schema, policy_for_schema(schema))


def _bounded(result: Result) -> Result:
    if len(result.model_dump_json().encode("utf-8")) > min(
        _SCHEMA_MAX_BYTES, settings.query_max_result_bytes
    ):
        raise ToolFailure("OUTPUT_LIMIT_EXCEEDED")
    return result


def _failure_code(exc: Exception) -> str:
    if isinstance(exc, ToolFailure):
        return exc.code
    if isinstance(exc, ValidationError):
        return "INVALID_ARGUMENT"
    if isinstance(exc, GuardrailRejected):
        return "POLICY_REJECTED:" + exc.validation.violations[0].code
    if isinstance(exc, ExecutionFailure):
        return exc.code
    if isinstance(exc, GenerationFailure):
        if exc.category == "timeout":
            return "PROVIDER_TIMEOUT"
        if exc.category == "database_unavailable":
            return "DATABASE_UNAVAILABLE"
        return "LLM_" + exc.category.upper()
    if isinstance(
        exc,
        (
            ConnectionNotFoundError,
            ConnectionSecurityError,
            DecryptionError,
            EncryptionConfigurationError,
            ApplicationDatabaseUnavailable,
            SchemaUnavailable,
            DatabaseConfigurationError,
            SQLAlchemyError,
            OSError,
            ImportError,
        ),
    ):
        return "DATABASE_UNAVAILABLE"
    return "INTERNAL_ERROR"


async def _invoke(name: str, operation: Callable[[], Awaitable[Result]]) -> Result:
    request_id = str(uuid4())
    started = perf_counter()
    from app.observability import span

    with span("mcp.server_tool") as observation:
        if observation:
            observation.set_attribute("mcp.tool.name", name)
        try:
            result = await operation()
        except Exception as exc:
            if observation:
                observation.set_attribute("mcp.tool.status", "failed")
                observation.set_attribute("mcp.tool.error_code", _failure_code(exc))
            code = _failure_code(exc)
            logger.warning(
                "mcp_tool request_id=%s tool=%s outcome=failed "
                "code=%s duration_ms=%.2f",
                request_id,
                name,
                code,
                (perf_counter() - started) * 1000,
            )
            raise ToolError(code) from None
        if observation:
            observation.set_attribute("mcp.tool.status", "completed")
    reason = None
    if isinstance(result, ValidationResult) and result.violations:
        reason = result.violations[0].code
    elif (
        isinstance(result, AnalyticsResponse)
        and result.validation
        and result.validation.violations
    ):
        reason = result.validation.violations[0].code
    rows = None
    truncated = None
    if isinstance(result, SafeQueryResult):
        rows, truncated = result.returned_row_count, result.truncated
    elif isinstance(result, AnalyticsResponse) and result.result:
        rows, truncated = result.result.returned_row_count, result.result.truncated
    logger.info(
        "mcp_tool request_id=%s tool=%s outcome=%s code=%s "
        "duration_ms=%.2f rows=%s truncated=%s",
        getattr(result, "request_id", request_id),
        name,
        getattr(result, "status", "completed"),
        reason,
        (perf_counter() - started) * 1000,
        rows,
        truncated,
    )
    return result


_LOCAL_READ = ToolAnnotations(read_only_hint=True, open_world_hint=False)
_MODEL_READ = ToolAnnotations(read_only_hint=True, open_world_hint=True)


@mcp.tool(annotations=_LOCAL_READ)
async def list_tables() -> TablesResponse:
    """List approved tables and column counts; never run client SQL."""

    async def operation() -> TablesResponse:
        schema = await asyncio.to_thread(_filtered_schema)
        return _bounded(
            TablesResponse(
                database=schema.database,
                tables=[
                    TableSummary(
                        name=table.name, column_count=table.column_count, row_count=None
                    )
                    for table in schema.tables
                ],
            )
        )

    return await _invoke("list_tables", operation)


@mcp.tool(annotations=_LOCAL_READ)
async def get_database_schema() -> SchemaResponse:
    """Return bounded permitted schema metadata; no records or client SQL."""

    async def operation() -> SchemaResponse:
        return _bounded(await asyncio.to_thread(_filtered_schema))

    return await _invoke("get_database_schema", operation)


@mcp.tool(annotations=_LOCAL_READ)
async def get_table_details(table_name: str) -> TableInfo:
    """Return one permitted table's metadata; unavailable names share an error."""

    async def operation() -> TableInfo:
        if (
            not table_name
            or len(table_name) > 128
            or any(ord(char) < 32 for char in table_name)
        ):
            raise ToolFailure("TABLE_NOT_AVAILABLE")
        schema = await asyncio.to_thread(_filtered_schema)
        for table in schema.tables:
            if table.name.casefold() == table_name.casefold():
                return _bounded(table)
        raise ToolFailure("TABLE_NOT_AVAILABLE")

    return await _invoke("get_table_details", operation)


@mcp.tool(annotations=_MODEL_READ)
async def generate_sql(
    question: str, prior_sql: str | None = None
) -> GeneratedSQLResult:
    """Draft SQL from approved schema; output is unvalidated and never executed here."""

    async def operation() -> GeneratedSQLResult:
        request = QueryGenerationRequest(question=question, prior_sql=prior_sql)
        context = _active_context()
        service = (
            get_text_to_sql_service(context)
            if context is not None
            else get_text_to_sql_service()
        )
        generated = await service.generate(request)
        if generated.sql and len(generated.sql) > settings.sql_max_length:
            raise ToolFailure("OUTPUT_LIMIT_EXCEEDED")
        return GeneratedSQLResult.model_validate(generated.model_dump())

    return await _invoke("generate_sql", operation)


@mcp.tool(name="validate_sql", annotations=_LOCAL_READ)
async def validate_sql_tool(sql: str) -> ValidationResult:
    """Validate the complete SQL against current schema and policy; never execute it."""

    async def operation() -> ValidationResult:
        request = SqlValidationRequest(sql=sql)
        context = _active_context()
        return await (
            validate_sql(request.sql, context)
            if context is not None
            else validate_sql(request.sql)
        )

    return await _invoke("validate_sql", operation)


@mcp.tool(annotations=_LOCAL_READ)
async def execute_safe_query(sql: str) -> SafeQueryResult:
    """Validate SQL, then run approved SELECT on read-only SQLite or PostgreSQL."""

    async def operation() -> SafeQueryResult:
        request = SqlValidationRequest(sql=sql)
        request_id = str(uuid4())
        context = _active_context()
        if context is not None:
            executor = QueryExecutionService(
                database_url=None,
                schema_loader=context.load_schema,
                policy_factory=context.policy,
                engine_factory=context.engine_factory,
            )
        else:
            executor = QueryExecutionService(settings.database_url, _demo_schema_loader)

        def run_query():
            result_tuple = executor.execute(request.sql, request_id=request_id)
            return (*result_tuple, get_last_db_acquire_ms())

        validation, rows, execution_ms, db_acquire_ms = await asyncio.to_thread(
            run_query
        )
        return SafeQueryResult(
            **rows.model_dump(),
            request_id=request_id,
            validation=validation,
            execution_latency_ms=execution_ms,
            db_acquire_ms=db_acquire_ms,
        )

    return await _invoke("execute_safe_query", operation)


@mcp.tool(annotations=_MODEL_READ)
async def ask_database(question: str) -> AnalyticsResponse:
    """Generate, validate and execute approved analytical SQL with bounded results."""

    async def operation() -> AnalyticsResponse:
        request = QueryGenerationRequest(question=question)
        context = _active_context()
        service = (
            get_analytics_service(context)
            if context is not None
            else get_analytics_service()
        )
        return await service.ask(request)

    return await _invoke("ask_database", operation)
