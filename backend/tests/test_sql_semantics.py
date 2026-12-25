"""Regression tests for schema-agnostic outer-join semantic checks and repair."""

from __future__ import annotations

import asyncio
import sqlite3
from pathlib import Path
from uuid import UUID

import pytest
from sqlalchemy import create_engine

from app.agent_mcp import AgentToolError
from app.agent_schemas import AgentAskRequest, IntentDecision
from app.agent_service import AgentService
from app.analytics_context import AnalyticsContext, demo_context
from app.core.config import settings
from app.database_schemas import TablesResponse, TableSummary
from app.query_execution import QueryExecutionService
from app.query_plan_cache import PLAN_CACHE_VERSION, QueryPlanCache, make_query_plan_key
from app.query_schemas import ModelDraft
from app.schema_access import filter_schema
from app.sql_policy import policy_for_schema
from app.sql_semantics import check_sql_semantics
from app.sql_validator import SqlValidator

USER_A = UUID("00000000-0000-0000-0000-0000000000aa")


def test_detects_unused_outer_join_when_counting_left_rows():
    sql = (
        "SELECT g.name AS group_name, COUNT(i.id) AS matched_items "
        "FROM groups g "
        "LEFT JOIN items i ON i.group_id = g.id "
        "LEFT JOIN events e ON e.parent_id = i.parent_id "
        "GROUP BY g.id, g.name"
    )
    issue = check_sql_semantics(
        "How many matched event items are in each group? Include zeros.",
        sql,
        dialect="postgresql",
    )
    assert issue is not None
    assert issue.code == "UNUSED_OUTER_JOIN_IN_AGGREGATION"


def test_detects_unused_outer_join_fan_out_in_sum():
    sql = (
        "SELECT p.parent_id, SUM(p.amount) AS total_amount "
        "FROM parents p "
        "LEFT JOIN children c ON c.parent_id = p.parent_id "
        "GROUP BY p.parent_id"
    )
    issue = check_sql_semantics(
        "What is the total amount per parent?",
        sql,
        dialect="postgresql",
    )
    assert issue is not None
    assert issue.code == "UNUSED_OUTER_JOIN_IN_AGGREGATION"


def test_allows_legitimate_left_side_aggregations_and_filters():
    legitimate_sqls = [
        # Matched right column counted alongside left column.
        (
            "Show total items and event items by group.",
            "SELECT g.name, COUNT(i.id) AS total_items, COUNT(e.id) AS event_items "
            "FROM groups g LEFT JOIN items i ON i.group_id = g.id "
            "LEFT JOIN events e ON e.parent_id = i.parent_id "
            "GROUP BY g.name",
        ),
        # FILTER (WHERE right.id IS NOT NULL) references outer-joined table.
        (
            "How many event items are in each group? Include zeros.",
            "SELECT g.name, "
            "COUNT(i.id) FILTER (WHERE e.id IS NOT NULL) AS matched_items "
            "FROM groups g LEFT JOIN items i ON i.group_id = g.id "
            "LEFT JOIN events e ON e.parent_id = i.parent_id "
            "GROUP BY g.name",
        ),
        # CASE WHEN referencing outer-joined table.
        (
            "Quantity-based rate by group including zeros.",
            "SELECT g.name, "
            "ROUND(100.0 * COALESCE("
            "SUM(CASE WHEN e.id IS NOT NULL THEN i.qty ELSE 0 END), 0) "
            "/ NULLIF(SUM(i.qty), 0), 2) AS rate_pct "
            "FROM groups g LEFT JOIN items i ON i.group_id = g.id "
            "LEFT JOIN events e ON e.parent_id = i.parent_id "
            "GROUP BY g.name",
        ),
        # Anti-join: outer table referenced in WHERE clause.
        (
            "How many items have no matching events per group?",
            "SELECT g.name, COUNT(i.id) AS unmatched_items "
            "FROM groups g LEFT JOIN items i ON i.group_id = g.id "
            "LEFT JOIN events e ON e.parent_id = i.parent_id "
            "WHERE e.id IS NULL GROUP BY g.name",
        ),
        # Outer table referenced in HAVING clause.
        (
            "Groups with items missing events.",
            "SELECT g.name, COUNT(i.id) AS items "
            "FROM groups g LEFT JOIN items i ON i.group_id = g.id "
            "LEFT JOIN events e ON e.parent_id = i.parent_id "
            "GROUP BY g.name HAVING COUNT(e.id) = 0",
        ),
        # Standard single-hop LEFT JOIN counting matched right-side column.
        (
            "Count orders per customer including zero.",
            "SELECT c.name, COUNT(o.id) AS order_count "
            "FROM customers c LEFT JOIN orders o ON o.customer_id = c.id "
            "GROUP BY c.name",
        ),
    ]
    for q, sql in legitimate_sqls:
        assert check_sql_semantics(q, sql, dialect="postgresql") is None, sql


