"""Regression tests for Phase 15A.3 analytical correctness & clarification."""

from __future__ import annotations

import asyncio
import sqlite3
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID

import pytest
from sqlalchemy import create_engine

from app.agent_schemas import AgentAskRequest, IntentDecision
from app.agent_service import AgentService
from app.analytics_context import demo_context
from app.conversation_context import (
    ConversationStore,
    detect_reorder_request,
    rewrite_sql_order,
)
from app.core.config import settings
from app.database_schemas import (
    ColumnInfo,
    DatabaseMetadata,
    ForeignKeyInfo,
    SchemaResponse,
    TableInfo,
    TablesResponse,
    TableSummary,
)
from app.query_execution import QueryExecutionService
from app.query_plan_cache import QueryPlanCache
from app.result_analysis import analyze_query_result
from app.schema_access import filter_schema
from app.security_schemas import QueryRows
from app.sql_policy import postgres_policy_for_schema
from app.sql_validator import SqlValidator

USER_A = UUID("00000000-0000-0000-0000-0000000000aa")


@pytest.fixture(autouse=True)
def _isolated_sqlite_policy(monkeypatch):
    """Keep Phase 15A.3 tests independent of local .env policy settings."""
    monkeypatch.setattr(settings, "sql_allowed_tables", "Customer,Invoice")
    monkeypatch.setattr(settings, "sql_denied_tables", None)
    monkeypatch.setattr(settings, "sql_allowed_columns", None)
    monkeypatch.setattr(settings, "sql_denied_columns", None)
    monkeypatch.setattr(settings, "agent_allow_external_results", False)


def _col(
    name: str, data_type: str, pk: bool = False, fk: str | None = None
) -> ColumnInfo:
    return ColumnInfo(
        name=name,
        data_type=data_type,
        nullable=not pk,
        is_primary_key=pk,
        default=None,
        foreign_key=fk,
    )


def _make_pg_ecommerce_schema() -> SchemaResponse:
    fks = [
        ForeignKeyInfo(
            source_table="public.products",
            source_column="category_id",
            referenced_table="public.categories",
            referenced_column="id",
        ),
        ForeignKeyInfo(
            source_table="public.returns",
            source_column="order_id",
            referenced_table="public.orders",
            referenced_column="id",
        ),
    ]
    return SchemaResponse(
        database=DatabaseMetadata(
            database_type="postgresql",
            database_name="ecommerce",
            connection_status="connected",
            table_count=4,
        ),
        relationships=fks,
        tables=[
            TableInfo(
                name="public.categories",
                column_count=2,
                row_count=10,
                primary_key=["id"],
                foreign_keys=[],
                columns=[_col("id", "integer", pk=True), _col("name", "text")],
            ),
            TableInfo(
                name="public.products",
                column_count=2,
                row_count=200,
                primary_key=["id"],
                foreign_keys=[fks[0]],
                columns=[
                    _col("id", "integer", pk=True),
                    _col("category_id", "integer", fk="public.categories.id"),
                ],
            ),
            TableInfo(
                name="public.orders",
                column_count=2,
                row_count=5000,
                primary_key=["id"],
                foreign_keys=[],
                columns=[_col("id", "integer", pk=True), _col("status", "text")],
            ),
            TableInfo(
                name="public.returns",
                column_count=2,
                row_count=500,
                primary_key=["id"],
                foreign_keys=[fks[1]],
                columns=[
                    _col("id", "integer", pk=True),
                    _col("order_id", "integer", fk="public.orders.id"),
                ],
            ),
        ],
    )


