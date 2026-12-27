"""Regression tests for Phase 15E analytical metadata and refusal guidance."""

from __future__ import annotations

from app.conversation_context import rewrite_sql_order
from app.result_analysis import analyze_query_result
from app.security_schemas import QueryRows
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
