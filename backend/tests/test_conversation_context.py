"""Focused regression tests for Phase 13F.3 bounded conversational context."""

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
from app.analytics_context import demo_context
from app.conversation_context import (
    ConversationStore,
    ConversationTurn,
    PendingClarification,
    detect_presentation_request,
    resolve_turn,
)
from app.core.config import settings
from app.database_schemas import TablesResponse, TableSummary
from app.query_execution import QueryExecutionService
from app.query_plan_cache import QueryPlanCache
from app.schema_access import filter_schema
from app.sql_validator import SqlValidator

USER_A = UUID("00000000-0000-0000-0000-0000000000aa")
USER_B = UUID("00000000-0000-0000-0000-0000000000bb")


def _sample_turn(
    q: str = "Show revenue by category.",
    sql: str = "SELECT category, SUM(rev) AS total_rev FROM sales GROUP BY category",
) -> ConversationTurn:
    return ConversationTurn(
        original_question=q,
        resolved_question=q,
        sql=sql,
        columns=("category", "total_rev"),
        row_count=10,
        recommended_chart="bar",
    )


def test_detects_presentation_only_and_skips_new_analytical_queries():
    assert detect_presentation_request("Show the same result as a table") == "table"
    assert detect_presentation_request("Display that as a bar chart") == "bar"
    assert detect_presentation_request("Switch to line chart") == "line"
    assert detect_presentation_request("as a pie chart") == "pie"
    assert detect_presentation_request("Show a bar chart of sales by country") is None
    assert detect_presentation_request("Delete the table") is None


def test_resolve_turn_followups_clarifications_and_safety():
    turn = _sample_turn()
    for q in (
        "Now show only the top 5.",
        "Sort it in ascending order.",
        "Break that down by country.",
        "What about last month?",
        "Compare that with the previous year.",
        "Exclude cancelled orders.",
    ):
        res = resolve_turn(q, last_turn=turn, pending_clarification=None, turn_count=1)
        assert res.turn_type == "followup", q
        assert res.context_used is True, q
        assert turn.resolved_question in res.resolved_question
        assert q in res.resolved_question
        assert res.prior_sql == turn.sql

    # Clarification continuity.
    pending = PendingClarification(
        original_question="What is the return rate by category?",
        clarification_prompt="Order-based, item-based, or quantity-based?",
        created_at=1.0,
    )
    clar = resolve_turn(
        "Quantity-based.",
        last_turn=None,
        pending_clarification=pending,
        turn_count=0,
    )
    assert clar.turn_type == "clarification_response"
    assert clar.context_used is True
    assert clar.clear_pending is True
    assert "What is the return rate by category?" in clar.resolved_question
    assert "Quantity-based." in clar.resolved_question

    # Destructive & unrelated requests NEVER inherit context or resolve clarification.
    for unsafe in ("Delete those", "Drop that table", "What is the weather tomorrow?"):
        res = resolve_turn(
            unsafe, last_turn=turn, pending_clarification=pending, turn_count=1
        )
        assert res.turn_type == "independent"
        assert res.context_used is False
        assert res.clear_pending is True

    # Follow-up with no prior query asks for clarification instead of guessing.
    no_ctx = resolve_turn(
        "Sort it in ascending order.",
        last_turn=None,
        pending_clarification=None,
        turn_count=0,
    )
    assert no_ctx.needs_clarification is not None
    assert no_ctx.context_used is False

    # Short full analytical questions starting with a verb are NOT orphan follow-ups.
    full_q = resolve_turn(
        "Show total revenue by category.",
        last_turn=None,
        pending_clarification=None,
        turn_count=0,
    )
    assert full_q.turn_type == "independent"
    assert full_q.needs_clarification is None

    # Cancel/reset clears pending clarification.
    reset_res = resolve_turn(
        "cancel", last_turn=turn, pending_clarification=pending, turn_count=1
    )
    assert reset_res.turn_type == "reset"
    assert reset_res.clear_pending is True