def test_detects_count_star_when_zero_counts_requested():
    sql = (
        "SELECT g.name, COUNT(*) AS item_count "
        "FROM groups g LEFT JOIN items i ON i.group_id = g.id "
        "GROUP BY g.name"
    )
    issue = check_sql_semantics(
        "Count items per group including zero counts.",
        sql,
        dialect="postgresql",
    )
    assert issue is not None
    assert issue.code == "COUNT_STAR_WITH_ZERO_PRESERVATION"

    # Normal COUNT(*) without an unused outer join is allowed.
    normal_sql = "SELECT g.name, COUNT(*) AS row_count FROM groups g GROUP BY g.name"
    assert (
        check_sql_semantics("Count rows per group.", normal_sql, dialect="postgresql")
        is None
    )


@pytest.fixture
def semantic_db(tmp_path: Path, monkeypatch):
    path = tmp_path / "semantic.sqlite"
    with sqlite3.connect(path) as conn:
        conn.executescript(
            "CREATE TABLE groups (id INTEGER PRIMARY KEY, name TEXT);"
            "CREATE TABLE items "
            "(id INTEGER PRIMARY KEY, group_id INTEGER, qty INTEGER);"
            "CREATE TABLE events (id INTEGER PRIMARY KEY, item_id INTEGER);"
            "INSERT INTO groups VALUES (1, 'Alpha'), (2, 'Beta');"
            "INSERT INTO items VALUES (10, 1, 2), (11, 1, 3), (12, 2, 1);"
            "INSERT INTO events VALUES (100, 10);"
        )
    url = f"sqlite:///{path.as_posix()}"
    monkeypatch.setattr(settings, "database_url", url)
    monkeypatch.setattr(settings, "sql_allowed_tables", "groups,items,events")
    monkeypatch.setattr(settings, "sql_denied_tables", "")
    monkeypatch.setattr(settings, "sql_denied_columns", "")
    monkeypatch.setattr(settings, "agent_allow_external_results", False)
    monkeypatch.setattr(settings, "query_plan_cache_enabled", True)
    engine = create_engine(url)
    try:
        yield url, engine
    finally:
        engine.dispose()