def _build_revenue_db(
    tmp_path: Path,
) -> tuple[Path, object, SchemaResponse, SqlValidator]:
    db_file = tmp_path / "chinook_sort.sqlite"
    conn = sqlite3.connect(db_file)
    conn.execute("CREATE TABLE Customer (CustomerId INTEGER PRIMARY KEY, Country TEXT)")
    conn.execute(
        "CREATE TABLE Invoice "
        "(InvoiceId INTEGER PRIMARY KEY, CustomerId INTEGER, Total REAL)"
    )
    countries = [
        ("USA", 523.06),
        ("Canada", 303.96),
        ("France", 195.10),
        ("Brazil", 190.10),
        ("Germany", 156.48),
        ("UK", 112.86),
        ("Czech", 90.24),
        ("Portugal", 77.24),
    ]
    for idx, (country, total) in enumerate(countries, start=1):
        conn.execute("INSERT INTO Customer VALUES (?, ?)", (idx, country))
        conn.execute("INSERT INTO Invoice VALUES (?, ?, ?)", (idx, idx, total))
    conn.commit()
    conn.close()

    engine = create_engine(f"sqlite:///{db_file}")
    fk = ForeignKeyInfo(
        source_table="Invoice",
        source_column="CustomerId",
        referenced_table="Customer",
        referenced_column="CustomerId",
    )
    schema = SchemaResponse(
        database=DatabaseMetadata(
            database_type="sqlite",
            database_name="Chinook",
            connection_status="connected",
            table_count=2,
        ),
        relationships=[fk],
        tables=[
            TableInfo(
                name="Customer",
                column_count=2,
                row_count=8,
                primary_key=["CustomerId"],
                foreign_keys=[],
                columns=[
                    _col("CustomerId", "INTEGER", pk=True),
                    _col("Country", "TEXT"),
                ],
            ),
            TableInfo(
                name="Invoice",
                column_count=3,
                row_count=8,
                primary_key=["InvoiceId"],
                foreign_keys=[fk],
                columns=[
                    _col("InvoiceId", "INTEGER", pk=True),
                    _col("CustomerId", "INTEGER", fk="Customer.CustomerId"),
                    _col("Total", "REAL"),
                ],
            ),
        ],
    )
    ctx = demo_context()
    filtered = filter_schema(schema, ctx.policy(schema))
    validator = SqlValidator(filtered, ctx.policy(schema))
    return db_file, engine, filtered, validator


class _LiveSqliteMCP:
    def __init__(
        self,
        db_file: Path,
        schema: SchemaResponse,
        validator: SqlValidator,
    ) -> None:
        self.schema = schema
        self.validator = validator
        self.executor = QueryExecutionService(
            f"sqlite:///{db_file.as_posix()}",
            lambda: schema,
            policy_factory=lambda s: demo_context().policy(s),
        )
        self.discovered_names = (
            "list_tables",
            "get_database_schema",
            "get_table_details",
            "generate_sql",
            "validate_sql",
            "execute_safe_query",
        )
        self.generate_calls = 0
        self.generated_sql_override: str | None = None

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    async def call(self, name: str, args: dict | None = None) -> dict:
        args = args or {}
        if name == "list_tables":
            return TablesResponse(
                database=self.schema.database,
                tables=[
                    TableSummary(
                        name=t.name, column_count=len(t.columns), row_count=t.row_count
                    )
                    for t in self.schema.tables
                ],
            ).model_dump()
        if name == "get_database_schema":
            return self.schema.model_dump()
        if name == "get_table_details":
            for t in self.schema.tables:
                if t.name == args.get("table_name"):
                    return t.model_dump()
            raise ValueError("unknown table")
        if name == "generate_sql":
            self.generate_calls += 1
            sql = self.generated_sql_override or (
                "SELECT c.Country, SUM(i.Total) AS total_revenue "
                "FROM Customer c JOIN Invoice i ON c.CustomerId = i.CustomerId "
                "GROUP BY c.Country ORDER BY total_revenue DESC LIMIT 5"
            )
            return {
                "request_id": "test-gen-req",
                "status": "generated",
                "question": args.get("question", ""),
                "sql": sql,
                "explanation": "Top 5 countries by total invoice revenue.",
                "dialect": "sqlite",
                "latency_ms": 1.0,
                "validation_status": "unvalidated",
                "execution_status": "not_executed",
                "model": "mock-model",
                "usage": {"input_tokens": 20, "output_tokens": 10, "total_tokens": 30},
                "provider_attempts": [],
            }
        if name == "validate_sql":
            return self.validator.validate(args["sql"]).model_dump()
        if name == "execute_safe_query":
            validation, rows, elapsed = self.executor.execute(
                args["sql"], request_id="test-req"
            )
            return {
                **rows.model_dump(),
                "request_id": "test-req",
                "status": "completed",
                "validation": validation.model_dump(),
                "execution_latency_ms": elapsed,
                "db_acquire_ms": 0.5,
            }
        raise ValueError(f"unexpected tool: {name}")