def test_store_isolation_schema_drift_and_bounds():
    store = ConversationStore(ttl_seconds=60.0, max_sessions=2, max_turns=2)
    store.record_turn(
        owner_id=USER_A,
        session_id="sess-1",
        connection_id="demo",
        dialect="sqlite",
        credential_version=0,
        schema_fingerprint="fp-1",
        turn=_sample_turn("Q1"),
    )
    # Cross-user and cross-session isolation.
    assert (
        store.get_snapshot(
            owner_id=USER_B,
            session_id="sess-1",
            connection_id="demo",
            dialect="sqlite",
            credential_version=0,
            schema_fingerprint="fp-1",
        )[0]
        is None
    )
    assert (
        store.get_snapshot(
            owner_id=USER_A,
            session_id="sess-other",
            connection_id="demo",
            dialect="sqlite",
            credential_version=0,
            schema_fingerprint="fp-1",
        )[0]
        is None
    )
    # Schema drift auto-invalidates incompatible context.
    assert (
        store.get_snapshot(
            owner_id=USER_A,
            session_id="sess-1",
            connection_id="demo",
            dialect="sqlite",
            credential_version=0,
            schema_fingerprint="fp-changed",
        )[0]
        is None
    )
    # Re-add and verify bounded session count (max_sessions=2).
    for sid in ("s1", "s2", "s3"):
        store.record_turn(
            owner_id=USER_A,
            session_id=sid,
            connection_id="demo",
            dialect="sqlite",
            credential_version=0,
            schema_fingerprint="fp-1",
            turn=_sample_turn(sid),
        )
    assert store.active_session_count() == 2
    assert store.reset_session(owner_id=USER_A, session_id="s3") == 1


@pytest.fixture
def conv_db(tmp_path: Path, monkeypatch):
    path = tmp_path / "conv.sqlite"
    with sqlite3.connect(path) as conn:
        conn.executescript(
            "CREATE TABLE Customer (CustomerId INTEGER PRIMARY KEY, Country TEXT);"
            "CREATE TABLE Track (TrackId INTEGER PRIMARY KEY, Name TEXT);"
            "INSERT INTO Customer VALUES (1, 'USA'), (2, 'India'), (3, 'USA');"
            "INSERT INTO Track VALUES (1, 'A'), (2, 'B');"
        )
    url = f"sqlite:///{path.as_posix()}"
    monkeypatch.setattr(settings, "database_url", url)
    monkeypatch.setattr(settings, "sql_allowed_tables", "Customer,Track")
    monkeypatch.setattr(settings, "sql_denied_tables", "")
    monkeypatch.setattr(settings, "sql_denied_columns", "")
    monkeypatch.setattr(settings, "agent_allow_external_results", False)
    monkeypatch.setattr(settings, "query_plan_cache_enabled", True)
    engine = create_engine(url)
    try:
        yield url, engine
    finally:
        engine.dispose()


