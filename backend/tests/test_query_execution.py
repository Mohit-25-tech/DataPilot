import json
import sqlite3
from pathlib import Path

import pytest
from sqlalchemy import event, text
from sqlalchemy.exc import SQLAlchemyError

from app.database import create_database_engine
from app.query_execution import (
    ExecutionFailure,
    GuardrailRejected,
    QueryExecutionService,
    create_readonly_engine,
)
from app.schema_service import SchemaService
from app.security_schemas import ValidationResult
from app.sql_policy import SqlPolicy
from app.sql_validator import SqlValidator


@pytest.fixture
def database(tmp_path: Path):
    path = tmp_path / "analytics.sqlite"
    path.touch()
    url = f"sqlite:///{path.as_posix()}"
    engine = create_database_engine(url)
    with engine.begin() as connection:
        connection.execute(
            text("CREATE TABLE metric (id INTEGER PRIMARY KEY, note TEXT)")
        )
        connection.execute(
            text("INSERT INTO metric (note) VALUES (:note)"),
            [{"note": "x" * 80} for _ in range(30)],
        )

    def schema_loader():
        return SchemaService(engine).schema()

    yield url, engine, schema_loader
    engine.dispose()


def service(database, **policy_changes):
    url, _engine, loader = database

    def policy(_schema):
        return SqlPolicy(allowed_tables=frozenset({"metric"}), **policy_changes)

    return QueryExecutionService(url, loader, policy)


def test_rows_are_bounded_and_truncation_is_correct(database):
    executor = service(database, max_rows=3)
    validation, rows, elapsed = executor.execute(
        "SELECT id, note FROM metric ORDER BY id", request_id="rows"
    )
    assert validation.allowed
    assert rows.columns == ["id", "note"]
    assert rows.returned_row_count == 3
    assert rows.truncated
    assert len(rows.rows) == 3
    assert elapsed >= 0
    _, exactly, _ = service(database, max_rows=30).execute(
        "SELECT id FROM metric", request_id="exact"
    )
    assert exactly.returned_row_count == 30
    assert not exactly.truncated


def test_size_limit_aborts_without_leaking_rows(database):
    executor = service(database, max_result_bytes=120)
    with pytest.raises(ExecutionFailure) as caught:
        executor.execute("SELECT note FROM metric", request_id="size")
    assert caught.value.code == "RESULT_LIMIT_EXCEEDED"
    with database[1].begin() as connection:
        connection.execute(text("UPDATE metric SET note='still writable' WHERE id=1"))


def test_result_envelope_counts_toward_size_limit(database):
    with pytest.raises(ExecutionFailure) as caught:
        service(database, max_result_bytes=32).execute(
            "SELECT 1", request_id="envelope"
        )
    assert caught.value.code == "RESULT_LIMIT_EXCEEDED"

    _, rows, _ = service(database, max_result_bytes=180, max_rows=3).execute(
        "SELECT id FROM metric ORDER BY id", request_id="within-limit"
    )
    serialized = json.dumps(rows.model_dump(mode="json"), ensure_ascii=False)
    assert len(serialized.encode("utf-8")) <= 180


def test_single_oversized_value_is_a_result_limit_failure(database):
    with database[1].begin() as connection:
        connection.execute(
            text("INSERT INTO metric (note) VALUES (:value)"),
            {"value": b"x" * 500},
        )
    with pytest.raises(ExecutionFailure) as caught:
        service(database, max_result_bytes=120).execute(
            "SELECT note FROM metric WHERE id=31", request_id="large-value"
        )
    assert caught.value.code == "RESULT_LIMIT_EXCEEDED"


def test_null_and_binary_results_are_json_safe(database):
    with database[1].begin() as connection:
        connection.execute(text("INSERT INTO metric (note) VALUES (NULL)"))
        connection.execute(
            text("INSERT INTO metric (note) VALUES (:blob)"), {"blob": b"\x00\xff"}
        )
    _, rows, _ = service(database).execute(
        "SELECT note FROM metric WHERE id > 30 ORDER BY id", request_id="binary"
    )
    assert rows.rows == [[None], [{"base64": "AP8="}]]


def test_timeout_interrupts_database_work(database):
    executor = service(database, timeout_seconds=0.000001)
    with pytest.raises(ExecutionFailure) as caught:
        executor.execute(
            "SELECT COUNT(*) FROM metric a CROSS JOIN metric b CROSS JOIN metric c",
            request_id="timeout",
        )
    assert caught.value.code == "QUERY_TIMEOUT"


def test_rejected_sql_never_opens_execution_engine(database, monkeypatch):
    import app.query_execution as module

    calls = []
    original = module.create_readonly_engine

    def spy(url):
        calls.append(url)
        return original(url)

    monkeypatch.setattr(module, "create_readonly_engine", spy)
    with pytest.raises(GuardrailRejected):
        service(database).execute("DELETE FROM metric", request_id="reject")
    assert calls == []
    with database[1].connect() as connection:
        assert connection.scalar(text("SELECT COUNT(*) FROM metric")) == 30