class _IntentModel:
    def __init__(self, decision: IntentDecision | None = None) -> None:
        self.calls = 0
        self.decision = decision or IntentDecision(intent="analytical_query")

    async def generate_structured(self, prompt, schema_cls):
        self.calls += 1
        return (
            self.decision,
            "mock-intent-model",
            SimpleNamespace(input_tokens=10, output_tokens=5, total_tokens=15),
        )


def test_detect_reorder_request_boundaries():
    assert detect_reorder_request("Show the same results in ascending order.") == "asc"
    assert detect_reorder_request("Sort it in ascending order.") == "asc"
    assert detect_reorder_request("Order those descending.") == "desc"
    assert detect_reorder_request("Lowest first.") == "asc"
    assert detect_reorder_request("Highest first.") == "desc"
    assert detect_reorder_request("Reverse the order.") == "reverse"

    # Ignore subset changes, filters, column changes, or chart switches.
    for non_reorder in (
        "Now show the bottom 5 countries.",
        "Show the top 10 in ascending order.",
        "Sort it by country name ascending.",
        "Exclude USA and show in ascending order.",
        "Show that as a table.",
        "Show the lowest 5 countries by revenue.",
        "What about last month in ascending order?",
        "Delete those in ascending order.",
    ):
        assert detect_reorder_request(non_reorder) is None, non_reorder


def test_top5_ascending_and_reverse_preserve_exact_subset_on_sqlite(
    tmp_path: Path, monkeypatch
):
    monkeypatch.setattr(settings, "agent_allow_external_results", False)
    db_file, engine, schema, validator = _build_revenue_db(tmp_path)
    mcp = _LiveSqliteMCP(db_file, schema, validator)
    model = _IntentModel()
    store = ConversationStore(ttl_seconds=60.0)
    cache = QueryPlanCache()

    try:
        # Turn 1: top 5 descending
        svc1 = AgentService(
            client_factory=lambda: mcp,
            model=model,
            context=demo_context(),
            owner_id=USER_A,
            session_id="sess-sort",
            conv_store=store,
            plan_cache=cache,
        )
        res1 = asyncio.run(
            svc1.ask(
                AgentAskRequest(
                    question="Show the top 5 countries by total invoice revenue.",
                    session_id="sess-sort",
                )
            )
        )
        assert res1.status == "completed"
        assert [r[0] for r in res1.result.rows] == [
            "USA",
            "Canada",
            "France",
            "Brazil",
            "Germany",
        ]
        assert model.calls == 1
        assert mcp.generate_calls == 1

        # Turn 2: reorder ascending — keeps exact top 5 with zero LLM calls.
        svc2 = AgentService(
            client_factory=lambda: mcp,
            model=model,
            context=demo_context(),
            owner_id=USER_A,
            session_id="sess-sort",
            conv_store=store,
            plan_cache=cache,
        )
        res2 = asyncio.run(
            svc2.ask(
                AgentAskRequest(
                    question="Show the same results in ascending order.",
                    session_id="sess-sort",
                )
            )
        )
        assert res2.status == "completed"
        assert [r[0] for r in res2.result.rows] == [
            "Germany",
            "Brazil",
            "France",
            "Canada",
            "USA",
        ]
        assert [r[1] for r in res2.result.rows] == [
            156.48,
            190.10,
            195.10,
            303.96,
            523.06,
        ]
        assert res2.context is not None
        assert res2.context.turn_type == "followup"
        assert res2.context.context_used is True
        assert res2.metrics.skipped_llm_calls == 2
        assert res2.metrics.cache_status == "not_applicable"
        assert res2.metrics.model_identifier is None
        assert model.calls == 1
        assert mcp.generate_calls == 1
        assert "_dp_ranked" in res2.sql

        # Turn 3: reverse descending — unwraps cleanly without nesting _dp_ranked.
        svc3 = AgentService(
            client_factory=lambda: mcp,
            model=model,
            context=demo_context(),
            owner_id=USER_A,
            session_id="sess-sort",
            conv_store=store,
            plan_cache=cache,
        )
        res3 = asyncio.run(
            svc3.ask(
                AgentAskRequest(
                    question="Reverse the order.",
                    session_id="sess-sort",
                )
            )
        )
        assert res3.status == "completed"
        assert [r[0] for r in res3.result.rows] == [
            "USA",
            "Canada",
            "France",
            "Brazil",
            "Germany",
        ]
        assert res3.sql.lower().count("_dp_ranked") == 1  # single subquery alias
        assert res3.sql.lower().count("from (") == 1
        assert model.calls == 1
        assert mcp.generate_calls == 1
    finally:
        engine.dispose()