class _ScriptedClient:
    discovered_names = (
        "list_tables",
        "get_database_schema",
        "get_table_details",
        "generate_sql",
        "validate_sql",
        "execute_safe_query",
    )

    def __init__(self, url, engine, sql_by_question: dict[str, str]):
        self.url = url
        self.engine = engine
        self.sql_by_question = sql_by_question
        self.seen_args: list[dict] = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    async def call(self, name: str, arguments=None):
        schema = demo_context(engine_factory=lambda: self.engine).load_schema()
        from app.sql_policy import policy_for_schema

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
            self.seen_args.append(dict(arguments or {}))
            q = arguments["question"]
            sql = next(
                (v for k, v in self.sql_by_question.items() if k in q),
                "SELECT COUNT(*) AS cnt FROM Customer",
            )
            return {
                "request_id": "g1",
                "status": "generated",
                "question": q,
                "sql": sql,
                "explanation": "ok",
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


def test_agent_followup_presentation_and_distinct_plan_cache_keys(conv_db):
    url, engine = conv_db
    store = ConversationStore(ttl_seconds=60.0, max_sessions=8, max_turns=5)
    cache = QueryPlanCache(ttl_seconds=60.0, max_entries=16)

    class IntentModel:
        async def generate_structured(self, _prompt, _schema):
            return IntentDecision(intent="analytical_query"), "fake", None

    sql_map = {
        "How many customers are in each country?": (
            "SELECT Country, COUNT(*) AS cnt FROM Customer GROUP BY Country"
        ),
        "How many tracks are there?": "SELECT COUNT(*) AS cnt FROM Track",
    }
    client = _ScriptedClient(url, engine, sql_map)

    # Session 1: base query -> follow-up -> presentation-only.
    r1 = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=IntentModel(),
            owner_id=USER_A,
            session_id="s-cust",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="How many customers are in each country?"))
    )
    assert r1.status == "completed"
    assert r1.context.turn_type == "independent"
    assert r1.context.context_turn_count == 1

    r2 = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=IntentModel(),
            owner_id=USER_A,
            session_id="s-cust",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="Now show only the top 5."))
    )
    assert r2.status == "completed"
    assert r2.context.turn_type == "followup"
    assert r2.context.context_used is True
    assert "How many customers are in each country?" in r2.context.resolved_question
    assert client.seen_args[-1].get("prior_sql") == r1.sql

    # Presentation-only uses zero LLM / DB calls.
    before_calls = len(client.seen_args)
    r3 = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=IntentModel(),
            owner_id=USER_A,
            session_id="s-cust",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="Show the same result as a table"))
    )
    assert r3.status == "completed"
    assert r3.context.turn_type == "presentation_only"
    assert r3.context.requested_chart_type == "table"
    assert len(client.seen_args) == before_calls

    # Session 2: same follow-up after a different base query must not reuse cache.
    asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=IntentModel(),
            owner_id=USER_A,
            session_id="s-track",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="How many tracks are there?"))
    )
    r4 = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=IntentModel(),
            owner_id=USER_A,
            session_id="s-track",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="Now show only the top 5."))
    )
    assert r4.metrics.cache_status == "miss"
    assert "How many tracks are there?" in r4.context.resolved_question
    assert r4.context.resolved_question != r2.context.resolved_question


def test_agent_multi_turn_clarification_continuity(conv_db):
    url, engine = conv_db
    store = ConversationStore(ttl_seconds=60.0, max_sessions=8, max_turns=5)
    cache = QueryPlanCache(ttl_seconds=60.0, max_entries=16)
    client = _ScriptedClient(
        url,
        engine,
        {"Customer": "SELECT COUNT(*) AS cnt FROM Customer"},
    )

    class ClarifyingModel:
        async def generate_structured(self, _prompt, _schema):
            return (
                IntentDecision(
                    intent="clarification_required",
                    clarification="Order-based, item-based, or quantity-based?",
                ),
                "fake",
                None,
            )

    r1 = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=ClarifyingModel(),
            owner_id=USER_A,
            session_id="s-clar",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="What is the best customer count?"))
    )
    assert r1.status == "clarification_required"
    assert r1.context.pending_clarification is True

    # Short reply resolves clarification instead of failing as unsupported.
    r2 = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=ClarifyingModel(),
            owner_id=USER_A,
            session_id="s-clar",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="Quantity-based."))
    )
    assert r2.status == "completed"
    assert r2.context.turn_type == "clarification_response"
    assert r2.context.context_used is True
    assert r2.context.pending_clarification is False
    assert "Quantity-based." in r2.context.resolved_question


