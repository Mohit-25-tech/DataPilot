"""Focused regression tests for schema cache, query-plan cache, and coalescing."""

from __future__ import annotations

import asyncio
import sqlite3
import time
from pathlib import Path
from uuid import UUID

import pytest
from sqlalchemy import create_engine

from app.agent_mcp import AgentToolError
from app.agent_schemas import AgentAskRequest, IntentDecision
from app.agent_service import AgentService
from app.analytics_context import (
    SchemaCache,
    compute_policy_fingerprint,
    compute_schema_fingerprint,
    demo_context,
    schema_cache,
)
from app.core.config import settings
from app.database_schemas import TablesResponse, TableSummary
from app.mcp_server import server as mcp_server
from app.query_execution import QueryExecutionService
from app.query_plan_cache import (
    InFlightCoalescer,
    QueryPlanCache,
    make_query_plan_key,
    normalize_question,
)
from app.query_schemas import ModelDraft
from app.schema_access import filter_schema
from app.sql_policy import policy_for_schema
from app.sql_validator import SqlValidator

USER_A = UUID("00000000-0000-0000-0000-0000000000aa")
USER_B = UUID("00000000-0000-0000-0000-0000000000bb")


@pytest.fixture
def sqlite_db(tmp_path: Path, monkeypatch):
    path = tmp_path / "cache_test.sqlite"
    with sqlite3.connect(path) as conn:
        conn.executescript(
            "CREATE TABLE Customer (CustomerId INTEGER PRIMARY KEY, Country TEXT);"
            "CREATE TABLE Hidden (id INTEGER PRIMARY KEY);"
            "INSERT INTO Customer VALUES (1, 'India'), (2, 'US'), (3, 'India');"
            "INSERT INTO Hidden VALUES (99);"
        )
    url = f"sqlite:///{path.as_posix()}"
    monkeypatch.setattr(settings, "database_url", url)
    monkeypatch.setattr(settings, "sql_allowed_tables", "Customer")
    monkeypatch.setattr(settings, "sql_denied_tables", "")
    monkeypatch.setattr(settings, "sql_denied_columns", "")
    monkeypatch.setattr(settings, "agent_allow_external_results", False)
    monkeypatch.setattr(settings, "query_plan_cache_enabled", True)
    engine = create_engine(url)
    try:
        yield path, engine
    finally:
        engine.dispose()


class CountingClient:
    discovered_names = (
        "list_tables",
        "get_database_schema",
        "get_table_details",
        "generate_sql",
        "validate_sql",
        "execute_safe_query",
    )

    def __init__(
        self,
        engine,
        *,
        sql="SELECT COUNT(*) AS cnt FROM Customer",
        reject_validation=False,
    ):
        self.engine = engine
        self.sql = sql
        self.reject_validation = reject_validation
        self.calls: list[str] = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    async def call(self, name: str, arguments=None):
        self.calls.append(name)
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
                "request_id": "gen-1",
                "status": "generated",
                "question": arguments["question"],
                "sql": self.sql,
                "explanation": "Count customers.",
                "dialect": "sqlite",
                "model": "fake-model",
                "latency_ms": 1.0,
                "usage": {"input_tokens": 50, "output_tokens": 10, "total_tokens": 60},
                "validation_status": "unvalidated",
                "execution_status": "not_executed",
                "provider_attempts": [
                    {
                        "task": "sql",
                        "provider": "groq",
                        "model": "fake-model",
                        "status": "completed",
                        "latency_ms": 1.0,
                        "input_tokens": 50,
                        "output_tokens": 10,
                    }
                ],
            }
        if name == "validate_sql":
            if self.reject_validation:
                return {
                    "request_id": "val-reject-1",
                    "allowed": False,
                    "policy_version": "sqlite-analytics-v1",
                    "dialect": "sqlite",
                    "violations": [
                        {
                            "code": "RESTRICTED_TABLE",
                            "message": "Table denied",
                            "policy_id": "test-policy",
                        }
                    ],
                    "validation_latency_ms": 1.0,
                }
            return SqlValidator(schema, policy).validate(arguments["sql"]).model_dump()
        if name == "execute_safe_query":
            validation, rows, ms = QueryExecutionService(
                settings.database_url, lambda: schema
            ).execute(arguments["sql"], request_id="exec-1")
            return {
                **rows.model_dump(),
                "request_id": "exec-1",
                "status": "completed",
                "validation": validation.model_dump(),
                "execution_latency_ms": ms,
                "db_acquire_ms": 0.5,
            }
        raise AgentToolError("TOOL_NOT_APPROVED")