def test_rewrite_sql_order_postgresql_cte_and_no_limit():
    schema = _make_pg_ecommerce_schema()
    validator = SqlValidator(schema, postgres_policy_for_schema(schema))

    # CTE + LIMIT: keeps LIMIT 5, puts _dp_ranked as final CTE, no nesting.
    cte_sql = (
        "WITH cat_orders AS ("
        "SELECT c.name AS category_name, COUNT(o.id) AS total_orders "
        "FROM public.categories c "
        "JOIN public.products p ON p.category_id = c.id "
        "JOIN public.orders o ON o.id = p.id "
        "GROUP BY c.name"
        ") "
        "SELECT category_name, total_orders FROM cat_orders "
        "ORDER BY total_orders DESC LIMIT 5"
    )
    asc_sql = rewrite_sql_order(cte_sql, "asc", dialect="postgresql")
    assert asc_sql is not None
    assert validator.validate(asc_sql).allowed is True
    assert "LIMIT 5" in asc_sql
    assert "ORDER BY TOTAL_ORDERS ASC" in asc_sql.upper()

    desc_again = rewrite_sql_order(asc_sql, "reverse", dialect="postgresql")
    assert desc_again is not None
    assert validator.validate(desc_again).allowed is True
    assert desc_again.lower().count("_dp_ranked") == 2  # CTE def + FROM ref only
    assert "ORDER BY TOTAL_ORDERS DESC" in desc_again.upper()

    # Query without LIMIT flips outer ORDER BY directly without adding _dp_ranked.
    no_limit = (
        "SELECT c.name AS category_name, COUNT(o.id) AS total_orders "
        "FROM public.categories c "
        "JOIN public.products p ON p.category_id = c.id "
        "JOIN public.orders o ON o.id = p.id "
        "GROUP BY c.name ORDER BY total_orders DESC"
    )
    flipped = rewrite_sql_order(no_limit, "asc", dialect="postgresql")
    assert flipped is not None
    assert "_dp_ranked" not in flipped
    assert validator.validate(flipped).allowed is True
    assert "ORDER BY TOTAL_ORDERS ASC" in flipped.upper()


@pytest.mark.parametrize(
    "explicit_question",
    [
        "Show the return rate by product category, based on the number of orders.",
        "What is the return rate by category using total quantity?",
        "Calculate refund rate by month as a share of total revenue.",
        "What is the conversion rate by channel based on unique users?",
        "What is the error rate per request?",
        (
            "Show cancellation rate by region defined as cancelled "
            "divided by total orders."
        ),
    ],
)
def test_explicit_rate_definitions_execute_without_clarification(
    tmp_path: Path, monkeypatch, explicit_question: str
):
    monkeypatch.setattr(settings, "agent_allow_external_results", False)
    db_file, engine, schema, validator = _build_revenue_db(tmp_path)
    mcp = _LiveSqliteMCP(db_file, schema, validator)
    model = _IntentModel()
    store = ConversationStore(ttl_seconds=60.0)
    cache = QueryPlanCache()

    try:
        svc = AgentService(
            client_factory=lambda: mcp,
            model=model,
            context=demo_context(),
            owner_id=USER_A,
            session_id="sess-explicit-rate",
            conv_store=store,
            plan_cache=cache,
        )
        res = asyncio.run(
            svc.ask(
                AgentAskRequest(
                    question=explicit_question,
                    session_id="sess-explicit-rate",
                )
            )
        )
        assert res.status == "completed"
        assert res.intent == "analytical_query"
        assert model.calls == 1
        assert mcp.generate_calls == 1
    finally:
        engine.dispose()


@pytest.mark.parametrize(
    "ambiguous_question",
    [
        "What is the return rate by category?",
        "Show the return rate by product category.",
        "Show the return rate based on product category.",
        "What is the return rate by order status?",
        "What is the conversion rate by channel?",
        "Show profit margin by product.",
    ],
)
def test_ambiguous_rate_questions_still_clarify(
    tmp_path: Path, monkeypatch, ambiguous_question: str
):
    monkeypatch.setattr(settings, "agent_allow_external_results", False)
    db_file, engine, schema, validator = _build_revenue_db(tmp_path)
    mcp = _LiveSqliteMCP(db_file, schema, validator)
    model = _IntentModel()
    store = ConversationStore(ttl_seconds=60.0)
    cache = QueryPlanCache()

    try:
        svc = AgentService(
            client_factory=lambda: mcp,
            model=model,
            context=demo_context(),
            owner_id=USER_A,
            session_id="sess-ambig-rate",
            conv_store=store,
            plan_cache=cache,
        )
        res = asyncio.run(
            svc.ask(
                AgentAskRequest(
                    question=ambiguous_question,
                    session_id="sess-ambig-rate",
                )
            )
        )
        assert res.status == "clarification_required"
        assert res.context is not None
        assert res.context.pending_clarification is True
        assert model.calls == 0
        assert mcp.generate_calls == 0
    finally:
        engine.dispose()