def test_consolidation_supersedes_conflicting_slots_and_preserves_others():
    from app.conversation_context import (
        consolidate_refinements,
        format_resolved_question,
    )

    base = "Show total revenue by category."
    refs = consolidate_refinements((), "Exclude cancelled orders.")
    refs = consolidate_refinements(refs, "Now show only the top 5.")
    refs = consolidate_refinements(refs, "Sort it in ascending order.")
    # Latest limit and sort MUST replace earlier conflicting ones, filter preserved!
    refs = consolidate_refinements(refs, "Now show only the top 3.")
    refs = consolidate_refinements(refs, "Sort it in descending order.")
    resolved = format_resolved_question(base, refs)
    assert "top 5" not in resolved.lower()
    assert "ascending" not in resolved.lower()
    assert "top 3" in resolved.lower()
    assert "descending" in resolved.lower()
    assert "exclude cancelled orders" in resolved.lower()


def test_metric_refinement_after_completed_query_and_ambiguous_rate_clarification(
    conv_db,
):
    url, engine = conv_db
    store = ConversationStore(ttl_seconds=60.0, max_sessions=8, max_turns=5)
    cache = QueryPlanCache(ttl_seconds=60.0, max_entries=16)

    class AlwaysAnalyticalModel:
        async def generate_structured(self, _prompt, _schema):
            return IntentDecision(intent="analytical_query"), "fake", None

    client = _ScriptedClient(
        url,
        engine,
        {"Customer": "SELECT Country, COUNT(*) AS cnt FROM Customer GROUP BY Country"},
    )

    # Ambiguous rate without basis ALWAYS clarifies deterministically (0 LLM calls).
    r_amb = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=AlwaysAnalyticalModel(),
            owner_id=USER_A,
            session_id="s-rate-ok",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="What is the return rate by country?"))
    )
    assert r_amb.status == "clarification_required"
    assert r_amb.metrics.cache_status == "not_applicable"
    assert r_amb.metrics.provider_attempts == []

    # Resolve pending clarification with "Order-based." -> completes (no pending left).
    r_ok = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=AlwaysAnalyticalModel(),
            owner_id=USER_A,
            session_id="s-rate-ok",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="Order-based."))
    )
    assert r_ok.status == "completed"
    assert r_ok.context.turn_type == "clarification_response"
    assert r_ok.context.pending_clarification is False

    # Replying "Quantity-based." with NO pending clarification MUST refine context
    # AND supersede "Order-based." in the metric_basis slot!
    r_ref = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=AlwaysAnalyticalModel(),
            owner_id=USER_A,
            session_id="s-rate-ok",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="Quantity-based."))
    )
    assert r_ref.status == "completed"
    assert r_ref.context.turn_type == "followup"
    assert r_ref.context.context_used is True
    assert "Quantity-based." in r_ref.context.resolved_question
    assert "order-based" not in r_ref.context.resolved_question.lower()


