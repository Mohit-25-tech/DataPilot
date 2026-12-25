"""Focused regression tests for Phase 13F.2 SQL accuracy and PG compatibility."""

from __future__ import annotations

from uuid import UUID

from app.database_schemas import (
    ColumnInfo,
    DatabaseMetadata,
    SchemaResponse,
    TableInfo,
)
from app.query_plan_cache import PLAN_CACHE_VERSION, make_query_plan_key
from app.result_analysis import analyze_query_result
from app.security_schemas import QueryRows
from app.sql_policy import postgres_policy_for_schema
from app.sql_validator import SqlValidator


def _col(name: str, data_type: str, *, pk: bool = False) -> ColumnInfo:
    return ColumnInfo(
        name=name,
        data_type=data_type,
        nullable=False,
        is_primary_key=pk,
        default=None,
        foreign_key=None,
    )


def _tbl(name: str, cols: list[ColumnInfo]) -> TableInfo:
    return TableInfo(
        name=name,
        column_count=len(cols),
        row_count=None,
        primary_key=[c.name for c in cols if c.is_primary_key],
        foreign_keys=[],
        columns=cols,
    )


def _ecommerce_schema() -> SchemaResponse:
    tables = [
        _tbl("categories", [_col("id", "BIGINT", pk=True), _col("name", "TEXT")]),
        _tbl(
            "products",
            [_col("id", "BIGINT", pk=True), _col("category_id", "BIGINT")],
        ),
        _tbl(
            "orders",
            [
                _col("id", "BIGINT", pk=True),
                _col("status", "TEXT"),
                _col("ordered_at", "TIMESTAMPTZ"),
            ],
        ),
        _tbl(
            "order_items",
            [
                _col("id", "BIGINT", pk=True),
                _col("order_id", "BIGINT"),
                _col("product_id", "BIGINT"),
                _col("quantity", "INTEGER"),
            ],
        ),
        _tbl("returns", [_col("id", "BIGINT", pk=True), _col("order_id", "BIGINT")]),
    ]
    return SchemaResponse(
        database=DatabaseMetadata(
            database_type="postgresql",
            database_name="postgres",
            connection_status="connected",
            table_count=len(tables),
        ),
        tables=tables,
        relationships=[],
    )


def test_postgres_filter_where_and_interval_allowed():
    schema = _ecommerce_schema()
    policy = postgres_policy_for_schema(
        schema,
        allowed_schemas=("public",),
        allowed_tables=("categories", "products", "orders", "order_items", "returns"),
    )
    validator = SqlValidator(schema, policy)
    allowed_queries = [
        (
            "SELECT c.name AS category_name, "
            "COUNT(oi.id) FILTER (WHERE r.id IS NOT NULL) AS returned_items "
            "FROM categories c "
            "LEFT JOIN products p ON p.category_id = c.id "
            "LEFT JOIN order_items oi ON oi.product_id = p.id "
            "LEFT JOIN returns r ON r.order_id = oi.order_id "
            "GROUP BY c.name"
        ),
        (
            "SELECT c.name AS category_name, "
            "ROUND(100.0 * COALESCE(SUM(oi.quantity) "
            "FILTER (WHERE r.id IS NOT NULL), 0) "
            "/ NULLIF(SUM(oi.quantity), 0), 2) AS return_rate_pct "
            "FROM categories c "
            "LEFT JOIN products p ON p.category_id = c.id "
            "LEFT JOIN order_items oi ON oi.product_id = p.id "
            "LEFT JOIN returns r ON r.order_id = oi.order_id "
            "GROUP BY c.name"
        ),
        (
            "SELECT COUNT(DISTINCT r.order_id) FILTER (WHERE o.status = 'returned') "
            "AS returned_orders FROM returns r JOIN orders o ON o.id = r.order_id"
        ),
        (
            "SELECT COUNT(o.id) AS recent_orders FROM orders o "
            "WHERE o.ordered_at >= CURRENT_DATE - INTERVAL '12 months'"
        ),
    ]
    for sql in allowed_queries:
        res = validator.validate(sql)
        assert res.allowed is True, f"Expected allowed for: {sql} -> {res.violations}"


def test_filter_clause_preserves_all_security_guardrails():
    schema = _ecommerce_schema()
    policy = postgres_policy_for_schema(
        schema,
        allowed_schemas=("public",),
        allowed_tables=("orders",),
    )
    validator = SqlValidator(schema, policy)
    blocked = [
        (
            "SELECT COUNT(id) FILTER (WHERE pg_sleep(1) IS NULL) FROM orders",
            "FORBIDDEN_FUNCTION",
        ),
        (
            "SELECT COUNT(id) FILTER (WHERE (SELECT COUNT(*) FROM returns) > 0) "
            "FROM orders",
            "RESTRICTED_TABLE",
        ),
        ("SELECT id FROM orders FOR UPDATE", "UNSUPPORTED_SYNTAX"),
        ("SELECT id INTO temp_orders FROM orders", "UNSUPPORTED_SYNTAX"),
        ("DELETE FROM orders", "FORBIDDEN_OPERATION"),
        ("SELECT id FROM otherdb.public.orders", "UNSUPPORTED_SYNTAX"),
    ]
    for sql, expected in blocked:
        res = validator.validate(sql)
        assert res.allowed is False, f"Expected blocked for: {sql}"
        assert res.violations[0].code == expected


def test_plan_cache_key_includes_version_prefix():
    key = make_query_plan_key(
        owner_id=UUID("00000000-0000-0000-0000-0000000000aa"),
        connection_id="demo",
        credential_version=0,
        dialect="postgresql",
        question="How many orders?",
        schema_fingerprint="sfp",
        policy_fingerprint="pfp",
    )
    assert key[-1] == f"v{PLAN_CACHE_VERSION}:pfp"


def test_result_analysis_avoids_repetitive_category_name_tie_phrasing():
    all_tied_rows = QueryRows(
        columns=["category_name", "returned_item_count"],
        rows=[
            ["Books & Media", 500],
            ["Home & Kitchen", 500],
            ["Toys & Games", 500],
        ],
        returned_row_count=3,
        truncated=False,
    )
    summary_all = analyze_query_result(
        "How many returned order items are in each category?",
        "SELECT c.name AS category_name, COUNT(oi.id) AS returned_item_count "
        "FROM categories c GROUP BY c.name",
        all_tied_rows,
        dialect="postgresql",
    )
    assert "category names" not in summary_all.answer.lower()
    assert summary_all.answer.startswith("All 3 categories tied")

    partial_tied_rows = QueryRows(
        columns=["category_name", "return_rate_pct"],
        rows=[
            ["Books & Media", 33.33],
            ["Home & Kitchen", 33.33],
            ["Toys & Games", 33.33],
            ["Apparel", 0.0],
        ],
        returned_row_count=4,
        truncated=False,
    )
    summary_partial = analyze_query_result(
        "What is the item return rate by category?",
        "SELECT c.name AS category_name, "
        "ROUND(100.0 * COUNT(r.id) / NULLIF(COUNT(oi.id), 0), 2) AS return_rate_pct "
        "FROM categories c LEFT JOIN products p ON p.category_id = c.id "
        "LEFT JOIN order_items oi ON oi.product_id = p.id "
        "LEFT JOIN returns r ON r.order_id = oi.order_id "
        "GROUP BY c.name",
        partial_tied_rows,
        dialect="postgresql",
    )
    assert "category names" not in summary_partial.answer.lower()
    assert summary_partial.answer.startswith("Across 4 categories, 3 tied")
    assert any("non-additive" in w.lower() for w in summary_partial.warnings)