def test_clarification_followup_and_non_additive_percentage_analysis(
    tmp_path: Path, monkeypatch
):
    monkeypatch.setattr(settings, "agent_allow_external_results", False)
    db_file, engine, schema, validator = _build_revenue_db(tmp_path)
    mcp = _LiveSqliteMCP(db_file, schema, validator)
    model = _IntentModel()
    store = ConversationStore(ttl_seconds=60.0)
    cache = QueryPlanCache()

    try:
        svc1 = AgentService(
            client_factory=lambda: mcp,
            model=model,
            context=demo_context(),
            owner_id=USER_A,
            session_id="sess-clar",
            conv_store=store,
            plan_cache=cache,
        )
        clar = asyncio.run(
            svc1.ask(
                AgentAskRequest(
                    question="What is the return rate by category?",
                    session_id="sess-clar",
                )
            )
        )
        assert clar.status == "clarification_required"

        svc2 = AgentService(
            client_factory=lambda: mcp,
            model=model,
            context=demo_context(),
            owner_id=USER_A,
            session_id="sess-clar",
            conv_store=store,
            plan_cache=cache,
        )
        res = asyncio.run(
            svc2.ask(
                AgentAskRequest(
                    question="Quantity-based.",
                    session_id="sess-clar",
                )
            )
        )
        assert res.status == "completed"
        assert res.context is not None
        assert res.context.turn_type == "clarification_response"
        assert res.context.context_used is True

        # Non-additive percentage and event-level quantity proxy warnings stay intact.
        summary = analyze_query_result(
            "What is the return rate by category? [Refinements: Quantity-based.]",
            (
                "SELECT c.name AS category, "
                "ROUND(100.0 * SUM(CASE WHEN r.order_id IS NOT NULL "
                "THEN oi.quantity ELSE 0 END) "
                "/ NULLIF(SUM(oi.quantity), 0), 2) AS return_rate_pct "
                "FROM public.categories c "
                "JOIN public.products p ON p.category_id = c.id "
                "JOIN public.order_items oi ON oi.product_id = p.id "
                "JOIN public.orders o ON o.id = oi.order_id "
                "LEFT JOIN public.returns r ON r.order_id = o.id GROUP BY c.name"
            ),
            QueryRows(
                columns=["category", "return_rate_pct"],
                rows=[["Electronics", 12.5], ["Books", 4.0]],
                returned_row_count=2,
                truncated=False,
            ),
            dialect="postgresql",
        )
        assert summary.recommended_chart.y_key == "return_rate_pct"
        assert not any("total" in k.label.lower() for k in summary.kpis)
        assert any(
            "event-level" in w.lower() or "full line quantities" in w.lower()
            for w in summary.warnings
        )
    finally:
        engine.dispose()