def test_failed_clarification_execution_preserves_pending_and_allows_retry(conv_db):
    url, engine = conv_db
    store = ConversationStore(ttl_seconds=60.0, max_sessions=8, max_turns=5)
    cache = QueryPlanCache(ttl_seconds=60.0, max_entries=16)

    class AlwaysAnalyticalModel:
        async def generate_structured(self, _prompt, _schema):
            return IntentDecision(intent="analytical_query"), "fake", None

    class FailOnceClient(_ScriptedClient):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self.fail_next_execute = True

        async def call(self, name: str, arguments=None):
            if name == "execute_safe_query" and self.fail_next_execute:
                self.fail_next_execute = False
                raise AgentToolError("EXECUTION_FAILED")
            return await super().call(name, arguments)

    client = FailOnceClient(
        url,
        engine,
        {
            "return rate by category": (
                "SELECT Country, COUNT(*) AS total_orders FROM Customer "
                "GROUP BY Country"
            )
        },
    )

    # Turn 1: ambiguous rate sets pending clarification (0 LLM calls).
    t1 = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=AlwaysAnalyticalModel(),
            owner_id=USER_A,
            session_id="s-retry",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="What is the return rate by category?"))
    )
    assert t1.status == "clarification_required"
    assert t1.context.pending_clarification is True

    # Turn 2: execution fails (simulating PG 42601); clarification stays pending,
    # and nothing enters the plan cache.
    t2 = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=AlwaysAnalyticalModel(),
            owner_id=USER_A,
            session_id="s-retry",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="Order-based."))
    )
    assert t2.status == "failed"
    assert t2.context.turn_type == "clarification_response"
    assert t2.context.pending_clarification is True
    assert cache.stats()["entries"] == 0

    # Turn 3: retrying "Order-based." succeeds without restating original question.
    t3 = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=AlwaysAnalyticalModel(),
            owner_id=USER_A,
            session_id="s-retry",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="Order-based."))
    )
    assert t3.status == "completed"
    assert t3.context.turn_type == "clarification_response"
    assert t3.context.context_used is True
    assert t3.context.pending_clarification is False
    assert "return rate by category" in t3.context.resolved_question.lower()
    assert "order-based" in t3.context.resolved_question.lower()
    assert t3.context.context_turn_count == 1
    assert cache.stats()["entries"] == 1


def test_failed_followup_preserves_last_turn_and_destructive_clears_pending(conv_db):
    url, engine = conv_db
    store = ConversationStore(ttl_seconds=60.0, max_sessions=8, max_turns=5)
    cache = QueryPlanCache(ttl_seconds=60.0, max_entries=16)

    class AlwaysAnalyticalModel:
        async def generate_structured(self, _prompt, _schema):
            return IntentDecision(intent="analytical_query"), "fake", None

    class FailOnSecondExec(_ScriptedClient):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self.exec_calls = 0

        async def call(self, name: str, arguments=None):
            if name == "execute_safe_query":
                self.exec_calls += 1
                if self.exec_calls == 2:
                    raise AgentToolError("EXECUTION_FAILED")
            return await super().call(name, arguments)

    client = FailOnSecondExec(
        url,
        engine,
        {
            "customers": (
                "SELECT Country, COUNT(*) AS cnt FROM Customer GROUP BY Country"
            )
        },
    )

    ok = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=AlwaysAnalyticalModel(),
            owner_id=USER_A,
            session_id="s-fail-fu",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="How many customers are in each country?"))
    )
    assert ok.status == "completed"
    entries_before = cache.stats()["entries"]

    bad = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=AlwaysAnalyticalModel(),
            owner_id=USER_A,
            session_id="s-fail-fu",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="Now show only the top 5."))
    )
    assert bad.status == "failed"
    assert cache.stats()["entries"] == entries_before
    last, pending, count = store.get_snapshot(
        owner_id=USER_A,
        session_id="s-fail-fu",
        connection_id="demo",
        dialect="sqlite",
        credential_version=0,
    )
    assert count == 1
    assert pending is None
    assert last is not None and last.original_question == (
        "How many customers are in each country?"
    )

    # Destructive query must clear any pending clarification immediately.
    clar = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=AlwaysAnalyticalModel(),
            owner_id=USER_A,
            session_id="s-destr",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="What is the return rate by category?"))
    )
    assert clar.status == "clarification_required"
    assert clar.context.pending_clarification is True

    rej = asyncio.run(
        AgentService(
            client_factory=lambda: client,
            model=AlwaysAnalyticalModel(),
            owner_id=USER_A,
            session_id="s-destr",
            conv_store=store,
            plan_cache=cache,
        ).ask(AgentAskRequest(question="Delete all orders"))
    )
    assert rej.status == "rejected"
    assert rej.context.pending_clarification is False

    _, pending_after, _ = store.get_snapshot(
        owner_id=USER_A,
        session_id="s-destr",
        connection_id="demo",
        dialect="sqlite",
        credential_version=0,
    )
    assert pending_after is None