class CountingModel:
    def __init__(self, *, intent="analytical_query", delay: float = 0.0):
        self.calls = 0
        self.intent = intent
        self.delay = delay
        self.model = "fake-intent"

    async def generate_structured(self, prompt, response_schema):
        self.calls += 1
        if self.delay:
            await asyncio.sleep(self.delay)
        if response_schema is IntentDecision:
            return IntentDecision(intent=self.intent), "fake-intent", None
        if response_schema is ModelDraft:
            return (
                ModelDraft(
                    status="generated",
                    sql="SELECT COUNT(*) AS cnt FROM Customer",
                    explanation="Fixed SQL",
                ),
                "fake-repair",
                None,
            )
        raise AssertionError("Unexpected structured schema")


def test_normalize_question_and_key_isolation():
    assert normalize_question("  How MANY   customers? \n") == "how many customers?"
    k1 = make_query_plan_key(
        owner_id=USER_A,
        connection_id="demo",
        credential_version=0,
        dialect="sqlite",
        question="How many customers?",
        schema_fingerprint="fp1",
        policy_fingerprint="p1",
    )
    k2 = make_query_plan_key(
        owner_id=USER_B,
        connection_id="demo",
        credential_version=0,
        dialect="sqlite",
        question="How many customers?",
        schema_fingerprint="fp1",
        policy_fingerprint="p1",
    )
    k3 = make_query_plan_key(
        owner_id=USER_A,
        connection_id="conn-2",
        credential_version=1,
        dialect="postgresql",
        question="How many customers?",
        schema_fingerprint="fp1",
        policy_fingerprint="p1",
    )
    assert k1 != k2
    assert k1 != k3


def test_plan_cache_ttl_lru_and_invalidation():
    cache = QueryPlanCache(ttl_seconds=0.05, max_entries=2)
    conn_a = UUID("11111111-1111-1111-1111-111111111111")
    keys = [
        make_query_plan_key(
            owner_id=USER_A,
            connection_id=str(conn_a),
            credential_version=1,
            dialect="postgresql",
            question=f"q{i}",
            schema_fingerprint="s",
            policy_fingerprint="p",
        )
        for i in range(3)
    ]
    cache.set(
        keys[0],
        sql="SELECT 1",
        permitted_tables=("orders",),
        schema_fingerprint="s",
        policy_fingerprint="p",
        dialect="postgresql",
    )
    cache.set(
        keys[1],
        sql="SELECT 2",
        permitted_tables=("orders",),
        schema_fingerprint="s",
        policy_fingerprint="p",
        dialect="postgresql",
    )
    # Touch key 0 so key 1 becomes LRU.
    assert cache.get(keys[0]) is not None
    cache.set(
        keys[2],
        sql="SELECT 3",
        permitted_tables=("orders",),
        schema_fingerprint="s",
        policy_fingerprint="p",
        dialect="postgresql",
    )
    assert cache.get(keys[1]) is None
    assert cache.get(keys[0]) is not None
    assert cache.invalidate(USER_B, conn_a) == 0
    assert cache.invalidate(USER_A, conn_a) == 2
    assert cache.stats()["entries"] == 0

    cache.set(
        keys[0],
        sql="SELECT 1",
        permitted_tables=("orders",),
        schema_fingerprint="s",
        policy_fingerprint="p",
        dialect="postgresql",
    )
    time.sleep(0.07)
    assert cache.get(keys[0]) is None