def test_reorder_ties_nulls_aliases_offset_recursive_and_collision(tmp_path: Path):
    # 1. Multiple ORDER BY columns, tied values, and LIMIT/OFFSET on live SQLite.
    db_file = tmp_path / "ties.sqlite"
    conn = sqlite3.connect(db_file)
    conn.execute("CREATE TABLE Sales (Country TEXT, Revenue REAL)")
    conn.executemany(
        "INSERT INTO Sales VALUES (?, ?)",
        [
            ("USA", 500.0),
            ("Canada", 300.0),
            ("Brazil", 300.0),
            ("France", 200.0),
            ("Germany", 100.0),
        ],
    )
    conn.commit()
    conn.close()

    base = (
        'SELECT Country AS "Country Name", Revenue '
        "FROM Sales ORDER BY Revenue DESC, Country ASC LIMIT 3 OFFSET 1"
    )
    asc_sql = rewrite_sql_order(base, "asc", dialect="sqlite")
    assert asc_sql is not None
    rev_sql = rewrite_sql_order(asc_sql, "reverse", dialect="sqlite")
    assert rev_sql is not None
    rev_twice = rewrite_sql_order(rev_sql, "reverse", dialect="sqlite")
    assert rev_twice is not None

    conn = sqlite3.connect(db_file)
    try:
        orig_rows = conn.execute(base).fetchall()
        asc_rows = conn.execute(asc_sql).fetchall()
        rev_rows = conn.execute(rev_sql).fetchall()
        twice_rows = conn.execute(rev_twice).fetchall()
    finally:
        conn.close()

    # Window is rows 2..4: Brazil(300), Canada(300), France(200)
    assert orig_rows == [("Brazil", 300.0), ("Canada", 300.0), ("France", 200.0)]
    # asc flips primary (Revenue) and keeps secondary tie-breaker (Country ASC)
    assert asc_rows == [("France", 200.0), ("Brazil", 300.0), ("Canada", 300.0)]
    # reverse inverts both columns (exact visual reverse of asc)
    assert rev_rows == [("Canada", 300.0), ("Brazil", 300.0), ("France", 200.0)]
    assert twice_rows == asc_rows

    # 2. NULLS FIRST / NULLS LAST preserved on asc and inverted on reverse.
    schema = _make_pg_ecommerce_schema()
    validator = SqlValidator(schema, postgres_policy_for_schema(schema))
    nulls_sql = (
        "SELECT name, id FROM public.categories ORDER BY name DESC NULLS LAST LIMIT 5"
    )
    nulls_asc = rewrite_sql_order(nulls_sql, "asc", dialect="postgresql")
    assert nulls_asc is not None
    assert "NULLS LAST" in nulls_asc.upper()
    assert validator.validate(nulls_asc).allowed is True

    nulls_rev = rewrite_sql_order(nulls_asc, "reverse", dialect="postgresql")
    assert nulls_rev is not None
    # Inner keeps DESC NULLS LAST; outer flips ASC NULLS LAST to DESC (NULLS FIRST).
    inner_part, outer_part = nulls_rev.upper().split("AS _DP_RANKED")
    assert "NULLS LAST" in inner_part
    assert "ORDER BY NAME DESC" in outer_part
    assert "NULLS LAST" not in outer_part
    assert validator.validate(nulls_rev).allowed is True

    # 3. _dp_ranked CTE name collision uses _dp_ranked_2 and unwraps safely.
    collision_sql = (
        "WITH _dp_ranked AS (SELECT id, name FROM public.categories) "
        "SELECT id, name FROM _dp_ranked ORDER BY id DESC LIMIT 3"
    )
    col_asc = rewrite_sql_order(collision_sql, "asc", dialect="postgresql")
    assert col_asc is not None
    assert "_dp_ranked_2" in col_asc.lower()
    assert "WITH _dp_ranked AS" in col_asc or "WITH _DP_RANKED AS" in col_asc.upper()
    assert validator.validate(col_asc).allowed is True

    col_rev = rewrite_sql_order(col_asc, "reverse", dialect="postgresql")
    assert col_rev is not None
    assert "_dp_ranked_3" not in col_rev.lower()
    assert col_rev.lower().count("_dp_ranked_2") == 2
    assert validator.validate(col_rev).allowed is True

    # 4. WITH RECURSIVE preserved.
    rec_sql = (
        "WITH RECURSIVE cat_cte AS ("
        "SELECT id, name FROM public.categories"
        ") SELECT id, name FROM cat_cte ORDER BY id DESC LIMIT 2"
    )
    rec_asc = rewrite_sql_order(rec_sql, "asc", dialect="postgresql")
    assert rec_asc is not None
    assert rec_asc.upper().startswith("WITH RECURSIVE ")


@pytest.mark.parametrize(
    "unsupported_sql",
    [
        "SELECT Country FROM Customer UNION SELECT Country FROM Customer",
        "SELECT * FROM Customer ORDER BY Country DESC LIMIT 5",
        "SELECT c.* FROM Customer c ORDER BY c.Country DESC LIMIT 5",
        "SELECT Country, Country FROM Customer ORDER BY Country DESC LIMIT 5",
        (
            "SELECT c.Country, SUM(i.Total) AS rev FROM Customer c "
            "JOIN Invoice i ON c.CustomerId = i.CustomerId "
            "GROUP BY c.Country ORDER BY rev DESC, COUNT(*) ASC LIMIT 5"
        ),
        "SELECT Country FROM Customer LIMIT 5",
        "NOT VALID SQL",
    ],
)
def test_rewrite_sql_order_unsupported_structures_return_none(unsupported_sql: str):
    assert rewrite_sql_order(unsupported_sql, "asc", dialect="sqlite") is None


