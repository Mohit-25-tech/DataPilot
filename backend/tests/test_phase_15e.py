"""Regression tests for Phase 15E analytical metadata and refusal guidance."""

from __future__ import annotations

import asyncio
from contextlib import contextmanager
from decimal import Decimal

import app.observability as obs
from app.conversation_context import rewrite_sql_order
from app.core.config import Settings, settings
from app.database_schemas import (
    ColumnInfo,
    DatabaseMetadata,
    SchemaResponse,
    TableInfo,
)
from app.llm import GenerationPrompt
from app.llm_router import LLMRouter
from app.query_schemas import ModelDraft, TokenUsage
from app.result_analysis import analyze_query_result
from app.security_schemas import QueryRows
from app.sql_semantics import check_sql_semantics
from app.text_to_sql_prompt import SYSTEM_INSTRUCTION


def test_reordered_subquery_preserves_limit_warning_and_returned_total():
    original_sql = (
        "SELECT c.Country, SUM(i.Total) AS total_revenue "
        "FROM Customer c JOIN Invoice i ON c.CustomerId = i.CustomerId "
        "GROUP BY c.Country ORDER BY total_revenue DESC LIMIT 5"
    )
    reordered_sql = rewrite_sql_order(original_sql, "asc", dialect="sqlite")
    assert reordered_sql is not None

    rows = QueryRows(
        columns=["Country", "total_revenue"],
        rows=[
            ["Germany", 156.48],
            ["Brazil", 190.10],
            ["France", 195.10],
            ["Canada", 303.96],
            ["USA", 523.06],
        ],
        returned_row_count=5,
        truncated=False,
    )
    summary = analyze_query_result(
        "Show the top 5 countries by total invoice revenue. "
        "[Refinements: Show the same results in ascending order.]",
        reordered_sql,
        rows,
        dialect="sqlite",
    )
    assert any("LIMIT" in warning for warning in summary.warnings)
    kpi_labels = [kpi.label for kpi in summary.kpis]
    assert "Returned total" in kpi_labels
    assert "Total" not in kpi_labels


def test_reordered_cte_and_collision_preserve_non_additive_and_limit_warnings():
    cte_sql = (
        "WITH _dp_ranked AS ("
        "SELECT name, id FROM public.categories"
        ") "
        "SELECT name, AVG(id) AS avg_id FROM _dp_ranked "
        "GROUP BY name ORDER BY avg_id DESC LIMIT 3"
    )
    reordered_sql = rewrite_sql_order(cte_sql, "asc", dialect="postgresql")
    assert reordered_sql is not None
    assert "_dp_ranked_2" in reordered_sql.lower()

    rows = QueryRows(
        columns=["name", "avg_id"],
        rows=[["Books", 2.0], ["Home", 4.0], ["Electronics", 8.0]],
        returned_row_count=3,
        truncated=False,
    )
    summary = analyze_query_result(
        "Show top 3 categories by average id. [Refinements: ascending order.]",
        reordered_sql,
        rows,
        dialect="postgresql",
    )
    assert any("LIMIT" in warning for warning in summary.warnings)
    kpi_labels = [kpi.label.lower() for kpi in summary.kpis]
    assert not any("total" in label for label in kpi_labels)


def test_prompt_explains_missing_granularity_without_inventing_proxies():
    assert "cannot_answer" in SYSTEM_INSTRUCTION
    assert "missing column or granularity" in SYSTEM_INSTRUCTION
    assert "do not substitute a proxy" in SYSTEM_INSTRUCTION
    assert "unless the user explicitly asks" in SYSTEM_INSTRUCTION


def test_consecutive_subquery_reorders_unwrap_without_nesting():
    original_sql = (
        "SELECT c.Country, SUM(i.Total) AS total_revenue "
        "FROM Customer c JOIN Invoice i ON c.CustomerId = i.CustomerId "
        "GROUP BY c.Country ORDER BY total_revenue DESC LIMIT 5"
    )
    asc_sql = rewrite_sql_order(original_sql, "asc", dialect="sqlite")
    assert asc_sql is not None
    desc_sql = rewrite_sql_order(asc_sql, "desc", dialect="sqlite")
    assert desc_sql is not None
    assert desc_sql.lower().count("_dp_ranked") == 1
    assert "DESC" in desc_sql.upper()


