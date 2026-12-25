"""Execute only revalidated SQL through a separate read-only SQLite engine."""

import base64
import json
import logging
import math
import sqlite3
from collections.abc import Callable
from contextvars import ContextVar
from datetime import date, datetime, time
from decimal import Decimal
from pathlib import Path
from time import perf_counter
from uuid import UUID

from sqlalchemy import Engine, create_engine
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.pool import NullPool

from app.database import DatabaseConfigurationError, resolve_database_url
from app.database_schemas import SchemaResponse
from app.security_schemas import QueryRows, ValidationResult
from app.sql_policy import SqlPolicy, policy_for_schema
from app.sql_validator import SqlValidator

logger = logging.getLogger(__name__)

# IEEE-754 float64 / JS Number.MAX_SAFE_INTEGER exact integer boundary.
_MAX_SAFE_FLOAT_INT = (1 << 53) - 1
_last_db_acquire_ms: ContextVar[float | None] = ContextVar(
    "datapilot_last_db_acquire_ms", default=None
)


def get_last_db_acquire_ms() -> float | None:
    """Return the measured DB connection acquisition duration for this execution."""
    return _last_db_acquire_ms.get()


class GuardrailRejected(Exception):
    def __init__(self, validation: ValidationResult) -> None:
        self.validation = validation
        super().__init__("SQL failed security validation")


class ExecutionFailure(Exception):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        super().__init__(message)


def create_readonly_engine(database_url: str) -> Engine:
    try:
        url = resolve_database_url(database_url)
    except DatabaseConfigurationError as exc:
        raise ExecutionFailure("DATABASE_UNAVAILABLE", "Database unavailable") from exc
    if (
        url.get_backend_name() != "sqlite"
        or not url.database
        or url.database == ":memory:"
    ):
        raise ExecutionFailure(
            "UNSUPPORTED_DIALECT", "Secure execution requires a SQLite file"
        )
    uri = Path(url.database).as_uri() + "?mode=ro"
    return create_engine(
        "sqlite://",
        creator=lambda: sqlite3.connect(uri, uri=True, check_same_thread=False),
        poolclass=NullPool,
    )


def _json_value(value: object) -> object:
    if isinstance(value, bytes):
        return {"base64": base64.b64encode(value).decode("ascii")}
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, (date, datetime, time)):
        return value.isoformat()
    if isinstance(value, Decimal):
        if not value.is_finite() or abs(value) > _MAX_SAFE_FLOAT_INT:
            return str(value)
        try:
            num = float(value)
        except (OverflowError, ValueError):
            return str(value)
        return num if math.isfinite(num) else str(value)
    if isinstance(value, float) and not math.isfinite(value):
        raise ExecutionFailure(
            "RESULT_TYPE_UNSUPPORTED", "Result contains a non-finite number"
        )
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    raise ExecutionFailure(
        "RESULT_TYPE_UNSUPPORTED", "Result contains an unsupported value"
    )


def _collect_bounded_rows(
    cursor, policy: SqlPolicy
) -> tuple[list[str], list[list], bool]:
    columns = list(cursor.keys())
    rows: list[list] = []
    size = len(
        json.dumps(
            {
                "columns": columns,
                "rows": [],
                "returned_row_count": policy.max_rows,
                "truncated": False,
            },
            ensure_ascii=False,
        ).encode("utf-8")
    )
    if size > policy.max_result_bytes:
        raise ExecutionFailure(
            "RESULT_LIMIT_EXCEEDED",
            "Serialized result exceeds the size limit",
        )
    truncated = False
    for index in range(policy.max_rows + 1):
        record = cursor.fetchone()
        if record is None:
            break
        if index == policy.max_rows:
            truncated = True
            break
        row = [_json_value(value) for value in record]
        size += len(json.dumps(row, ensure_ascii=False).encode("utf-8")) + (
            2 if rows else 0
        )
        if size > policy.max_result_bytes:
            raise ExecutionFailure(
                "RESULT_LIMIT_EXCEEDED",
                "Serialized result exceeds the size limit",
            )
        rows.append(row)
    return columns, rows, truncated


