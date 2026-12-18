"""MCP registration, policy boundaries and real stdio transport checks."""

import asyncio
import json
import os
import sqlite3
import sys
from pathlib import Path

import pytest
from mcp import Client, StdioServerParameters
from sqlalchemy import create_engine

from app import analytics_service, text_to_sql_service
from app.analytics_service import AnalyticsService
from app.core.config import settings
from app.mcp_server import server
from app.query_execution import QueryExecutionService
from app.query_schemas import ModelDraft, ProviderResult
from app.schema_service import SchemaService
from app.text_to_sql_service import TextToSqlService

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
    monkeypatch.setattr(text_to_sql_service, "get_engine", lambda: engine)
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


def test_generation_and_ask_use_guarded_services(monkeypatch, sample_db):
    engine = configured_client(monkeypatch, sample_db)

    class Provider:
        model = "mock-model"
        prompt = None
        draft = ModelDraft(
            status="generated", sql="SELECT name FROM parent", explanation="Names"
        )

        async def generate(self, prompt):
            self.prompt = prompt
            return ProviderResult(draft=self.draft, model=self.model)

    provider = Provider()

    def loader():
        return SchemaService(engine).schema()

    generator = TextToSqlService(loader, provider)
    analytics = AnalyticsService(
        generator, QueryExecutionService(settings.database_url, loader), loader
    )
    monkeypatch.setattr(server, "get_text_to_sql_service", lambda: generator)
    monkeypatch.setattr(server, "get_analytics_service", lambda: analytics)

    async def check():
        async with Client(server.mcp) as client:
            draft = await client.call_tool("generate_sql", {"question": "Show names"})
            assert draft.structured_content["sql"] == "SELECT name FROM parent"
            assert draft.structured_content["validation_status"] == "unvalidated"
            assert draft.structured_content["execution_status"] == "not_executed"
            context = json.loads(provider.prompt.user_content)["schema"]
            assert '"parent"' in context
            assert '"secret"' not in context and '"hidden"' not in context
            answered = await client.call_tool(
                "ask_database", {"question": "Show names"}
            )
            assert answered.structured_content["status"] == "completed"
            assert answered.structured_content["result"]["rows"] == [["A"]]
            provider.draft = ModelDraft(
                status="generated", sql="DELETE FROM parent", explanation="Unsafe"
            )
            rejected = await client.call_tool(
                "ask_database", {"question": "Delete rows"}
            )
            assert rejected.structured_content["status"] == "rejected"
            assert rejected.structured_content["result"] is None
            provider.draft = ModelDraft(
                status="cannot_answer", sql=None, explanation="No such field"
            )
            cannot = await client.call_tool("generate_sql", {"question": "Salary?"})
            assert cannot.structured_content["status"] == "cannot_answer"
            assert cannot.structured_content["sql"] is None
            cannot_ask = await client.call_tool("ask_database", {"question": "Salary?"})
            assert cannot_ask.structured_content["status"] == "cannot_answer"
            assert cannot_ask.structured_content["result"] is None

    try:
        asyncio.run(check())
        with sqlite3.connect(sample_db) as connection:
            assert connection.execute("SELECT COUNT(*) FROM parent").fetchone() == (1,)
    finally:
        engine.dispose()


def test_missing_credentials_has_sanitized_error(monkeypatch, sample_db):
    engine = configured_client(monkeypatch, sample_db)
    monkeypatch.setattr(settings, "gemini_api_key", None)

    async def check():
        async with Client(server.mcp) as client:
            result = await client.call_tool(
                "generate_sql", {"question": "Count parents"}
            )
            assert result.is_error and result.structured_content is None
            assert "LLM_MISSING_CREDENTIALS" in result.content[0].text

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