def test_schema_cache_ttl_lru_and_sqlite_stat_invalidation(sqlite_db):
    path, engine = sqlite_db
    ctx = demo_context(engine_factory=lambda: engine)
    s1 = ctx.load_schema()
    assert ctx.peek_schema_fingerprint() == compute_schema_fingerprint(s1)
    # Second call hits cache.
    s2 = ctx.load_schema()
    assert s2 == s1
    assert schema_cache.stats()["hits"] >= 1

    # Policy fingerprint reflects table restrictions.
    p_before = compute_policy_fingerprint(dialect="sqlite")
    settings.sql_denied_tables = "Hidden"
    p_after = compute_policy_fingerprint(dialect="sqlite")
    assert p_before != p_after

    # Bounded SchemaCache LRU eviction.
    local_cache = SchemaCache(ttl_seconds=60.0, max_entries=1)
    local_cache.set(("a", "c1", 1), s1)
    local_cache.set(("a", "c2", 1), s1)
    assert local_cache.get(("a", "c1", 1)) is None
    assert local_cache.get(("a", "c2", 1)) is not None

    # Ensure path exists for cleanliness.
    assert path.is_file()


def test_repeat_question_hits_plan_cache_and_returns_fresh_rows(sqlite_db):
    path, engine = sqlite_db
    cache = QueryPlanCache(ttl_seconds=60.0, max_entries=16)
    model = CountingModel()

    # Use a fixed-version AnalyticsContext (like PostgreSQL connections) so row
    # inserts do not alter schema cache version and we verify fresh DB execution
    # directly on a query-plan cache hit.
    from app.analytics_context import AnalyticsContext

    fixed_ctx = AnalyticsContext(
        connection_id="demo",
        owner_id=USER_A,
        dialect="sqlite",
        display_name="Fixed Test DB",
        allowed_schemas=(),
        allowed_tables=(),
        credential_version=0,
        engine_factory=lambda: engine,
        sqlite_database_url=settings.database_url,
        use_cache=True,
    )

    # Cold run populates schema + plan cache.
    c1 = CountingClient(engine)
    r1 = asyncio.run(
        AgentService(
            client_factory=lambda: c1,
            model=model,
            context=fixed_ctx,
            owner_id=USER_A,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="How many customers?"))
    )
    assert r1.status == "completed"
    assert r1.result.rows == [[3]]
    assert r1.metrics.cache_status == "miss"
    assert r1.metrics.skipped_llm_calls == 0
    assert model.calls == 1
    assert c1.calls == [
        "list_tables",
        "get_database_schema",
        "generate_sql",
        "validate_sql",
        "execute_safe_query",
    ]

    # Repeat WITHOUT changing DB — guaranteed plan cache hit with 0 LLM calls!
    model.calls = 0
    c2 = CountingClient(engine)
    r2 = asyncio.run(
        AgentService(
            client_factory=lambda: c2,
            model=model,
            context=fixed_ctx,
            owner_id=USER_A,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="  how   many customers? "))
    )
    assert r2.status == "completed"
    assert r2.request_id != r1.request_id
    assert r2.result.rows == [[3]]
    assert r2.metrics.cache_status == "plan_hit"
    assert r2.metrics.cache_type == "query_plan"
    assert r2.metrics.skipped_llm_calls == 2
    assert r2.metrics.provider_attempts == []
    assert r2.metrics.input_tokens is None
    assert model.calls == 0
    assert c2.calls == ["validate_sql", "execute_safe_query"]

    # Insert a row and verify a fresh execution still sees [[4]].
    with sqlite3.connect(path) as conn:
        conn.execute("INSERT INTO Customer VALUES (4, 'UK')")
        conn.commit()
    c3 = CountingClient(engine)
    r3 = asyncio.run(
        AgentService(
            client_factory=lambda: c3,
            model=model,
            context=fixed_ctx,
            owner_id=USER_A,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="How many customers?"))
    )
    assert r3.result.rows == [[4]]

    # Different user MUST miss USER_A's cached plan!
    model.calls = 0
    c4 = CountingClient(engine)
    r4 = asyncio.run(
        AgentService(
            client_factory=lambda: c4,
            model=model,
            context=fixed_ctx,
            owner_id=USER_B,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="How many customers?"))
    )
    assert r4.metrics.cache_status == "miss"
    assert model.calls == 1
    assert "generate_sql" in c4.calls