class _FakeClient:
    discovered_names = (
        "list_tables",
        "get_database_schema",
        "get_table_details",
        "generate_sql",
        "validate_sql",
        "execute_safe_query",
    )

    def __init__(self, url, engine, initial_sql: str):
        self.url = url
        self.engine = engine
        self.initial_sql = initial_sql
        self.executed: list[str] = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    async def call(self, name: str, arguments=None):
        schema = demo_context(engine_factory=lambda: self.engine).load_schema()
        policy = policy_for_schema(schema)
        visible = filter_schema(schema, policy)
        if name == "list_tables":
            return TablesResponse(
                database=visible.database,
                tables=[
                    TableSummary(
                        name=t.name, column_count=t.column_count, row_count=t.row_count
                    )
                    for t in visible.tables
                ],
            ).model_dump()
        if name == "get_database_schema":
            return visible.model_dump()
        if name == "get_table_details":
            for t in visible.tables:
                if t.name.casefold() == arguments["table_name"].casefold():
                    return t.model_dump()
            raise AgentToolError("TABLE_NOT_AVAILABLE")
        if name == "generate_sql":
            return {
                "request_id": "g1",
                "status": "generated",
                "question": arguments["question"],
                "sql": self.initial_sql,
                "explanation": "Draft.",
                "dialect": "sqlite",
                "model": "fake",
                "latency_ms": 1.0,
                "usage": None,
                "validation_status": "unvalidated",
                "execution_status": "not_executed",
                "provider_attempts": [],
            }
        if name == "validate_sql":
            return SqlValidator(schema, policy).validate(arguments["sql"]).model_dump()
        if name == "execute_safe_query":
            self.executed.append(arguments["sql"])
            validation, rows, ms = QueryExecutionService(
                self.url, lambda: schema
            ).execute(arguments["sql"], request_id="e1")
            return {
                **rows.model_dump(),
                "request_id": "e1",
                "status": "completed",
                "validation": validation.model_dump(),
                "execution_latency_ms": ms,
                "db_acquire_ms": 0.2,
            }
        raise AgentToolError("TOOL_NOT_APPROVED")


def test_agent_repairs_suspicious_outer_join_and_caches_only_fixed_sql(semantic_db):
    url, engine = semantic_db
    bad_sql = (
        "SELECT g.name, COUNT(i.id) AS matched_items "
        "FROM groups g LEFT JOIN items i ON i.group_id = g.id "
        "LEFT JOIN events e ON e.item_id = i.id "
        "GROUP BY g.name ORDER BY g.name"
    )
    good_sql = (
        "SELECT g.name, COUNT(e.id) AS matched_items "
        "FROM groups g LEFT JOIN items i ON i.group_id = g.id "
        "LEFT JOIN events e ON e.item_id = i.id "
        "GROUP BY g.name ORDER BY g.name"
    )
    cache = QueryPlanCache(ttl_seconds=60.0, max_entries=16)

    class RepairingModel:
        def __init__(self):
            self.repair_calls = 0

        async def generate_structured(self, prompt, response_schema):
            if response_schema is IntentDecision:
                return IntentDecision(intent="analytical_query"), "fake", None
            self.repair_calls += 1
            assert "UNUSED_OUTER_JOIN_IN_AGGREGATION" in prompt.user_content
            return (
                ModelDraft(status="generated", sql=good_sql, explanation="Fixed."),
                "fake-repair",
                None,
            )

    ctx = AnalyticsContext(
        connection_id="demo",
        owner_id=USER_A,
        dialect="sqlite",
        display_name="SemTest",
        allowed_schemas=(),
        allowed_tables=(),
        credential_version=0,
        engine_factory=lambda: engine,
        sqlite_database_url=url,
        use_cache=True,
    )
    model = RepairingModel()
    client = _FakeClient(url, engine, bad_sql)
    res = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=model,
            context=ctx,
            owner_id=USER_A,
            plan_cache=cache,
        ).ask(
            AgentAskRequest(
                question="How many event items are in each group? Include zero."
            )
        )
    )
    assert res.status == "completed"
    assert model.repair_calls == 1
    assert res.agent.retry_count == 1
    assert res.sql == good_sql
    assert res.result.rows == [["Alpha", 1], ["Beta", 0]]
    assert client.executed == [good_sql]
    assert cache.stats()["entries"] == 1


