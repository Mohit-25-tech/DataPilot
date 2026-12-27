"""Lightweight, schema-agnostic analytical semantic checks for validated SQL ASTs.

Detects high-confidence structural defects (such as unused outer-joined tables
inside aggregate queries, or COUNT(*) over a LEFT JOIN when zero counts are
requested) without hardcoding domain schemas or rewriting ambiguous SQL.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

import sqlglot
from sqlglot import exp

from app.database_schemas import SchemaResponse

_ZERO_COUNT_INTENT = re.compile(
    r"\b(?:include|including|with|preserve|show|keep)\b.{0,30}"
    r"\b(?:zero|0|no\s+\w+|none|empty|unmatched)\b",
    re.I,
)
_AGG_TYPES = (exp.Count, exp.Sum, exp.Avg)


@dataclass(frozen=True)
class SemanticIssue:
    code: str
    message: str


def _table_alias(source: exp.Expression) -> str | None:
    if not isinstance(source, exp.Table) or not source.name:
        return None
    alias = source.alias
    return (alias or source.name).casefold()


def _column_refs_in(node: exp.Expression | None) -> set[tuple[str, str]]:
    """Return {(table_alias_lower_or_empty, column_name_lower)} inside a subtree."""
    if node is None:
        return set()
    return {
        (col.table.casefold() if col.table else "", col.name.casefold())
        for col in node.find_all(exp.Column)
        if col.name
    }


def _has_unconditional_aggregate(exprs: list[exp.Expression]) -> bool:
    for proj in exprs:
        for agg in proj.find_all(*_AGG_TYPES):
            # Ignore aggregates scoped by FILTER (WHERE ...) or CASE expressions.
            if isinstance(agg.parent, exp.Filter):
                continue
            if any(isinstance(a, exp.Case) for a in agg.find_all(exp.Case)):
                continue
            return True
    return False


def _has_unfiltered_count_star(exprs: list[exp.Expression]) -> bool:
    for proj in exprs:
        for agg in proj.find_all(exp.Count):
            if isinstance(agg.parent, exp.Filter):
                continue
            inner = agg.this
            if isinstance(inner, exp.Star):
                return True
            if isinstance(inner, exp.Literal) and inner.is_int:
                return True
    return False


def _unqualified_belongs_exclusively(
    col_name: str,
    target_table_name: str,
    select_tables: list[str],
    schema: SchemaResponse | None,
) -> bool:
    if schema is None:
        return False
    cols_by_table = {
        t.name.casefold(): {c.name.casefold() for c in t.columns} for t in schema.tables
    }
    target_cols = cols_by_table.get(target_table_name.casefold(), set())
    if col_name not in target_cols:
        return False
    other_has = any(
        tbl != target_table_name.casefold()
        and col_name in cols_by_table.get(tbl, set())
        for tbl in select_tables
    )
    return not other_has


def check_sql_semantics(
    question: str,
    sql: str | None,
    *,
    dialect: str = "sqlite",
    schema: SchemaResponse | None = None,
) -> SemanticIssue | None:
    """Return a high-confidence semantic issue, or None if the query looks sound."""
    if not sql or not sql.strip():
        return None
    read_dialect = "postgres" if dialect == "postgresql" else "sqlite"
    try:
        tree = sqlglot.parse_one(sql, read=read_dialect)
    except sqlglot.errors.SqlglotError:
        return None

    wants_zeros = bool(_ZERO_COUNT_INTENT.search(question))

    for select_node in tree.find_all(exp.Select):
        joins = list(select_node.args.get("joins") or [])
        if not joins:
            continue
        left_joins = [
            j
            for j in joins
            if (j.side or "").upper() == "LEFT" and isinstance(j.this, exp.Table)
        ]
        if not left_joins:
            continue

        # Collect all table names in this SELECT scope for unqualified column checks.
        from_clause = select_node.args.get("from_") or select_node.args.get("from")
        scope_tables: list[str] = []
        if from_clause is not None and isinstance(from_clause.this, exp.Table):
            scope_tables.append(from_clause.this.name.casefold())
        for j in joins:
            if isinstance(j.this, exp.Table) and j.this.name:
                scope_tables.append(j.this.name.casefold())

        # Collect references across SELECT, WHERE, HAVING, GROUP BY, and ORDER BY.
        clause_refs: set[tuple[str, str]] = set()
        for proj in select_node.expressions:
            clause_refs |= _column_refs_in(proj)
        for key in ("where", "having", "group", "order"):
            clause_refs |= _column_refs_in(select_node.args.get(key))

        # Check 1 (specific): COUNT(*)/COUNT(1) over a LEFT JOIN when zero counts are
        # requested returns 1 instead of 0 for unmatched left-side rows.
        if wants_zeros and _has_unfiltered_count_star(select_node.expressions):
            return SemanticIssue(
                code="COUNT_STAR_WITH_ZERO_PRESERVATION",
                message=(
                    "COUNT(*) / COUNT(1) after a LEFT JOIN counts unmatched rows as "
                    "1 instead of 0. Count a non-null column from the matched "
                    "right-side table (or use FILTER (WHERE right.id IS NOT NULL)) "
                    "to preserve zero counts accurately."
                ),
            )

        # Check 2: Outer-joined table never referenced outside its own ON clause
        # inside an aggregate query (drops event filter or introduces silent fan-out).
        if _has_unconditional_aggregate(select_node.expressions):
            for join in left_joins:
                alias = _table_alias(join.this)
                if not alias:
                    continue
                table_name = join.this.name.casefold()
                other_on_refs: set[tuple[str, str]] = set()
                for other in joins:
                    if other is not join:
                        other_on_refs |= _column_refs_in(other.args.get("on"))
                all_external_refs = clause_refs | other_on_refs
                qualified_used = any(
                    tbl == alias for tbl, _col in all_external_refs if tbl
                )
                if qualified_used:
                    continue
                unqualified_used = any(
                    _unqualified_belongs_exclusively(
                        col, table_name, scope_tables, schema
                    )
                    for tbl, col in all_external_refs
                    if not tbl
                )
                if unqualified_used:
                    continue
                return SemanticIssue(
                    code="UNUSED_OUTER_JOIN_IN_AGGREGATION",
                    message=(
                        f"Outer-joined table '{join.this.name}' is not referenced in "
                        "SELECT, WHERE, HAVING, GROUP BY, ORDER BY, or another join's "
                        "ON clause. If measuring matched events, aggregate the joined "
                        "table column or apply FILTER (WHERE ...) / CASE WHEN so "
                        "unmatched left-side rows are not counted; otherwise remove "
                        "the unused join to prevent fan-out."
                    ),
                )

    return None
