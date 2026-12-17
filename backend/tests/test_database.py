"""Isolated SQLite tests for connection, inspection, and HTTP behavior."""

import json
from pathlib import Path
from urllib.error import URLError

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Column, ForeignKey, Integer, MetaData, String, Table, text
from sqlalchemy.engine import Engine

from app.database import (
    DatabaseConfigurationError,
    create_database_engine,
    database_is_available,
    get_session,
)
from app.main import app
from app.schema_service import SchemaService
from app.sql_policy import SqlPolicy
from scripts import setup_database


@pytest.fixture
def engine(tmp_path: Path) -> Engine:
    database_path = tmp_path / "test.sqlite"
    database_path.touch()
    result = create_database_engine(f"sqlite:///{database_path.as_posix()}")
    metadata = MetaData()
    parent = Table(
        "parent",
        metadata,
        Column("id", Integer, primary_key=True),
        Column("name", String(40), nullable=False),
    )
    child = Table(
        "child",
        metadata,
        Column("id", Integer, primary_key=True),
        Column("parent_id", Integer, ForeignKey("parent.id"), nullable=False),
        Column("note", String(40), server_default="pending"),
    )
    metadata.create_all(result)
    with result.begin() as connection:
        connection.execute(parent.insert(), [{"name": "A"}, {"name": "B"}])
        connection.execute(child.insert().values(parent_id=1))
    yield result
    result.dispose()


def test_sqlite_connection_and_availability(engine: Engine) -> None:
    assert engine.dialect.name == "sqlite"
    assert database_is_available(engine)


def test_invalid_and_missing_database_urls(tmp_path: Path) -> None:
    with pytest.raises(DatabaseConfigurationError):
        create_database_engine("not a database URL")
    with pytest.raises(DatabaseConfigurationError):
        create_database_engine(f"sqlite:///{(tmp_path / 'missing.sqlite').as_posix()}")


def test_unavailable_database(tmp_path: Path) -> None:
    invalid_file = tmp_path / "invalid.sqlite"
    invalid_file.write_text("not sqlite", encoding="utf-8")
    engine = create_database_engine(f"sqlite:///{invalid_file.as_posix()}")
    try:
        assert not database_is_available(engine)
    finally:
        engine.dispose()


def test_request_session_releases_connection(engine: Engine) -> None:
    dependency = get_session(engine)
    session = next(dependency)
    assert session.execute(text("SELECT 1")).scalar_one() == 1
    assert engine.pool.checkedout() == 1
    dependency.close()
    assert engine.pool.checkedout() == 0


def test_schema_inspection_and_serialization(engine: Engine) -> None:
    service = SchemaService(engine)
    schema = service.schema()
    assert schema.database.database_type == "sqlite"
    assert schema.database.table_count == 2
    assert [(item.name, item.row_count) for item in schema.tables] == [
        ("child", 1),
        ("parent", 2),
    ]
    parent = service.table("parent")
    assert parent is not None
    assert parent.primary_key == ["id"]
    assert parent.column_count == 2
    assert (
        next(column for column in parent.columns if column.name == "name").nullable
        is False
    )
    child = service.table("child")
    assert child is not None
    assert child.foreign_keys[0].model_dump() == {
        "source_table": "child",
        "source_column": "parent_id",
        "referenced_table": "parent",
        "referenced_column": "id",
    }
    assert (
        next(
            column for column in child.columns if column.name == "parent_id"
        ).foreign_key
        == "parent.id"
    )
    assert (
        next(column for column in child.columns if column.name == "note").default
        is not None
    )
    assert len(schema.relationships) == 1
    assert json.loads(schema.model_dump_json())["database"]["table_count"] == 2
    assert service.table("unknown") is None


def test_database_api(engine: Engine, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("app.api.database.get_engine", lambda: engine)
    monkeypatch.setattr(
        "app.api.database.policy_for_schema",
        lambda _schema: SqlPolicy(allowed_tables=frozenset({"parent", "child"})),
    )
    client = TestClient(app)
    health = client.get("/api/v1/database/health")
    assert health.status_code == 200
    assert health.json() == {
        "status": "connected",
        "database_type": "sqlite",
        "available": True,
    }
    schema = client.get("/api/v1/database/schema")
    assert schema.status_code == 200
    assert schema.json()["database"]["table_count"] == 2
    assert len(schema.json()["relationships"]) == 1
    tables = client.get("/api/v1/database/tables")
    assert [item["name"] for item in tables.json()["tables"]] == ["child", "parent"]
    detail = client.get("/api/v1/database/tables/child")
    assert detail.status_code == 200
    assert detail.json()["column_count"] == 3
    assert client.get("/api/v1/database/tables/unknown").status_code == 404


def test_database_api_hides_connection_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    def unavailable() -> Engine:
        raise DatabaseConfigurationError("private database path")

    monkeypatch.setattr("app.api.database.get_engine", unavailable)
    client = TestClient(app)
    health = client.get("/api/v1/database/health")
    assert health.status_code == 503
    assert health.json() == {
        "status": "unavailable",
        "database_type": None,
        "available": False,
    }
    for path in (
        "/api/v1/database/schema",
        "/api/v1/database/tables",
        "/api/v1/database/tables/child",
    ):
        response = client.get(path)
        assert response.status_code == 503
        assert "private" not in response.text


def test_setup_reports_download_failure(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    def fail_download(*_args: object, **_kwargs: object) -> None:
        raise URLError("network unavailable")

    monkeypatch.setattr(setup_database, "DATABASE_PATH", tmp_path / "chinook.sqlite")
    monkeypatch.setattr(setup_database, "urlopen", fail_download)
    assert setup_database.main() == 1
    assert "Could not download Chinook" in capsys.readouterr().err
    assert not (tmp_path / "chinook.sqlite").exists()


@pytest.mark.skipif(
    not setup_database.DATABASE_PATH.is_file(),
    reason="Run python scripts/setup_database.py for the Chinook integration test",
)
def test_official_chinook_integration() -> None:
    assert len(setup_database.verify_database(setup_database.DATABASE_PATH)) == 11
    service = SchemaService(create_database_engine("sqlite:///./data/chinook.sqlite"))
    assert service.schema().database.table_count == 11
    assert service.table("Artist").row_count == 275