def test_deterministic_reorder_enforces_isolation_and_live_policy(
    tmp_path: Path, monkeypatch
):
    monkeypatch.setattr(settings, "agent_allow_external_results", False)
    db_file, engine, schema, validator = _build_revenue_db(tmp_path)
    mcp = _LiveSqliteMCP(db_file, schema, validator)
    model = _IntentModel()
    store = ConversationStore(ttl_seconds=60.0)
    cache = QueryPlanCache()
    user_b = UUID("00000000-0000-0000-0000-0000000000bb")

    try:
        # User A executes Turn 1 on demo.
        svc_a = AgentService(
            client_factory=lambda: mcp,
            model=model,
            context=demo_context(),
            owner_id=USER_A,
            session_id="shared-sess",
            conv_store=store,
            plan_cache=cache,
        )
        res_a = asyncio.run(
            svc_a.ask(
                AgentAskRequest(
                    question="Show the top 5 countries by total invoice revenue.",
                    session_id="shared-sess",
                )
            )
        )
        assert res_a.status == "completed"

        # User B with the SAME session_id gets NO prior SQL and must clarify.
        svc_b = AgentService(
            client_factory=lambda: mcp,
            model=model,
            context=demo_context(),
            owner_id=user_b,
            session_id="shared-sess",
            conv_store=store,
            plan_cache=cache,
        )
        res_b = asyncio.run(
            svc_b.ask(
                AgentAskRequest(
                    question="Show the same results in ascending order.",
                    session_id="shared-sess",
                )
            )
        )
        assert res_b.status == "clarification_required"
        assert res_b.context is not None
        assert res_b.context.context_used is False

        # Reorder is rejected live if a referenced table is no longer permitted.
        restricted_policy = demo_context().policy(schema)
        empty_validator = SqlValidator(
            schema,
            restricted_policy.__class__(
                allowed_tables=frozenset({"Customer"}),
                supported_functions=restricted_policy.supported_functions,
                version=restricted_policy.version,
            ),
        )
        restricted_mcp = _LiveSqliteMCP(db_file, schema, empty_validator)
        svc_restricted = AgentService(
            client_factory=lambda: restricted_mcp,
            model=model,
            context=demo_context(),
            owner_id=USER_A,
            session_id="shared-sess",
            conv_store=store,
            plan_cache=cache,
        )
        res_rej = asyncio.run(
            svc_restricted.ask(
                AgentAskRequest(
                    question="Show the same results in ascending order.",
                    session_id="shared-sess",
                )
            )
        )
        assert res_rej.status == "rejected"
        assert res_rej.result is None
    finally:
        engine.dispose()


@pytest.mark.parametrize(
    "ambiguous_question",
    [
        "What is the return rate by customer segment?",
        "What is the refund rate by region?",
        "What is the return rate per month?",
        "What is the return rate by order_id?",
        "What is the churn rate by plan?",
        "What is the return rate based on status?",
        "What is the return rate based on the last month?",
    ],
)
def test_additional_ambiguous_rate_questions_still_clarify(
    tmp_path: Path, monkeypatch, ambiguous_question: str
):
    monkeypatch.setattr(settings, "agent_allow_external_results", False)
    db_file, engine, schema, validator = _build_revenue_db(tmp_path)
    mcp = _LiveSqliteMCP(db_file, schema, validator)
    model = _IntentModel()
    store = ConversationStore(ttl_seconds=60.0)
    cache = QueryPlanCache()

    try:
        svc = AgentService(
            client_factory=lambda: mcp,
            model=model,
            context=demo_context(),
            owner_id=USER_A,
            session_id="sess-ambig-extra",
            conv_store=store,
            plan_cache=cache,
        )
        res = asyncio.run(
            svc.ask(
                AgentAskRequest(
                    question=ambiguous_question,
                    session_id="sess-ambig-extra",
                )
            )
        )
        assert res.status == "clarification_required"
        assert model.calls == 0
        assert mcp.generate_calls == 0
    finally:
        engine.dispose()