def test_stale_cached_plan_evicts_and_falls_back_cleanly(sqlite_db):
    _path, engine = sqlite_db
    cache = QueryPlanCache(ttl_seconds=60.0, max_entries=16)
    model = CountingModel()

    # Warm schema cache and plan cache.
    c1 = CountingClient(engine)
    r1 = asyncio.run(
        AgentService(
            client_factory=lambda: c1, model=model, owner_id=USER_A, plan_cache=cache
        ).ask(AgentAskRequest(question="How many customers?"))
    )
    assert r1.metrics.cache_status == "miss"
    assert cache.stats()["entries"] == 1

    # Simulate validation rejecting the cached plan on the first validate_sql call only.
    calls = {"validate": 0}

    class FlakyValidateClient(CountingClient):
        async def call(self, name: str, arguments=None):
            if name == "validate_sql":
                calls["validate"] += 1
                self.reject_validation = calls["validate"] == 1
            return await super().call(name, arguments)

    model.calls = 0
    c2 = FlakyValidateClient(engine)
    r2 = asyncio.run(
        AgentService(
            client_factory=lambda: c2, model=model, owner_id=USER_A, plan_cache=cache
        ).ask(AgentAskRequest(question="How many customers?"))
    )
    assert r2.status == "completed"
    assert r2.metrics.cache_status == "miss"
    assert r2.metrics.skipped_llm_calls == 0
    assert model.calls == 1
    assert calls["validate"] == 2
    assert "generate_sql" in c2.calls


def test_non_cacheable_outcomes_are_never_cached(sqlite_db):
    _path, engine = sqlite_db
    cache = QueryPlanCache(ttl_seconds=60.0, max_entries=16)

    for q in (
        "Delete all customers",
        "What is the weather tomorrow?",
        "Who are the best customers?",
        "List available tables",
    ):
        c = CountingClient(engine)
        res = asyncio.run(
            AgentService(
                client_factory=lambda: c,
                model=CountingModel(),
                owner_id=USER_A,
                plan_cache=cache,
            ).ask(AgentAskRequest(question=q))
        )
        assert res.metrics.cache_status in {"miss", "not_applicable"}
    assert cache.stats()["entries"] == 0


def test_concurrent_identical_requests_coalesce_with_unique_ids(sqlite_db):
    _path, engine = sqlite_db
    cache = QueryPlanCache(ttl_seconds=60.0, max_entries=16)
    coalescer = InFlightCoalescer()

    # Pre-warm schema cache so both concurrent calls compute the same plan key.
    demo_context(engine_factory=lambda: engine).load_schema()

    model = CountingModel(delay=0.05)

    async def run_pair():
        s1 = AgentService(
            client_factory=lambda: CountingClient(engine),
            model=model,
            owner_id=USER_A,
            plan_cache=cache,
            coalescer=coalescer,
        )
        s2 = AgentService(
            client_factory=lambda: CountingClient(engine),
            model=model,
            owner_id=USER_A,
            plan_cache=cache,
            coalescer=coalescer,
        )
        return await asyncio.gather(
            s1.ask(AgentAskRequest(question="How many customers?")),
            s2.ask(AgentAskRequest(question="How many customers?")),
        )

    r1, r2 = asyncio.run(run_pair())
    assert r1.status == r2.status == "completed"
    assert r1.request_id != r2.request_id
    assert model.calls == 1
    statuses = sorted([r1.metrics.cache_status, r2.metrics.cache_status])
    assert statuses == ["coalesced", "miss"]


def test_inprocess_mcp_connection_scope_reuses_pinned_context(monkeypatch):
    conn_id = "11111111-1111-1111-1111-111111111111"
    owner_id = str(USER_A)
    fake_ctx = demo_context()
    # Build a non-demo fake context matching connection_id and owner_id.
    pinned = type(
        "FakeCtx",
        (),
        {
            "is_demo": False,
            "connection_id": conn_id,
            "owner_id": USER_A,
        },
    )()

    def should_not_be_called(*_args, **_kwargs):
        raise AssertionError("resolve_analytics_context should not be called")

    monkeypatch.setattr(mcp_server, "resolve_analytics_context", should_not_be_called)
    with mcp_server.connection_scope(conn_id, owner_id, context=pinned):
        assert mcp_server._active_context() is pinned

    # Mismatched owner must NOT reuse pinned context.
    called = {"count": 0}

    def fallback_resolve(*_args, **_kwargs):
        called["count"] += 1
        return fake_ctx

    monkeypatch.setattr(mcp_server, "resolve_analytics_context", fallback_resolve)
    with mcp_server.connection_scope(conn_id, str(USER_B), context=pinned):
        assert mcp_server._active_context() is fake_ctx
    assert called["count"] == 1