def test_validated_sql_is_executed_without_rewriting(database, monkeypatch):
    import app.query_execution as module

    statements = []
    original = module.create_readonly_engine

    def watched_engine(url):
        engine = original(url)
        event.listen(
            engine,
            "before_cursor_execute",
            lambda _connection, _cursor, statement, *_: statements.append(statement),
        )
        return engine

    monkeypatch.setattr(module, "create_readonly_engine", watched_engine)
    sql = " SELECT id FROM metric WHERE note = 'DELETE' ORDER BY id "
    service(database).execute(sql, request_id="exact-sql")
    assert statements == [sql]


def test_readonly_uri_independently_blocks_writes(database):
    engine = create_readonly_engine(database[0])
    try:
        with engine.connect() as connection:
            with pytest.raises(SQLAlchemyError):
                connection.exec_driver_sql("DELETE FROM metric")
    finally:
        engine.dispose()
    with database[1].connect() as connection:
        assert connection.scalar(text("SELECT COUNT(*) FROM metric")) == 30


def test_authorizer_blocks_write_if_ast_validation_is_bypassed(database, monkeypatch):
    def broken_validator(_self, _sql, *, request_id):
        return ValidationResult(
            request_id=request_id,
            allowed=True,
            policy_version="test",
            dialect="sqlite",
            violations=[],
            validation_latency_ms=0,
        )

    monkeypatch.setattr(SqlValidator, "validate", broken_validator)
    with pytest.raises(ExecutionFailure):
        service(database).execute("DELETE FROM metric", request_id="authorizer")
    with database[1].connect() as connection:
        assert connection.scalar(text("SELECT COUNT(*) FROM metric")) == 30


@pytest.mark.parametrize(
    "sql,policy_changes",
    [
        ("SELECT note FROM metric", {"denied_columns": frozenset({"metric.note"})}),
        ("SELECT id FROM metric", {"denied_tables": frozenset({"metric"})}),
    ],
)
def test_authorizer_enforces_access_if_ast_validation_is_bypassed(
    database, monkeypatch, sql, policy_changes
):
    def broken_validator(_self, _sql, *, request_id):
        return ValidationResult(
            request_id=request_id,
            allowed=True,
            policy_version="test",
            dialect="sqlite",
            violations=[],
            validation_latency_ms=0,
        )

    monkeypatch.setattr(SqlValidator, "validate", broken_validator)
    with pytest.raises(ExecutionFailure) as caught:
        service(database, **policy_changes).execute(sql, request_id="authorizer-access")
    assert caught.value.code == "EXECUTION_FAILED"


def test_timeout_callback_is_cleared_after_interruption(database, monkeypatch):
    import app.query_execution as module

    events = []
    original_connect = sqlite3.connect

    class TrackingConnection(sqlite3.Connection):
        def set_progress_handler(self, callback, instructions):
            events.append((callback is None, instructions))
            return super().set_progress_handler(callback, instructions)

    def tracked_connect(*args, **kwargs):
        return original_connect(*args, **kwargs, factory=TrackingConnection)

    monkeypatch.setattr(module.sqlite3, "connect", tracked_connect)
    with pytest.raises(ExecutionFailure) as caught:
        service(database, timeout_seconds=0.000001).execute(
            "SELECT COUNT(*) FROM metric a CROSS JOIN metric b CROSS JOIN metric c",
            request_id="cleanup",
        )
    assert caught.value.code == "QUERY_TIMEOUT"
    assert events[0] == (False, 100)
    assert events[-1] == (True, 0)


def test_decimal_serializes_as_finite_number():
    from decimal import Decimal

    from app.query_execution import _json_value

    assert _json_value(Decimal("46435.00")) == 46435.0
    assert isinstance(_json_value(Decimal("46435.00")), float)
    assert _json_value(Decimal("0.00")) == 0.0
    assert _json_value(Decimal("-12.34")) == -12.34
    assert _json_value(Decimal("178.5961")) == 178.5961
    # Typical PostgreSQL AVG(...) numeric output converts to finite float.
    avg_val = _json_value(Decimal("178.5961538461538462"))
    assert isinstance(avg_val, float)
    assert avg_val == pytest.approx(178.59615384615385)
    # Boundary at IEEE-754 MAX_SAFE_INTEGER (2^53 - 1).
    assert _json_value(Decimal("9007199254740991")) == 9007199254740991.0
    assert _json_value(Decimal("9007199254740993")) == "9007199254740993"
    assert _json_value(Decimal("-9007199254740993")) == "-9007199254740993"
    assert _json_value(Decimal("9007199254740993.50")) == "9007199254740993.50"
    # Overflow and non-finite Decimals stay exact strings.
    assert _json_value(Decimal("1e400")) == "1E+400"
    assert _json_value(Decimal("NaN")) == "NaN"
    assert _json_value(Decimal("Infinity")) == "Infinity"
    assert _json_value(Decimal("-Infinity")) == "-Infinity"
    assert _json_value(Decimal("sNaN")) == "sNaN"