def _execute_postgres(
    engine_factory: Callable[[], Engine],
    sql: str,
    policy: SqlPolicy,
    *,
    request_id: str,
    execution_span,
    started: float,
) -> tuple[list[str], list[list], bool]:
    from app.observability import record_db_acquire, record_execution

    statement_ms = max(100, int(policy.timeout_seconds * 1000))
    lock_ms = max(100, min(2000, statement_ms))
    setup_statements = [
        "SET TRANSACTION READ ONLY",
        f"SET LOCAL statement_timeout = {statement_ms}",
        f"SET LOCAL lock_timeout = {lock_ms}",
    ]
    if policy.allowed_schemas:
        # Set search_path strictly to validated, non-system identifiers.
        safe_path = ", ".join(f'"{name}"' for name in sorted(policy.allowed_schemas))
        setup_statements.append(f"SET LOCAL search_path TO {safe_path}")
    batched_setup = "; ".join(setup_statements)
    engine = engine_factory()
    try:
        acquire_started = perf_counter()
        with engine.connect() as connection:
            acquire_ms = round((perf_counter() - acquire_started) * 1000, 2)
            _last_db_acquire_ms.set(acquire_ms)
            record_db_acquire("postgresql", acquire_ms / 1000)
            execution_span.set_attribute("db.acquire_ms", acquire_ms)
            try:
                # Single round trip enforces read-only mode, timeouts, and search_path.
                connection.exec_driver_sql(batched_setup)
                cursor = connection.exec_driver_sql(sql)
                try:
                    return _collect_bounded_rows(cursor, policy)
                finally:
                    cursor.close()
            finally:
                connection.rollback()
    except ExecutionFailure as exc:
        record_execution(
            "timeout" if exc.code == "QUERY_TIMEOUT" else "failed",
            perf_counter() - started,
        )
        execution_span.set_attribute("sql.execution.code", exc.code)
        logger.warning(
            "query_execution_failed request_id=%s code=%s latency_ms=%s",
            request_id,
            exc.code,
            round((perf_counter() - started) * 1000, 2),
        )
        raise
    except (SQLAlchemyError, OSError) as exc:
        orig = getattr(exc, "orig", exc)
        sqlstate = getattr(orig, "sqlstate", None)
        code = "QUERY_TIMEOUT" if sqlstate == "57014" else "EXECUTION_FAILED"
        record_execution(
            "timeout" if code == "QUERY_TIMEOUT" else "failed",
            perf_counter() - started,
        )
        execution_span.set_attribute("sql.execution.code", code)
        logger.warning(
            "query_execution_failed request_id=%s code=%s sqlstate=%s latency_ms=%s",
            request_id,
            code,
            sqlstate,
            round((perf_counter() - started) * 1000, 2),
        )
        message = (
            "Query exceeded the time limit"
            if code == "QUERY_TIMEOUT"
            else "Read-only query failed"
        )
        raise ExecutionFailure(code, message) from exc