def test_sql_semantics_includes_base_from_table_in_scope():
    col = lambda name: ColumnInfo(  # noqa: E731
        name=name,
        data_type="INTEGER",
        nullable=False,
        is_primary_key=False,
        default=None,
        foreign_key=None,
    )
    schema = SchemaResponse(
        database=DatabaseMetadata(
            database_type="postgresql",
            database_name="test_db",
            connection_status="connected",
            table_count=2,
        ),
        relationships=[],
        tables=[
            TableInfo(
                name="orders",
                column_count=2,
                row_count=10,
                primary_key=["id"],
                foreign_keys=[],
                columns=[col("id"), col("status")],
            ),
            TableInfo(
                name="returns",
                column_count=2,
                row_count=2,
                primary_key=["id"],
                foreign_keys=[],
                columns=[col("id"), col("status")],
            ),
        ],
    )
    sql = (
        "SELECT COUNT(status) AS cnt "
        "FROM orders LEFT JOIN returns ON orders.id = returns.id"
    )
    issue = check_sql_semantics(
        "How many returns happened?",
        sql,
        dialect="postgresql",
        schema=schema,
    )
    assert issue is not None
    assert issue.code == "UNUSED_OUTER_JOIN_IN_AGGREGATION"


def test_verified_pricing_overrides_and_unknown_models():
    usage = TokenUsage(input_tokens=1_000, output_tokens=2_000, total_tokens=3_000)
    base_cfg = Settings(
        _env_file=None,
        LLM_MODEL="gemini-2.5-flash",
        GROQ_MODEL="openai/gpt-oss-120b",
        LLM_PRICING_USD_PER_MILLION=None,
    )
    router = LLMRouter("sql", config=base_cfg)
    assert router._price("groq", "openai/gpt-oss-120b", usage) == Decimal("0.00175")
    assert router._price("gemini", "gemini-2.5-flash", usage) == Decimal("0.0053")
    assert router._price("groq", "unknown-model", usage) is None

    override_cfg = base_cfg.model_copy(
        update={
            "llm_pricing_usd_per_million": (
                "groq/openai/gpt-oss-120b:1.00:2.00,gemini/gemini-2.5-flash:bad:rate"
            )
        }
    )
    override_router = LLMRouter("sql", config=override_cfg)
    assert override_router._price("groq", "openai/gpt-oss-120b", usage) == Decimal(
        "0.005"
    )
    assert override_router._price("gemini", "gemini-2.5-flash", usage) is None


def test_langfuse_generation_cost_breakdown_model_and_no_double_counting(monkeypatch):
    updates: list[dict] = []

    class _FakeObs:
        def update(self, **kwargs):
            updates.append(kwargs)

    class _FakeLangfuse:
        @contextmanager
        def start_as_current_observation(self, **_kwargs):
            yield _FakeObs()

    monkeypatch.setattr(obs, "_configured", True)
    monkeypatch.setattr(obs, "_langfuse", _FakeLangfuse())
    monkeypatch.setattr(settings, "observability_enabled", True)
    monkeypatch.setattr(settings, "groq_model", "openai/gpt-oss-120b")

    cost_counter = obs.LLM_COST.labels("groq", "openai/gpt-oss-120b", "sql")
    before = cost_counter._value.get()

    cfg = Settings(
        _env_file=None,
        GROQ_API_KEY="fake-key",
        GROQ_MODEL="openai/gpt-oss-120b",
        LLM_SQL_ROUTE="groq",
        LLM_PRICING_USD_PER_MILLION=None,
    )

    async def fake_ok(_provider, _key, _model, _prompt, _schema):
        return (
            ModelDraft(status="generated", sql="SELECT 1", explanation="ok"),
            "openai/gpt-oss-120b",
            TokenUsage(input_tokens=1_000, output_tokens=2_000, total_tokens=3_000),
        )

    router = LLMRouter("sql", config=cfg, provider_factory=fake_ok)
    asyncio.run(
        router.generate_structured(
            GenerationPrompt(system_instruction="sys", user_content="usr"), ModelDraft
        )
    )
    assert len(updates) == 1
    assert updates[0]["usage_details"] == {
        "input": 1_000,
        "output": 2_000,
        "total": 3_000,
    }
    assert updates[0]["cost_details"] == {
        "input": 0.00033,
        "output": 0.00142,
        "total": 0.00175,
    }
    assert router.attempts[0].estimated_cost_usd == Decimal("0.00175")
    assert round(cost_counter._value.get() - before, 8) == 0.00175

    # Missing usage must omit usage_details and cost_details (not record zeros).
    updates.clear()

    async def fake_no_usage(_provider, _key, _model, _prompt, _schema):
        return (
            ModelDraft(status="generated", sql="SELECT 1", explanation="ok"),
            "openai/gpt-oss-120b-snapshot",
            None,
        )

    router_no_usage = LLMRouter("sql", config=cfg, provider_factory=fake_no_usage)
    asyncio.run(
        router_no_usage.generate_structured(
            GenerationPrompt(system_instruction="sys", user_content="usr"), ModelDraft
        )
    )
    assert updates[0]["model"] == "openai/gpt-oss-120b-snapshot"
    assert "usage_details" not in updates[0]
    assert "cost_details" not in updates[0]
    assert router_no_usage.attempts[0].estimated_cost_usd is None
    assert round(cost_counter._value.get() - before, 8) == 0.00175
