"""MCP registration, policy boundaries and real stdio transport checks."""

import asyncio
import os
import sqlite3
import sys
from pathlib import Path

import pytest
from mcp import Client, StdioServerParameters
from sqlalchemy import create_engine

from app import analytics_service
from app.core.config import settings
from app.mcp_server import server

NAMES = {
    "list_tables",
    "get_database_schema",
    "get_table_details",
    "generate_sql",
    "validate_sql",
    "execute_safe_query",
    "ask_database",
}


@pytest.fixture
def sample_db(tmp_path: Path) -> Path:
    path = tmp_path / "sample.sqlite"
    with sqlite3.connect(path) as connection:
        connection.executescript(
            "CREATE TABLE parent (id INTEGER PRIMARY KEY, name TEXT, secret TEXT);"
            "CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER "
            "REFERENCES parent(id));"
            "CREATE TABLE hidden (id INTEGER PRIMARY KEY);"
            "INSERT INTO parent VALUES (1, 'A', 'private');"
            "INSERT INTO child VALUES (1, 1);"
            "INSERT INTO hidden VALUES (1);"
        )
    return path


def configured_client(monkeypatch, sample_db: Path):
    engine = create_engine(f"sqlite:///{sample_db.as_posix()}")
    monkeypatch.setattr(server, "get_engine", lambda: engine)
    monkeypatch.setattr(analytics_service, "get_engine", lambda: engine)
    monkeypatch.setattr(settings, "database_url", f"sqlite:///{sample_db.as_posix()}")
    monkeypatch.setattr(settings, "sql_allowed_tables", "parent,child")
    monkeypatch.setattr(settings, "sql_denied_columns", "parent.secret")
    return engine


def test_registration():
    async def check():
        async with Client(server.mcp) as client:
            listed = await client.list_tools()
            assert {tool.name for tool in listed.tools} == NAMES
            assert all(tool.description and tool.output_schema for tool in listed.tools)
            assert all(
                tool.input_schema.get("type") == "object" for tool in listed.tools
            )
            assert all(tool.annotations.read_only_hint for tool in listed.tools)
            assert not any(tool.annotations.idempotent_hint for tool in listed.tools)

    asyncio.run(check())


def test_discovery_and_execution_policy(monkeypatch, sample_db):
    engine = configured_client(monkeypatch, sample_db)

    async def check():
        async with Client(server.mcp) as client:
            tables = (await client.call_tool("list_tables", {})).structured_content
            assert tables["database"]["table_count"] == 2
            assert {table["name"] for table in tables["tables"]} == {"parent", "child"}
            assert all(table["row_count"] is None for table in tables["tables"])
            schema = (
                await client.call_tool("get_database_schema", {})
            ).structured_content
            assert "secret" not in str(schema)
            assert "hidden" not in str(schema)
            assert len(schema["relationships"]) == 1
            details = (
                await client.call_tool("get_table_details", {"table_name": "parent"})
            ).structured_content
            assert {column["name"] for column in details["columns"]} == {"id", "name"}
            for table in ("hidden", "missing", "parent; DROP TABLE child"):
                result = await client.call_tool(
                    "get_table_details", {"table_name": table}
                )
                assert result.is_error
                assert "TABLE_NOT_AVAILABLE" in result.content[0].text
            valid = await client.call_tool(
                "validate_sql", {"sql": "SELECT name FROM parent"}
            )
            assert valid.structured_content["allowed"]
            for sql in (
                "SELECT secret FROM parent",
                "SELECT * FROM parent",
                "SELECT * FROM hidden",
                "DELETE FROM parent",
                "SELECT * FROM sqlite_master",
                "SELECT load_extension('x')",
                "SELECT name FROM parent; SELECT name FROM parent",
                "WITH x AS (SELECT secret FROM parent) SELECT * FROM x",
            ):
                checked = await client.call_tool("validate_sql", {"sql": sql})
                assert not checked.structured_content["allowed"], sql
                executed = await client.call_tool("execute_safe_query", {"sql": sql})
                assert executed.is_error and executed.structured_content is None, sql
            executed = await client.call_tool(
                "execute_safe_query", {"sql": "SELECT name FROM parent"}
            )
            assert executed.structured_content["rows"] == [["A"]]
            assert executed.structured_content["validation"]["allowed"]

    try:
        asyncio.run(check())
        with sqlite3.connect(sample_db) as connection:
            assert connection.execute("SELECT COUNT(*) FROM parent").fetchone() == (1,)
    finally:
        engine.dispose()


def test_empty_allowlist_and_missing_credentials(monkeypatch, sample_db):
    engine = configured_client(monkeypatch, sample_db)
    monkeypatch.setattr(settings, "sql_allowed_tables", None)

    async def check():
        async with Client(server.mcp) as client:
            tables = await client.call_tool("list_tables", {})
            assert tables.structured_content["tables"] == []
            query = await client.call_tool(
                "execute_safe_query", {"sql": "SELECT id FROM parent"}
            )
            assert query.is_error
            generated = await client.call_tool(
                "generate_sql", {"question": "Count parents"}
            )
            assert generated.is_error
            assert "LLM_EMPTY_SCHEMA" in generated.content[0].text

    try:
        asyncio.run(check())
    finally:
        engine.dispose()


def test_real_stdio_protocol(sample_db):
    backend = Path(__file__).resolve().parents[1]
    environment = os.environ.copy()
    environment.update(
        {
            "DATABASE_URL": f"sqlite:///{sample_db.as_posix()}",
            "SQL_ALLOWED_TABLES": "parent,child",
            "SQL_DENIED_COLUMNS": "parent.secret",
            "GEMINI_API_KEY": "",
        }
    )

    async def check():
        params = StdioServerParameters(
            command=sys.executable,
            args=["-m", "app.mcp_server"],
            cwd=backend,
            env=environment,
        )
        async with Client(params) as client:
            assert {tool.name for tool in (await client.list_tools()).tools} == NAMES
            listed = await client.call_tool("list_tables", {})
            assert {table["name"] for table in listed.structured_content["tables"]} == {
                "parent",
                "child",
            }
            assert (
                await client.call_tool("get_table_details", {"table_name": "parent"})
            ).structured_content["name"] == "parent"
            assert (
                await client.call_tool("get_database_schema", {})
            ).structured_content
            assert (
                await client.call_tool(
                    "validate_sql", {"sql": "SELECT COUNT(*) FROM parent"}
                )
            ).structured_content["allowed"]
            approved = await client.call_tool(
                "execute_safe_query", {"sql": "SELECT COUNT(*) FROM parent"}
            )
            assert approved.structured_content["rows"] == [[1]]
            for sql in ("DELETE FROM parent", "SELECT * FROM sqlite_master"):
                rejected = await client.call_tool("execute_safe_query", {"sql": sql})
                assert rejected.is_error and rejected.structured_content is None
        with sqlite3.connect(sample_db) as connection:
            assert connection.execute("SELECT COUNT(*) FROM parent").fetchone() == (1,)

    asyncio.run(check())