class QueryExecutionService:
    def __init__(
        self,
        database_url: str | None,
        schema_loader: Callable[[], SchemaResponse],
        policy_factory: Callable[[SchemaResponse], SqlPolicy] = policy_for_schema,
        engine_factory: Callable[[], Engine] | None = None,
    ) -> None:
        self.database_url = database_url
        self.schema_loader = schema_loader
        self.policy_factory = policy_factory
        self.engine_factory = engine_factory

    def execute(
        self, sql: str, *, request_id: str
    ) -> tuple[ValidationResult, QueryRows, float]:
        from opentelemetry import trace

        from app.observability import record_execution

        try:
            schema: SchemaResponse = self.schema_loader()
        except (
            DatabaseConfigurationError,
            SQLAlchemyError,
            OSError,
            ImportError,
        ) as exc:
            raise ExecutionFailure(
                "DATABASE_UNAVAILABLE", "Database unavailable"
            ) from exc
        policy = self.policy_factory(schema)
        validation = SqlValidator(schema, policy).validate(sql, request_id=request_id)
        if not validation.allowed:
            raise GuardrailRejected(validation)
        dialect = schema.database.database_type
        if dialect == "postgresql":
            if self.engine_factory is None:
                raise ExecutionFailure(
                    "DATABASE_UNAVAILABLE", "PostgreSQL analytics engine unavailable"
                )
            started = perf_counter()
            execution_span = trace.get_tracer("datapilot").start_span("sql.execute")
            try:
                columns, rows, truncated = _execute_postgres(
                    self.engine_factory,
                    sql,
                    policy,
                    request_id=request_id,
                    execution_span=execution_span,
                    started=started,
                )
            finally:
                execution_span.end()
            elapsed_ms = round((perf_counter() - started) * 1000, 2)
            record_execution("completed", elapsed_ms / 1000)
            result = QueryRows(
                columns=columns,
                rows=rows,
                returned_row_count=len(rows),
                truncated=truncated,
            )
            logger.info(
                "query_execution request_id=%s dialect=postgresql "
                "latency_ms=%s rows=%s truncated=%s",
                request_id,
                elapsed_ms,
                result.returned_row_count,
                result.truncated,
            )
            return validation, result, elapsed_ms
        if not self.database_url:
            raise ExecutionFailure(
                "DATABASE_UNAVAILABLE", "SQLite database URL unavailable"
            )
        engine = create_readonly_engine(self.database_url)
        started = perf_counter()
        execution_span = trace.get_tracer("datapilot").start_span("sql.execute")
        timed_out = False
        try:
            acquire_started = perf_counter()
            with engine.connect() as connection:
                acquire_ms = round((perf_counter() - acquire_started) * 1000, 2)
                _last_db_acquire_ms.set(acquire_ms)
                from app.observability import record_db_acquire

                record_db_acquire("sqlite", acquire_ms / 1000)
                execution_span.set_attribute("db.acquire_ms", acquire_ms)
                raw = connection.connection.driver_connection
                raw.execute("PRAGMA query_only=ON")
                raw.setlimit(sqlite3.SQLITE_LIMIT_LENGTH, policy.max_result_bytes)
                raw.setlimit(sqlite3.SQLITE_LIMIT_SQL_LENGTH, policy.max_sql_length)

                def authorize(action, arg1, arg2, _db_name, _source):
                    if action == sqlite3.SQLITE_SELECT:
                        return sqlite3.SQLITE_OK
                    if action == sqlite3.SQLITE_READ:
                        if not policy.table_allowed(arg1 or ""):
                            return sqlite3.SQLITE_DENY
                        if arg2 and not policy.column_allowed(arg1, arg2):
                            return sqlite3.SQLITE_DENY
                        return sqlite3.SQLITE_OK
                    if action == sqlite3.SQLITE_FUNCTION:
                        return (
                            sqlite3.SQLITE_OK
                            if (arg2 or "").upper() in policy.supported_functions
                            else sqlite3.SQLITE_DENY
                        )
                    if action == getattr(sqlite3, "SQLITE_RECURSIVE", -1):
                        return sqlite3.SQLITE_OK
                    return sqlite3.SQLITE_DENY

                def progress():
                    nonlocal timed_out
                    timed_out = perf_counter() - started >= policy.timeout_seconds
                    return 1 if timed_out else 0

                raw.set_authorizer(authorize)
                raw.set_progress_handler(progress, 100)
                try:
                    cursor = connection.exec_driver_sql(sql)
                    try:
                        columns = list(cursor.keys())
                        rows = []
                        size = len(
                            json.dumps(
                                {
                                    "columns": columns,
                                    "rows": [],
                                    "returned_row_count": policy.max_rows,
                                    "truncated": False,
                                },
                                ensure_ascii=False,
                            ).encode("utf-8")
                        )
                        if size > policy.max_result_bytes:
                            raise ExecutionFailure(
                                "RESULT_LIMIT_EXCEEDED",
                                "Serialized result exceeds the size limit",
                            )
                        truncated = False
                        for index in range(policy.max_rows + 1):
                            record = cursor.fetchone()
                            if record is None:
                                break
                            if index == policy.max_rows:
                                truncated = True
                                break
                            row = [_json_value(value) for value in record]
                            size += len(
                                json.dumps(row, ensure_ascii=False).encode("utf-8")
                            ) + (2 if rows else 0)
                            if size > policy.max_result_bytes:
                                raise ExecutionFailure(
                                    "RESULT_LIMIT_EXCEEDED",
                                    "Serialized result exceeds the size limit",
                                )
                            rows.append(row)
                    finally:
                        cursor.close()
                finally:
                    raw.set_progress_handler(None, 0)
                    raw.set_authorizer(None)
        except ExecutionFailure as exc:
            record_execution(
                "timeout" if exc.code == "QUERY_TIMEOUT" else "failed",
                perf_counter() - started,
            )
            execution_span.set_attribute("sql.execution.code", exc.code)
            logger.warning(
                "query_execution_failed request_id=%s code=%s latency_ms=%s",
                request_id,
                exc.code,
                round((perf_counter() - started) * 1000, 2),
            )
            raise
        except (SQLAlchemyError, sqlite3.Error, OSError) as exc:
            sqlite_error = getattr(exc, "orig", exc)
            too_big = (
                isinstance(sqlite_error, sqlite3.Error)
                and getattr(sqlite_error, "sqlite_errorcode", None)
                == sqlite3.SQLITE_TOOBIG
            )
            code = (
                "QUERY_TIMEOUT"
                if timed_out
                else "RESULT_LIMIT_EXCEEDED"
                if too_big
                else "EXECUTION_FAILED"
            )
            record_execution(
                "timeout" if code == "QUERY_TIMEOUT" else "failed",
                perf_counter() - started,
            )
            execution_span.set_attribute("sql.execution.code", code)
            logger.warning(
                "query_execution_failed request_id=%s code=%s latency_ms=%s",
                request_id,
                code,
                round((perf_counter() - started) * 1000, 2),
            )
            message = {
                "QUERY_TIMEOUT": "Query exceeded the time limit",
                "RESULT_LIMIT_EXCEEDED": "Result exceeds the size limit",
                "EXECUTION_FAILED": "Read-only query failed",
            }[code]
            raise ExecutionFailure(code, message) from exc
        finally:
            engine.dispose()
            execution_span.end()
        elapsed_ms = round((perf_counter() - started) * 1000, 2)
        record_execution("completed", elapsed_ms / 1000)
        result = QueryRows(
            columns=columns,
            rows=rows,
            returned_row_count=len(rows),
            truncated=truncated,
        )
        logger.info(
            "query_execution request_id=%s latency_ms=%s rows=%s truncated=%s",
            request_id,
            elapsed_ms,
            result.returned_row_count,
            result.truncated,
        )
        return validation, result, elapsed_ms