def test_unresolved_suspicious_sql_returns_clarification_and_never_caches(
    semantic_db, monkeypatch
):
    url, engine = semantic_db
    monkeypatch.setattr(settings, "agent_max_sql_retries", 1)
    bad_sql_1 = (
        "SELECT g.name, COUNT(i.id) AS matched_items "
        "FROM groups g LEFT JOIN items i ON i.group_id = g.id "
        "LEFT JOIN events e ON e.item_id = i.id "
        "GROUP BY g.name"
    )
    bad_sql_2 = (
        "SELECT g.name, COUNT(i.id) AS cnt "
        "FROM groups g LEFT JOIN items i ON i.group_id = g.id "
        "LEFT JOIN events e ON e.item_id = i.id "
        "GROUP BY g.name"
    )
    cache = QueryPlanCache(ttl_seconds=60.0, max_entries=16)

    class StubbornModel:
        async def generate_structured(self, _prompt, response_schema):
            if response_schema is IntentDecision:
                return IntentDecision(intent="analytical_query"), "fake", None
            return (
                ModelDraft(status="generated", sql=bad_sql_2, explanation="Still bad."),
                "fake-repair",
                None,
            )

    client = _FakeClient(url, engine, bad_sql_1)
    res = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=StubbornModel(),
            owner_id=USER_A,
            plan_cache=cache,
        ).ask(
            AgentAskRequest(
                question="How many event items are in each group? Include zero."
            )
        )
    )
    assert res.status == "clarification_required"
    assert client.executed == []
    assert cache.stats()["entries"] == 0


def test_cached_suspicious_plan_is_evicted_and_regenerated(semantic_db):
    url, engine = semantic_db
    bad_sql = (
        "SELECT g.name, COUNT(i.id) AS matched_items "
        "FROM groups g LEFT JOIN items i ON i.group_id = g.id "
        "LEFT JOIN events e ON e.item_id = i.id "
        "GROUP BY g.name"
    )
    good_sql = (
        "SELECT g.name, COUNT(e.id) AS matched_items "
        "FROM groups g LEFT JOIN items i ON i.group_id = g.id "
        "LEFT JOIN events e ON e.item_id = i.id "
        "GROUP BY g.name ORDER BY g.name"
    )
    cache = QueryPlanCache(ttl_seconds=60.0, max_entries=16)
    ctx = AnalyticsContext(
        connection_id="demo",
        owner_id=USER_A,
        dialect="sqlite",
        display_name="SemTest",
        allowed_schemas=(),
        allowed_tables=(),
        credential_version=0,
        engine_factory=lambda: engine,
        sqlite_database_url=url,
        use_cache=True,
    )
    ctx.load_schema()
    schema_fp = ctx.peek_schema_fingerprint()
    policy_fp = ctx.policy_fingerprint()
    question = "How many event items are in each group?"
    key = make_query_plan_key(
        owner_id=USER_A,
        connection_id=ctx.connection_id,
        credential_version=0,
        dialect="sqlite",
        question=question,
        schema_fingerprint=schema_fp,
        policy_fingerprint=policy_fp,
    )
    assert PLAN_CACHE_VERSION >= 3
    cache.set(
        key,
        sql=bad_sql,
        permitted_tables=("groups", "items", "events"),
        schema_fingerprint=schema_fp,
        policy_fingerprint=policy_fp,
        dialect="sqlite",
    )

    class GoodModel:
        async def generate_structured(self, _prompt, response_schema):
            if response_schema is IntentDecision:
                return IntentDecision(intent="analytical_query"), "fake", None
            return (
                ModelDraft(status="generated", sql=good_sql, explanation="Fixed."),
                "fake",
                None,
            )

    client = _FakeClient(url, engine, good_sql)
    res = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=GoodModel(),
            context=ctx,
            owner_id=USER_A,
            plan_cache=cache,
        ).ask(AgentAskRequest(question=question))
    )
    assert res.status == "completed"
    assert res.metrics.cache_status == "miss"
    assert res.sql == good_sql
    assert res.result.rows == [["Alpha", 1], ["Beta", 0]]
    assert client.executed == [good_sql]
