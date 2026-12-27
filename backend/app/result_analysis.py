"""Deterministic, data-grounded analytical synthesis and chart recommendation.

Operates strictly on bounded query results and optional validated SQL AST
metadata. Never calls an LLM, MCP tool, or database. Treats all database
values as inert, untrusted data.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from decimal import Decimal
from time import perf_counter
from typing import Any

import sqlglot
from sqlglot import exp

from app.agent_schemas import (
    AnalyticalInsight,
    AnalyticalKpi,
    AnalyticalSummary,
    ChartRecommendation,
    RecommendedChartType,
)
from app.security_schemas import QueryRows

_MAX_ANALYSIS_ROWS = 1000
_MAX_LABEL_LEN = 80
_CONTROL_CHARS = re.compile(r"[\x00-\x1f\x7f]+")
_CAMEL_BOUNDARY = re.compile(r"(?<=[a-z0-9])(?=[A-Z])")
_AGG_WRAPPER = re.compile(
    r"^(count|sum|avg|min|max)\s*\(\s*(?:distinct\s+)?([^)]*)\s*\)$", re.I
)

_ID_PATTERNS = re.compile(
    r"(^|_)(id|uuid|guid|zip|zipcode|postal_?code|phone|fax|sku|isbn|ssn)"
    r"($|_)|[a-z](id|uuid|guid)$",
    re.I,
)
_YEAR_NAME = re.compile(r"(^|_)(year|yr|fiscal_?year|calendar_?year)($|_)", re.I)
_NON_ADDITIVE = re.compile(
    r"(^|_)(avg|average|mean|median|rate|ratio|pct|percent|percentage|share|"
    r"proportion|margin|index|score|min|max|std|stddev|variance|unit_?price|"
    r"price|rank|percentile)($|_)|^avg\(|^min\(|^max\(",
    re.I,
)
_NON_ADDITIVE_ANON_FUNCS = frozenset(
    {
        "AVG",
        "AVERAGE",
        "MEDIAN",
        "STDDEV",
        "STDDEV_POP",
        "STDDEV_SAMP",
        "VARIANCE",
        "VAR_POP",
        "VAR_SAMP",
        "PERCENTILE_CONT",
        "PERCENTILE_DISC",
        "QUANTILE",
    }
)
_GENERIC_CAT_LABELS = frozenset({"name", "title", "label", "value", "item", "entity"})
_PERCENT_NAME = re.compile(r"(^|_)(pct|percent|percentage)($|_)|\(%|\b%\b", re.I)
_DURATION_MS = re.compile(
    r"(^|_)(milliseconds|duration_ms|length_ms|elapsed_ms|time_ms|ms)$|"
    r"milliseconds$",
    re.I,
)
_DURATION_SEC = re.compile(
    r"(^|_)(seconds|secs|duration_s|duration_sec|duration_seconds|elapsed_s)$",
    re.I,
)
_DURATION_MIN = re.compile(
    r"(^|_)(minutes|mins|duration_min|duration_minutes)$",
    re.I,
)
_CURRENCY_PATTERNS: tuple[tuple[re.Pattern[str], str, str], ...] = (
    (re.compile(r"(^|_|\()(usd|dollars?)($|_|\))", re.I), "$", "USD"),
    (re.compile(r"(^|_|\()(eur|euros?)($|_|\))", re.I), "€", "EUR"),
    (re.compile(r"(^|_|\()(gbp|pounds?)($|_|\))", re.I), "£", "GBP"),
    (re.compile(r"(^|_|\()(inr|rupees?)($|_|\))", re.I), "₹", "INR"),
)

_ISO_YEAR_MONTH = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])$")
_ISO_DATE = re.compile(r"^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?:[T ].*)?$")
_ISO_QUARTER = re.compile(r"^(\d{4})-Q([1-4])$", re.I)

_RANK_QUESTION = re.compile(
    r"\b(top|most|highest|lowest|longest|shortest|largest|smallest|rank|"
    r"ranked|leading|bottom|best|worst|greatest|fewest)\b",
    re.I,
)
_SHARE_QUESTION = re.compile(
    r"\b(share|distribution|breakdown|proportion|percentage|split|composition)\b",
    re.I,
)
_COUNT_QUESTION = re.compile(r"\b(how many|number of|count of|total count)\b", re.I)
_RATE_INTENT = re.compile(
    r"\b(rate|ratio|pct|percent|percentage|proportion|share|margin)\b", re.I
)
_AVG_INTENT = re.compile(r"\b(avg|average|mean|median)\b", re.I)
_CURRENCY_INTENT = re.compile(
    r"\b(revenue|sales|amount|spend|spending|cost|price|profit|value|"
    r"usd|dollars?|eur|euros?|gbp|pounds?|inr|rupees?)\b",
    re.I,
)
_DURATION_INTENT = re.compile(
    r"\b(duration|length|time|longest|shortest|seconds?|minutes?|milliseconds?|ms)\b",
    re.I,
)
_RATE_COL = re.compile(
    r"(^|_)(rate|ratio|pct|percent|percentage|proportion|share|margin)($|_)", re.I
)
_AVG_COL = re.compile(r"(^|_)(avg|average|mean|median)($|_)", re.I)
_COUNT_COL = re.compile(r"(^|_)(count|cnt|num|number)($|_)|^count\(", re.I)
_QUANTITY_INTENT = re.compile(r"\b(quantity|qty|units?)\b", re.I)
_QTY_COL_NAME = re.compile(r"(^|_)(quantity|qty|units?)($|_)", re.I)
_LINE_KEY_COL = re.compile(r"(^|_)(item|line|detail|sku|product)(_|$)", re.I)
_BRACKET_SUFFIX = re.compile(r"\[[^\]]*\]")
_TOKEN_SYNONYMS = {
    "pct": "percent",
    "percentage": "percent",
    "avg": "average",
    "cnt": "count",
    "num": "count",
    "qty": "quantity",
    "rev": "revenue",
    "amt": "amount",
}
_INTENT_STOPWORDS = frozenset(
    {
        "what",
        "is",
        "are",
        "the",
        "a",
        "an",
        "by",
        "in",
        "for",
        "of",
        "to",
        "from",
        "with",
        "each",
        "per",
        "and",
        "or",
        "show",
        "me",
        "list",
        "get",
        "find",
        "give",
        "tell",
        "top",
        "bottom",
        "most",
        "least",
        "highest",
        "lowest",
        "largest",
        "smallest",
        "best",
        "worst",
        "total",
        "sum",
        "overall",
        "all",
        "refinements",
        "based",
    }
)

_IRREGULAR_PLURALS = {
    "person": "people",
    "category": "categories",
    "country": "countries",
    "city": "cities",
    "company": "companies",
    "entity": "entities",
    "entry": "entries",
    "status": "statuses",
    "address": "addresses",
    "index": "indices",
}


@dataclass(frozen=True)
class _SqlMetadata:
    has_limit: bool = False
    limit_value: int | None = None
    has_where: bool = False
    has_order_by: bool = False
    order_desc: bool | None = None
    primary_table: str | None = None
    outer_agg: str | None = None
    has_distinct: bool = False
    has_group_by: bool = False
    non_additive_columns: frozenset[str] = field(default_factory=frozenset)
    div_columns: frozenset[str] = field(default_factory=frozenset)
    primary_order_col: str | None = None
    event_level_qty_rate: bool = False
    col_source_tables: dict[str, str] = field(default_factory=dict)


@dataclass(frozen=True)
class _ColumnMeta:
    index: int
    name: str
    label: str
    non_null_count: int
    null_count: int
    is_numeric: bool
    is_temporal: bool
    is_text: bool
    is_id: bool
    is_year_int: bool
    is_additive: bool
    unit_kind: str | None  # "ms" | "sec" | "min" | "percent" | "currency:USD" ...


def _sanitize_text(value: Any, limit: int = _MAX_LABEL_LEN) -> str:
    if value is None:
        return "NULL"
    cleaned = _CONTROL_CHARS.sub(" ", str(value)).strip()
    if len(cleaned) > limit:
        return cleaned[: limit - 1].rstrip() + "…"
    return cleaned


def _is_number(value: Any) -> bool:
    if isinstance(value, bool):
        return False
    if isinstance(value, (int, float, Decimal)):
        try:
            return math.isfinite(float(value))
        except (OverflowError, ValueError):
            return False
    return False


def _to_float(value: Any) -> float:
    return float(value)


def _humanize_column(name: str) -> str:
    raw = _CONTROL_CHARS.sub(" ", name).strip()
    agg_match = _AGG_WRAPPER.match(raw)
    if agg_match:
        func, inner = agg_match.group(1).lower(), agg_match.group(2).strip()
        if func == "count" and inner in {"*", "1", ""}:
            return "Count"
        inner_label = _humanize_column(inner) if inner else "value"
        prefix = {
            "count": "Count of",
            "sum": "Total",
            "avg": "Average",
            "min": "Minimum",
            "max": "Maximum",
        }[func]
        return f"{prefix} {inner_label}"
    spaced = raw.replace("_", " ").replace("-", " ")
    spaced = _CAMEL_BOUNDARY.sub(" ", spaced)
    spaced = re.sub(r"\s+", " ", spaced).strip()
    if not spaced:
        return raw or "Value"
    return spaced[0].upper() + spaced[1:]


def _pluralize(noun: str, count: float | int) -> str:
    word = noun.strip().lower()
    if not word:
        return "records"
    if count == 1:
        return word
    if word in _IRREGULAR_PLURALS:
        return _IRREGULAR_PLURALS[word]
    if word.endswith("s"):
        return word
    if word.endswith("y") and len(word) > 1 and word[-2] not in "aeiou":
        return word[:-1] + "ies"
    if word.endswith(("x", "z", "ch", "sh")):
        return word + "es"
    return word + "s"


def _detect_currency(name: str) -> tuple[str, str] | None:
    for pattern, symbol, code in _CURRENCY_PATTERNS:
        if pattern.search(name):
            return symbol, code
    return None


def _detect_unit(name: str) -> str | None:
    if _DURATION_MS.search(name):
        return "ms"
    if _DURATION_SEC.search(name):
        return "sec"
    if _DURATION_MIN.search(name):
        return "min"
    if _PERCENT_NAME.search(name):
        return "percent"
    currency = _detect_currency(name)
    if currency:
        return f"currency:{currency[0]}:{currency[1]}"
    return None


def _format_duration_seconds(total_seconds: float) -> str:
    if not math.isfinite(total_seconds) or total_seconds < 0:
        return _format_plain_number(total_seconds)
    whole = round(total_seconds)
    hours, rem = divmod(whole, 3600)
    minutes, seconds = divmod(rem, 60)
    if hours > 0:
        return f"{hours}h {minutes}m {seconds}s"
    if minutes > 0:
        return f"{minutes}m {seconds}s"
    if total_seconds < 10 and not float(total_seconds).is_integer():
        return f"{total_seconds:.2f}s"
    return f"{seconds}s"


def _format_plain_number(value: float | int | Decimal) -> str:
    num = float(value)
    if not math.isfinite(num):
        return "Unavailable"
    if num.is_integer() and abs(num) < 1e15:
        return f"{int(num):,}"
    if 0 < abs(num) < 0.01:
        return f"{num:,.4f}".rstrip("0").rstrip(".")
    return f"{num:,.2f}"


def _format_value(value: Any, unit_kind: str | None = None) -> str:
    if value is None:
        return "NULL"
    if not _is_number(value):
        return _sanitize_text(value)
    num = float(value)
    if unit_kind == "ms":
        if abs(num) >= 1000:
            dur = _format_duration_seconds(num / 1000)
            return f"{dur} ({_format_plain_number(num)} ms)"
        return f"{_format_plain_number(num)} ms"
    if unit_kind == "sec":
        return _format_duration_seconds(num)
    if unit_kind == "min":
        return _format_duration_seconds(num * 60)
    if unit_kind == "percent":
        return f"{_format_plain_number(num)}%"
    if unit_kind and unit_kind.startswith("currency:"):
        _, symbol, _code = unit_kind.split(":", 2)
        if num < 0:
            return f"-{symbol}{abs(num):,.2f}"
        return f"{symbol}{num:,.2f}"
    return _format_plain_number(value)


def _format_unit_tag(unit_kind: str | None) -> str | None:
    if not unit_kind:
        return None
    if unit_kind.startswith("currency:"):
        return unit_kind.split(":", 2)[2]
    return unit_kind


def _temporal_sort_key(value: Any) -> tuple[int, int, int, str] | None:
    if _is_number(value):
        num = float(value)
        if num.is_integer() and 1900 <= int(num) <= 2100:
            return (int(num), 1, 1, str(int(num)))
        return None
    if not isinstance(value, str):
        return None
    text = value.strip()
    m_ym = _ISO_YEAR_MONTH.match(text)
    if m_ym:
        return (int(m_ym.group(1)), int(m_ym.group(2)), 1, text)
    m_d = _ISO_DATE.match(text)
    if m_d:
        return (int(m_d.group(1)), int(m_d.group(2)), int(m_d.group(3)), text)
    m_q = _ISO_QUARTER.match(text)
    if m_q:
        return (int(m_q.group(1)), int(m_q.group(2)) * 3, 1, text)
    return None


def _kpi_number(value: float | int | Decimal) -> int | float:
    num = float(value)
    if num.is_integer() and abs(num) < 1e15:
        return int(num)
    if 0 < abs(num) < 0.01:
        return round(num, 4)
    return round(num, 2)


def _normalize_col_tokens(name: str) -> str:
    return _CAMEL_BOUNDARY.sub("_", name).replace("-", "_").replace(" ", "_")


def _expr_is_non_additive(expr: exp.Expression) -> bool:
    for node in expr.walk():
        if isinstance(
            node, (exp.Avg, exp.Min, exp.Max, exp.Div, exp.Stddev, exp.Variance)
        ):
            return True
        if isinstance(node, exp.Anonymous) and (
            node.name.upper() in _NON_ADDITIVE_ANON_FUNCS
        ):
            return True
        if type(node).__name__.lower().startswith(("percentile", "quantile", "median")):
            return True
    return False


def _has_event_level_quantity_join(tree: exp.Expression) -> bool:
    """Detect conditional quantity sums backed by a parent/event-level LEFT JOIN.

    Schema-agnostic: inspects only SQL join predicates and conditional SUM(qty)
    expressions, never hardcoded table names.
    """
    has_conditional_qty_sum = False
    for s in tree.find_all(exp.Sum):
        has_cond = bool(list(s.find_all(exp.Case, exp.If))) or isinstance(
            s.parent, exp.Filter
        )
        if has_cond and any(
            _QTY_COL_NAME.search(c.name) for c in s.find_all(exp.Column) if c.name
        ):
            has_conditional_qty_sum = True
            break
    if not has_conditional_qty_sum:
        return False

    has_event_left_join = False
    for join in tree.find_all(exp.Join):
        if (join.side or "").upper() != "LEFT":
            continue
        on_expr = join.args.get("on")
        if on_expr is None:
            continue
        join_cols = [c.name.lower() for c in on_expr.find_all(exp.Column) if c.name]
        if not join_cols:
            continue
        if any(_LINE_KEY_COL.search(col) for col in join_cols):
            continue
        if any(col == "id" or col.endswith("_id") for col in join_cols):
            has_event_left_join = True
            break
    return has_event_left_join


def _unwrap_reorder_wrapper(tree: exp.Select) -> exp.Select:
    """Unwrap single-source passthrough reorder wrappers so LIMIT/meta are kept."""
    if (
        tree.args.get("where") is not None
        or tree.args.get("group") is not None
        or tree.args.get("having") is not None
        or tree.args.get("limit") is not None
        or tree.args.get("offset") is not None
        or tree.args.get("joins")
    ):
        return tree
    from_clause = tree.args.get("from_") or tree.args.get("from")
    if from_clause is None:
        return tree
    # Case 1: SELECT ... FROM (SELECT ... LIMIT N) AS _dp_ranked[_N] ORDER BY ...
    if isinstance(from_clause.this, exp.Subquery) and isinstance(
        from_clause.this.this, exp.Select
    ):
        sub_alias = (from_clause.this.alias or "").casefold()
        if sub_alias.startswith("_dp_ranked") and tree.args.get("with_") is None:
            return from_clause.this.this
    # Case 2: WITH ..., _dp_ranked[_N] AS (SELECT ... LIMIT N) SELECT ... FROM it
    with_clause = tree.args.get("with_")
    if with_clause is not None and isinstance(from_clause.this, exp.Table):
        tbl_name = (from_clause.this.name or "").casefold()
        if tbl_name.startswith("_dp_ranked"):
            ctes = list(with_clause.expressions)
            if (
                ctes
                and (ctes[-1].alias or "").casefold() == tbl_name
                and isinstance(ctes[-1].this, exp.Select)
            ):
                return ctes[-1].this
    return tree


def _extract_sql_metadata(sql: str | None, dialect: str = "sqlite") -> _SqlMetadata:
    if not sql or not sql.strip():
        return _SqlMetadata()
    read_dialect = "postgres" if dialect == "postgresql" else "sqlite"
    try:
        tree = sqlglot.parse_one(sql, read=read_dialect)
    except sqlglot.errors.SqlglotError:
        return _SqlMetadata()
    if not isinstance(tree, exp.Select):
        return _SqlMetadata()
    meta_tree = _unwrap_reorder_wrapper(tree)
    limit_node = tree.args.get("limit") or meta_tree.args.get("limit")
    has_limit = limit_node is not None
    limit_value: int | None = None
    if limit_node is not None and isinstance(limit_node.expression, exp.Literal):
        if limit_node.expression.is_int:
            try:
                limit_value = int(limit_node.expression.this)
            except ValueError:
                limit_value = None
    has_where = (
        meta_tree.args.get("where") is not None
        or meta_tree.args.get("having") is not None
    )
    has_group_by = meta_tree.args.get("group") is not None
    has_distinct = (
        tree.args.get("distinct") is not None
        or meta_tree.args.get("distinct") is not None
    )
    order_node = tree.args.get("order") or meta_tree.args.get("order")
    has_order_by = order_node is not None
    order_desc: bool | None = None
    if order_node is not None and order_node.expressions:
        first_ord = order_node.expressions[0]
        if isinstance(first_ord, exp.Ordered):
            order_desc = bool(first_ord.args.get("desc"))
    table_nodes = [t for t in tree.find_all(exp.Table) if t.name]
    alias_to_table: dict[str, str] = {}
    for tbl in table_nodes:
        alias_to_table[tbl.name.lower()] = tbl.name
        if tbl.alias:
            alias_to_table[tbl.alias.lower()] = tbl.name
    tables = [
        t.name for t in table_nodes if not t.name.lower().startswith("_dp_ranked")
    ]
    primary_table = tables[0] if len(set(t.lower() for t in tables)) == 1 else None
    non_additive_cols: set[str] = set()
    div_cols: set[str] = set()
    col_source_tables: dict[str, str] = {}
    proj_names: list[str] = []
    for proj in meta_tree.expressions:
        if isinstance(proj, exp.Alias):
            out_name = proj.alias.lower()
            inner_expr = proj.this
        else:
            inner_expr = proj
            out_name = (
                proj.name.lower()
                if isinstance(proj, exp.Column)
                else proj.sql(dialect=read_dialect).strip().lower()
            )
        proj_names.append(out_name)
        if out_name and _expr_is_non_additive(inner_expr):
            non_additive_cols.add(out_name)
        if out_name and any(isinstance(n, exp.Div) for n in inner_expr.walk()):
            div_cols.add(out_name)
        if out_name and isinstance(inner_expr, exp.Column):
            if inner_expr.table and inner_expr.table.lower() in alias_to_table:
                col_source_tables[out_name] = alias_to_table[inner_expr.table.lower()]
            elif primary_table:
                col_source_tables[out_name] = primary_table
    primary_order_col: str | None = None
    if order_node is not None and order_node.expressions:
        first_ord = order_node.expressions[0]
        ord_expr = first_ord.this if isinstance(first_ord, exp.Ordered) else first_ord
        if isinstance(ord_expr, exp.Column) and ord_expr.name:
            primary_order_col = ord_expr.name.lower()
        elif isinstance(ord_expr, exp.Literal) and ord_expr.is_int:
            try:
                pos = int(ord_expr.this)
                if 1 <= pos <= len(proj_names) and proj_names[pos - 1]:
                    primary_order_col = proj_names[pos - 1]
            except ValueError:
                primary_order_col = None
    outer_agg: str | None = None
    if len(meta_tree.expressions) == 1:
        expr = meta_tree.expressions[0]
        if isinstance(expr, exp.Alias):
            expr = expr.this
        if isinstance(expr, exp.Count):
            outer_agg = "count"
        elif isinstance(expr, exp.Sum):
            outer_agg = "sum"
        elif isinstance(expr, exp.Avg):
            outer_agg = "avg"
        elif isinstance(expr, exp.Min):
            outer_agg = "min"
        elif isinstance(expr, exp.Max):
            outer_agg = "max"
    return _SqlMetadata(
        has_limit=has_limit,
        limit_value=limit_value,
        has_where=has_where,
        has_order_by=has_order_by,
        order_desc=order_desc,
        primary_table=primary_table,
        outer_agg=outer_agg,
        has_distinct=has_distinct,
        has_group_by=has_group_by,
        non_additive_columns=frozenset(non_additive_cols),
        div_columns=frozenset(div_cols),
        primary_order_col=primary_order_col,
        event_level_qty_rate=_has_event_level_quantity_join(tree),
        col_source_tables=col_source_tables,
    )


def _profile_columns(
    columns: list[str],
    sample_rows: list[list[Any]],
    meta: _SqlMetadata | None = None,
) -> list[_ColumnMeta]:
    non_add_from_sql = meta.non_additive_columns if meta else frozenset()
    profiles: list[_ColumnMeta] = []
    for idx, col in enumerate(columns):
        non_null = [
            row[idx] for row in sample_rows if idx < len(row) and row[idx] is not None
        ]
        null_count = len(sample_rows) - len(non_null)
        is_num = bool(non_null) and all(_is_number(v) for v in non_null)
        is_year_int = (
            is_num
            and bool(_YEAR_NAME.search(col))
            and all(
                float(v).is_integer() and 1900 <= int(float(v)) <= 2100
                for v in non_null
            )
        )
        is_temporal = is_year_int or (
            bool(non_null)
            and all(
                isinstance(v, str) and _temporal_sort_key(v) is not None
                for v in non_null
            )
        )
        is_text = (
            bool(non_null)
            and all(isinstance(v, str) for v in non_null)
            and not is_temporal
        )
        is_id = bool(_ID_PATTERNS.search(col)) and not is_year_int
        normalized_name = _normalize_col_tokens(col)
        is_non_additive = (
            col.lower() in non_add_from_sql
            or bool(_NON_ADDITIVE.search(col))
            or bool(_NON_ADDITIVE.search(normalized_name))
        )
        is_additive = is_num and not is_id and not is_year_int and not is_non_additive
        profiles.append(
            _ColumnMeta(
                index=idx,
                name=col,
                label=_humanize_column(col),
                non_null_count=len(non_null),
                null_count=null_count,
                is_numeric=is_num,
                is_temporal=is_temporal,
                is_text=is_text,
                is_id=is_id,
                is_year_int=is_year_int,
                is_additive=is_additive,
                unit_kind=_detect_unit(col),
            )
        )
    return profiles


def _completeness_warnings(rows: QueryRows, meta: _SqlMetadata) -> list[str]:
    warnings: list[str] = []
    if rows.truncated:
        warnings.append(
            "Results were truncated at the backend row limit; summaries reflect "
            "only the returned rows."
        )
    elif meta.has_limit:
        warnings.append(
            "Query used a LIMIT clause; summaries reflect only the returned rows, "
            "not the full dataset."
        )
    return warnings


def _tokenize_metric_text(text: str) -> set[str]:
    normalized = _normalize_col_tokens(text).lower()
    tokens: set[str] = set()
    for raw in re.findall(r"[a-z0-9]+", normalized):
        tok = _TOKEN_SYNONYMS.get(raw, raw)
        if len(tok) <= 1 or tok in _INTENT_STOPWORDS:
            continue
        if len(tok) > 4 and tok.endswith("s") and not tok.endswith("ss"):
            tok = tok[:-1]
        tokens.add(tok)
    return tokens


def _choose_primary_measure(
    question: str,
    measure_cols: list[_ColumnMeta],
    meta: _SqlMetadata,
) -> _ColumnMeta:
    """Pick the primary measure using resolved question intent and column metadata.

    Never relies on schema-specific table names or fixed column positions.
    Bracketed refinement suffixes only act as a weak tie-breaker so modifiers
    like "[Refinements: Quantity-based.]" never override the primary metric
    requested in the base question (e.g. a rate or percentage).
    """
    if len(measure_cols) == 1:
        return measure_cols[0]

    base_text = _BRACKET_SUFFIX.sub(" ", question).strip()
    refinement_text = " ".join(_BRACKET_SUFFIX.findall(question))
    base_tokens = _tokenize_metric_text(base_text)
    ref_tokens = _tokenize_metric_text(refinement_text)

    wants_rate = bool(_RATE_INTENT.search(base_text))
    wants_avg = bool(_AVG_INTENT.search(base_text))
    wants_currency = bool(_CURRENCY_INTENT.search(base_text))
    wants_duration = bool(_DURATION_INTENT.search(base_text))
    wants_count = bool(_COUNT_QUESTION.search(base_text))

    def _score(col: _ColumnMeta) -> tuple[float, int, int, int]:
        col_norm = _normalize_col_tokens(col.name)
        col_tokens = _tokenize_metric_text(col.name)
        col_low = col.name.lower()
        is_rate_col = (
            col.unit_kind == "percent"
            or bool(_RATE_COL.search(col_norm))
            or col_low in meta.div_columns
        )
        is_avg_col = bool(_AVG_COL.search(col_norm))
        is_currency_col = bool(col.unit_kind and col.unit_kind.startswith("currency:"))
        is_duration_col = col.unit_kind in {"ms", "sec", "min"}
        is_count_col = bool(_COUNT_COL.search(col_norm))

        score = 0.0
        if wants_rate and is_rate_col:
            score += 12.0
        elif wants_avg and is_avg_col:
            score += 10.0
        elif wants_duration and is_duration_col:
            score += 10.0
        elif wants_currency and is_currency_col and not wants_rate:
            score += 8.0
        elif (
            wants_count
            and is_count_col
            and not (wants_rate or wants_avg or wants_duration or wants_currency)
        ):
            score += 6.0

        score += 2.0 * len(base_tokens & col_tokens)
        if meta.primary_order_col and col_low == meta.primary_order_col:
            score += 1.5
        score += 0.5 * len(ref_tokens & col_tokens)

        has_unit = 1 if col.unit_kind else 0
        additive_tie = 1 if col.is_additive else 0
        return (score, has_unit, additive_tie, -col.index)

    best = max(measure_cols, key=_score)
    if _score(best)[0] <= 0.0:
        # Neutral/ambiguous question: preserve legacy preference order.
        return next(
            (c for c in measure_cols if c.unit_kind or c.is_additive),
            measure_cols[0],
        )
    return best


def _singular_entity(raw: str) -> str:
    cleaned = _CAMEL_BOUNDARY.sub(" ", raw.replace("_", " ")).strip().lower()
    if cleaned.endswith("ies") and len(cleaned) > 3:
        return cleaned[:-3] + "y"
    if cleaned.endswith("s") and len(cleaned) > 2 and not cleaned.endswith("ss"):
        return cleaned[:-1]
    return cleaned


def _entity_noun_for_category(
    cat_col: _ColumnMeta, meta: _SqlMetadata, question: str
) -> str:
    """Resolve a human-friendly singular entity noun without hardcoding schemas."""
    label_low = cat_col.label.strip().lower()
    if label_low not in _GENERIC_CAT_LABELS:
        cleaned = label_low.replace("billing ", "")
        cleaned = re.sub(r"\s+(?:name|title|label)$", "", cleaned).strip()
        if cleaned:
            return _singular_entity(cleaned)
    src_table = meta.col_source_tables.get(cat_col.name.lower())
    if src_table:
        return _singular_entity(src_table)
    if meta.primary_table:
        return _singular_entity(meta.primary_table)
    q_match = re.search(
        r"\b(?:which|top|most|longest|shortest|best|leading|highest|lowest)\s+"
        r"(?:\d+\s+|five\s+|ten\s+)?(?:longest\s+|shortest\s+|top\s+)?([a-z]+)\b",
        question,
        re.I,
    )
    if q_match:
        candidate = q_match.group(1).lower()
        if candidate not in {
            "have",
            "has",
            "are",
            "is",
            "the",
            "rows",
            "records",
            "entries",
        }:
            return _singular_entity(candidate)
    return "entry"


def _measure_unit_noun(measure_col: _ColumnMeta, question: str) -> str | None:
    if measure_col.unit_kind or "avg" in measure_col.name.lower():
        return None
    low = measure_col.label.lower()
    m = re.match(r"^(?:number of |total )?([a-z]+) count$", low)
    if m and m.group(1) not in {"row", "record"}:
        return m.group(1)
    q_m = re.search(r"\bhow many\s+([a-z]+)\b", question, re.I)
    if q_m and q_m.group(1).lower() not in {"rows", "records"}:
        return _singular_entity(q_m.group(1))
    return None


def _descriptor_label(col: _ColumnMeta, meta: _SqlMetadata) -> str:
    low = col.label.strip().lower()
    if low in _GENERIC_CAT_LABELS:
        src = meta.col_source_tables.get(col.name.lower())
        if src:
            return _humanize_column(_singular_entity(src))
    return col.label


def _kpi_value_rounded(raw: float | int) -> int | float:
    return _kpi_number(raw)


def _noun_for_scalar(question: str, meta: _SqlMetadata) -> str | None:
    if meta.primary_table:
        return (
            _CAMEL_BOUNDARY.sub(" ", meta.primary_table.replace("_", " "))
            .strip()
            .lower()
        )
    m = re.search(r"\bhow many\s+([a-z]+)\b", question, re.I)
    if m and m.group(1).lower() not in {"rows", "records", "items", "entries"}:
        return m.group(1).lower()
    return None


def _analyze_scalar(
    question: str,
    rows: QueryRows,
    col: _ColumnMeta,
    meta: _SqlMetadata,
) -> AnalyticalSummary:
    raw = rows.rows[0][0]
    warnings: list[str] = []
    if raw is None:
        warnings.append("The query returned a NULL value.")
        return AnalyticalSummary(
            pattern="scalar",
            answer=f"The query returned a NULL value for {col.label}.",
            insights=[],
            kpis=[],
            recommended_chart=ChartRecommendation(
                type="table",
                reason="Null scalar result is displayed in a table.",
                compatible_types=["table"],
            ),
            warnings=warnings,
            synthesis_latency_ms=0.0,
        )
    if not _is_number(raw):
        text_val = _sanitize_text(raw)
        return AnalyticalSummary(
            pattern="scalar",
            answer=f'The {col.label} is "{text_val}".',
            insights=[],
            kpis=[],
            recommended_chart=ChartRecommendation(
                type="table",
                reason="Single non-numeric value.",
                compatible_types=["table"],
            ),
            warnings=warnings,
            synthesis_latency_ms=0.0,
        )

    formatted = _format_value(raw, col.unit_kind)
    num = float(raw)
    is_count = (
        meta.outer_agg == "count"
        or bool(_COUNT_QUESTION.search(question))
        or "count" in col.name.lower()
    )
    noun = _noun_for_scalar(question, meta)
    if is_count and noun:
        noun_word = _pluralize(noun, 1 if num == 1 else num)
        verb = "is" if num == 1 else "are"
        if meta.has_where:
            answer = f"There {verb} {formatted} matching {noun_word}."
        else:
            answer = f"There {verb} {formatted} {noun_word} in the database."
    elif meta.outer_agg == "sum":
        scope = "for the matching records" if meta.has_where else "in the database"
        lbl = col.label.lower()
        prefix = "" if lbl.startswith(("total ", "sum ")) else "total "
        answer = f"The {prefix}{lbl} {scope} is {formatted}."
    elif meta.outer_agg == "avg":
        scope = "for the matching records" if meta.has_where else "in the database"
        lbl = col.label.lower()
        prefix = "" if lbl.startswith(("average ", "avg ")) else "average "
        answer = f"The {prefix}{lbl} {scope} is {formatted}."
    else:
        answer = f"The {col.label.lower()} is {formatted}."

    kpi_value: int | float = _kpi_number(num)
    kpis = [
        AnalyticalKpi(
            label=col.label,
            value=kpi_value,
            unit=_format_unit_tag(col.unit_kind),
            detail="Matching query filter"
            if meta.has_where
            else "Database-wide result",
        )
    ]
    return AnalyticalSummary(
        pattern="scalar",
        answer=answer,
        insights=[
            AnalyticalInsight(
                type="scalar",
                label=col.label,
                description=f"Single value returned: {formatted}.",
            )
        ],
        kpis=kpis,
        recommended_chart=ChartRecommendation(
            type="kpi",
            y_key=col.name,
            reason="Single numeric scalar result.",
            compatible_types=["kpi", "table"],
        ),
        warnings=warnings,
        synthesis_latency_ms=0.0,
    )


def _analyze_time_series(
    rows: QueryRows,
    sample_rows: list[list[Any]],
    time_col: _ColumnMeta,
    measure_col: _ColumnMeta,
    meta: _SqlMetadata,
) -> AnalyticalSummary:
    warnings = _completeness_warnings(rows, meta)
    pairs: list[tuple[tuple[int, int, int, str], str, float]] = []
    seen_keys: set[tuple[int, int, int, str]] = set()
    has_duplicates = False
    for row in sample_rows:
        t_val = row[time_col.index]
        m_val = row[measure_col.index]
        if t_val is None or m_val is None or not _is_number(m_val):
            continue
        sort_key = _temporal_sort_key(t_val)
        if sort_key is None:
            continue
        if sort_key in seen_keys:
            has_duplicates = True
        seen_keys.add(sort_key)
        pairs.append((sort_key, _sanitize_text(t_val, 40), _to_float(m_val)))

    if len(pairs) < 2:
        return _ambiguous_summary(
            rows,
            "Insufficient valid chronological points to compute time-series trends.",
            warnings,
        )

    if has_duplicates:
        warnings.append(
            "Duplicate time periods were returned; values were not aggregated."
        )
        return AnalyticalSummary(
            pattern="ambiguous",
            answer=(
                f"Returned {rows.returned_row_count} rows across {time_col.label} "
                f"and {measure_col.label}, with duplicate periods. "
                "See the results table."
            ),
            insights=[],
            kpis=[],
            recommended_chart=ChartRecommendation(
                type="table",
                x_key=time_col.name,
                y_key=measure_col.name,
                reason="Duplicate periods prevent unambiguous line plotting.",
                compatible_types=["table"],
            ),
            warnings=warnings,
            synthesis_latency_ms=0.0,
        )

    raw_keys = [p[0] for p in pairs]
    is_ordered = raw_keys == sorted(raw_keys) or raw_keys == sorted(
        raw_keys, reverse=True
    )
    chronological = sorted(pairs, key=lambda item: item[0])
    if not is_ordered:
        warnings.append(
            "Returned periods were not chronologically ordered; trend metrics use "
            "ascending period order."
        )

    max_val = max(p[2] for p in chronological)
    min_val = min(p[2] for p in chronological)
    peaks = [p[1] for p in chronological if p[2] == max_val]
    lows = [p[1] for p in chronological if p[2] == min_val]

    first_label, first_val = chronological[0][1], chronological[0][2]
    last_label, last_val = chronological[-1][1], chronological[-1][2]
    delta = last_val - first_val
    pct_str = ""
    if first_val > 0:
        pct = (delta / first_val) * 100
        pct_str = f" ({pct:+.1f}%)"

    peak_fmt = _format_value(max_val, measure_col.unit_kind)
    low_fmt = _format_value(min_val, measure_col.unit_kind)
    first_fmt = _format_value(first_val, measure_col.unit_kind)
    last_fmt = _format_value(last_val, measure_col.unit_kind)

    insights: list[AnalyticalInsight] = []
    if len(peaks) == 1:
        insights.append(
            AnalyticalInsight(
                type="ranking",
                label="Peak period",
                description=f"{peaks[0]} reached {peak_fmt}.",
            )
        )
    else:
        insights.append(
            AnalyticalInsight(
                type="tie",
                label="Tied peak periods",
                description=f"{', '.join(peaks[:3])} tied at {peak_fmt}.",
            )
        )
    if len(lows) == 1:
        insights.append(
            AnalyticalInsight(
                type="ranking",
                label="Lowest period",
                description=f"{lows[0]} had {low_fmt}.",
            )
        )
    else:
        insights.append(
            AnalyticalInsight(
                type="tie",
                label="Tied lowest periods",
                description=f"{', '.join(lows[:3])} tied at {low_fmt}.",
            )
        )

    increases = sum(1 for a, b in zip(chronological, chronological[1:]) if b[2] > a[2])
    decreases = sum(1 for a, b in zip(chronological, chronological[1:]) if b[2] < a[2])
    transitions = len(chronological) - 1
    if transitions >= 2:
        if increases == transitions:
            direction = "increased steadily"
        elif decreases == transitions:
            direction = "decreased steadily"
        elif increases > decreases * 1.5:
            direction = "generally increased"
        elif decreases > increases * 1.5:
            direction = "generally decreased"
        else:
            direction = "fluctuated"
        insights.append(
            AnalyticalInsight(
                type="trend",
                label="Observed change",
                description=(
                    f"From {first_label} ({first_fmt}) to {last_label} ({last_fmt}), "
                    f"values {direction}{pct_str} across {len(chronological)} periods "
                    f"({increases} up, {decreases} down)."
                ),
            )
        )
    else:
        insights.append(
            AnalyticalInsight(
                type="comparison",
                label="Period change",
                description=(
                    f"Changed from {first_fmt} in {first_label} to "
                    f"{last_fmt} in {last_label}{pct_str}."
                ),
            )
        )

    kpis = [
        AnalyticalKpi(
            label=f"Peak {measure_col.label}",
            value=_kpi_number(max_val),
            unit=_format_unit_tag(measure_col.unit_kind),
            detail=peaks[0] if len(peaks) == 1 else f"{len(peaks)} periods tied",
        ),
        AnalyticalKpi(
            label=f"Latest {measure_col.label}",
            value=_kpi_number(last_val),
            unit=_format_unit_tag(measure_col.unit_kind),
            detail=last_label,
        ),
    ]

    scope_note = " (partial/limited)" if (meta.has_limit or rows.truncated) else ""
    answer = (
        f"Across {len(chronological)} periods from {first_label} to {last_label}"
        f"{scope_note}, {measure_col.label.lower()} peaked in {peaks[0]} "
        f"at {peak_fmt} and was lowest in {lows[0]} at {low_fmt}. "
        f"From {first_label} to {last_label}, it moved from {first_fmt} to "
        f"{last_fmt}{pct_str}."
    )
    if rows.truncated:
        answer += " Results were truncated."

    return AnalyticalSummary(
        pattern="time_series",
        answer=answer,
        insights=insights[:6],
        kpis=kpis,
        recommended_chart=ChartRecommendation(
            type="line",
            x_key=time_col.name,
            y_key=measure_col.name,
            reason="Chronological period column paired with numeric measure.",
            compatible_types=["line", "bar", "table"],
        ),
        warnings=warnings[:6],
        synthesis_latency_ms=0.0,
    )


def _analyze_categorical(
    question: str,
    rows: QueryRows,
    sample_rows: list[list[Any]],
    cat_col: _ColumnMeta,
    measure_col: _ColumnMeta,
    descriptor_cols: list[_ColumnMeta],
    meta: _SqlMetadata,
) -> AnalyticalSummary:
    warnings = _completeness_warnings(rows, meta)
    items: list[tuple[str, float, list[str]]] = []
    seen_labels: set[str] = set()
    has_duplicates = False
    skipped_nulls = 0

    for row in sample_rows:
        c_val = row[cat_col.index]
        m_val = row[measure_col.index]
        if c_val is None or m_val is None or not _is_number(m_val):
            skipped_nulls += 1
            continue
        label = _sanitize_text(c_val)
        if label in seen_labels:
            has_duplicates = True
        seen_labels.add(label)
        extras = [
            f"{_descriptor_label(d, meta)}: {_sanitize_text(row[d.index], 48)}"
            for d in descriptor_cols
            if row[d.index] is not None
        ]
        items.append((label, _to_float(m_val), extras))

    if skipped_nulls > 0:
        warnings.append(
            f"{skipped_nulls} row{'s' if skipped_nulls != 1 else ''} contained NULL "
            "values and were excluded from ranking calculations."
        )

    if not items:
        return _ambiguous_summary(
            rows,
            "No rows contained valid numeric values for comparison.",
            warnings,
        )

    if has_duplicates:
        warnings.append(
            "Duplicate category labels were returned; values were not aggregated."
        )
        return AnalyticalSummary(
            pattern="detail_table" if descriptor_cols else "ambiguous",
            answer=(
                f"Returned {rows.returned_row_count} rows across {cat_col.label} "
                f"and {measure_col.label} with duplicate labels. "
                "See the results table for individual records."
            ),
            insights=[],
            kpis=[],
            recommended_chart=ChartRecommendation(
                type="table",
                x_key=cat_col.name,
                y_key=measure_col.name,
                reason="Duplicate categories prevent unambiguous bar or pie charting.",
                compatible_types=["table"],
            ),
            warnings=warnings[:6],
            synthesis_latency_ms=0.0,
        )

    is_ranked = bool(
        meta.has_order_by
        or _RANK_QUESTION.search(question)
        or (meta.has_limit and not descriptor_cols)
    )
    ranked_desc = sorted(items, key=lambda pair: pair[1], reverse=True)
    top_label, top_val, top_extras = ranked_desc[0]
    low_label, low_val, _ = ranked_desc[-1]
    top_fmt = _format_value(top_val, measure_col.unit_kind)
    low_fmt = _format_value(low_val, measure_col.unit_kind)
    ties = [p[0] for p in ranked_desc if p[1] == top_val]
    low_ties = [p[0] for p in ranked_desc if p[1] == low_val]

    entity_singular = _entity_noun_for_category(cat_col, meta, question)
    entity_plural = _pluralize(entity_singular, len(ranked_desc))
    is_duration = measure_col.unit_kind in {"ms", "sec", "min"}
    measure_noun = _measure_unit_noun(measure_col, question)

    is_detail = len(descriptor_cols) >= 1 and len(rows.columns) >= 3
    pattern = "detail_table" if is_detail else ("ranked" if is_ranked else "grouped")

    all_non_negative = all(p[1] >= 0 for p in ranked_desc)
    total_returned = sum(p[1] for p in ranked_desc)
    can_sum_safely = measure_col.is_additive and all_non_negative and total_returned > 0
    is_complete_population = not meta.has_limit and not rows.truncated

    leader_label = (
        f"Longest {entity_singular}"
        if is_duration
        else (
            f"Top {entity_singular}"
            if measure_col.is_additive
            else f"Highest {entity_singular}"
        )
    )

    insights: list[AnalyticalInsight] = []
    if len(ties) > 1:
        tie_preview = ", ".join(ties[:3])
        if len(ties) > 3:
            tie_preview += f" (+{len(ties) - 3} more)"
        insights.append(
            AnalyticalInsight(
                type="tie",
                label="Tied for highest",
                description=(
                    f"{len(ties)} {entity_plural} ({tie_preview}) tied at {top_fmt} "
                    f"for {measure_col.label.lower()}."
                ),
            )
        )
    else:
        desc = f"{top_label} leads with {top_fmt}"
        if top_extras:
            desc += f" ({', '.join(top_extras[:2])})"
        desc += "."
        insights.append(
            AnalyticalInsight(
                type="ranking",
                label=leader_label,
                description=desc,
            )
        )

    if len(ranked_desc) >= 2 and len(ties) == 1:
        second_label, second_val, _ = ranked_desc[1]
        second_fmt = _format_value(second_val, measure_col.unit_kind)
        gap = top_val - second_val
        gap_fmt = _format_value(gap, measure_col.unit_kind)
        if second_val > 0:
            ratio_pct = (gap / second_val) * 100
            if measure_col.unit_kind == "percent":
                gap_note = (
                    f"{top_label} is {gap:.2f} percentage points higher than "
                    f"{second_label} ({second_fmt})."
                )
            elif measure_noun:
                noun_word = _pluralize(measure_noun, gap)
                gap_note = (
                    f"{top_label} has {gap_fmt} more {noun_word} than "
                    f"{second_label} ({ratio_pct:.1f}% more)."
                )
            elif is_duration:
                gap_note = (
                    f"{top_label} is {gap_fmt} longer than {second_label} "
                    f"({second_fmt}, {ratio_pct:.1f}% longer)."
                )
            else:
                gap_note = (
                    f"{top_label} is {gap_fmt} higher than {second_label} "
                    f"({second_fmt}, {ratio_pct:.1f}% higher)."
                )
        elif measure_col.unit_kind == "percent":
            gap_note = (
                f"{top_label} is {gap:.2f} percentage points ahead of "
                f"{second_label} ({second_fmt})."
            )
        else:
            gap_note = (
                f"{top_label} is {gap_fmt} ahead of {second_label} ({second_fmt})."
            )
        insights.append(
            AnalyticalInsight(
                type="comparison",
                label="Runner-up comparison",
                description=gap_note,
            )
        )

    if not measure_col.is_additive and len(ranked_desc) >= 2:
        spread = top_val - low_val
        spread_fmt = (
            f"{spread:.2f} percentage points"
            if measure_col.unit_kind == "percent"
            else _format_value(spread, measure_col.unit_kind)
        )
        if len(low_ties) > 1:
            low_preview = ", ".join(low_ties[:3])
            if len(low_ties) > 3:
                low_preview += f" (+{len(low_ties) - 3} more)"
            low_desc = (
                f"{len(low_ties)} {entity_plural} ({low_preview}) tied at {low_fmt}."
            )
        else:
            low_desc = (
                f"{low_label} is lowest at {low_fmt} "
                f"(spread of {spread_fmt} across returned {entity_plural})."
            )
        insights.append(
            AnalyticalInsight(
                type="comparison",
                label=f"Lowest {entity_singular}",
                description=low_desc,
            )
        )
        warnings.append(
            f"{measure_col.label} is non-additive; totals, percentage shares, and "
            "unweighted overall averages were omitted."
        )
        if (
            meta.event_level_qty_rate
            and _QUANTITY_INTENT.search(question)
            and _RATE_INTENT.search(_BRACKET_SUFFIX.sub(" ", question))
        ):
            warnings.append(
                "Quantity-based rate uses an event-level join (no line-item return "
                "key in this query); full line quantities are attributed whenever "
                "the parent record is matched, so partial returns are not separately "
                "modeled."
            )
    elif can_sum_safely:
        top_share = (top_val / total_returned) * 100
        scope_text = (
            "of the total across returned rows"
            if is_complete_population
            else "of the returned rows' subtotal (not full dataset)"
        )
        insights.append(
            AnalyticalInsight(
                type="distribution",
                label="Top share",
                description=(
                    f"{top_label} accounts for {top_share:.1f}% {scope_text} "
                    f"({_format_value(total_returned, measure_col.unit_kind)})."
                ),
            )
        )
    elif not measure_col.is_additive:
        warnings.append(
            f"{measure_col.label} is non-additive; totals and shares were omitted."
        )

    # Chart compatibility and selection
    pie_allowed = (
        can_sum_safely
        and is_complete_population
        and 2 <= len(ranked_desc) <= 8
        and not is_detail
    )
    if len(descriptor_cols) >= 2:
        chart_type: RecommendedChartType = "table"
        compatible: list[RecommendedChartType] = ["table", "horizontal_bar", "bar"]
        reason = "Multiple descriptive columns are clearest in a structured table."
    elif pie_allowed and _SHARE_QUESTION.search(question):
        chart_type = "pie"
        compatible = ["pie", "bar", "horizontal_bar", "table"]
        reason = "Small, complete non-negative part-to-whole distribution."
    elif (is_ranked or is_detail) and len(ranked_desc) >= 3:
        chart_type = "horizontal_bar"
        compatible = ["horizontal_bar", "bar"]
        if pie_allowed:
            compatible.append("pie")
        compatible.append("table")
        reason = "Ranked categories are most readable as horizontal bars."
    else:
        chart_type = "bar"
        compatible = ["bar", "horizontal_bar"]
        if pie_allowed:
            compatible.append("pie")
        compatible.append("table")
        reason = "Categorical labels compared against a numeric measure."

    # Build concise factual answer
    scope_prefix = (
        f"Among the {len(ranked_desc)} returned {entity_plural}"
        if (meta.has_limit or rows.truncated)
        else f"Across {len(ranked_desc)} {entity_plural}"
    )
    if len(ties) > 1:
        tie_preview = ", ".join(ties[:3])
        if len(ties) > 3:
            tie_preview += f" (+{len(ties) - 3} more)"
        if len(ties) == len(ranked_desc):
            all_prefix = (
                f"All {len(ties)} returned {entity_plural}"
                if (meta.has_limit or rows.truncated)
                else f"All {len(ties)} {entity_plural}"
            )
            answer = (
                f"{all_prefix} tied for highest {measure_col.label.lower()} "
                f"at {top_fmt}: {tie_preview}."
            )
        else:
            answer = (
                f"{scope_prefix}, {len(ties)} tied for highest "
                f"{measure_col.label.lower()} at {top_fmt}: {tie_preview}."
            )
    elif is_detail:
        extra_str = f" ({', '.join(top_extras[:2])})" if top_extras else ""
        if is_duration:
            answer = (
                f"{scope_prefix}, {top_label}{extra_str} is the longest "
                f"{entity_singular} at {top_fmt}."
            )
        else:
            answer = (
                f"{scope_prefix}, {top_label}{extra_str} leads in "
                f"{measure_col.label.lower()} at {top_fmt}."
            )
    elif not measure_col.is_additive:
        answer = (
            f"{scope_prefix}, {top_label} has the highest "
            f"{measure_col.label.lower()} at {top_fmt}"
        )
        if len(ranked_desc) >= 2:
            low_phrase = (
                f"{low_ties[0]} (and {len(low_ties) - 1} tied)"
                if len(low_ties) > 1
                else low_label
            )
            answer += f" and {low_phrase} is lowest at {low_fmt}."
        else:
            answer += "."
    else:
        answer = (
            f"{scope_prefix}, {top_label} leads with {top_fmt} for "
            f"{measure_col.label.lower()}."
        )
        if len(ranked_desc) >= 2:
            second_label, second_val, _ = ranked_desc[1]
            answer += (
                f" {second_label} is second at "
                f"{_format_value(second_val, measure_col.unit_kind)}."
            )
        if can_sum_safely and is_complete_population:
            top_share = (top_val / total_returned) * 100
            answer += (
                f" {top_label} represents {top_share:.1f}% of the returned total "
                f"({_format_value(total_returned, measure_col.unit_kind)})."
            )
    if rows.truncated:
        answer += " Results were truncated."

    kpis = [
        AnalyticalKpi(
            label=leader_label,
            value=_kpi_number(top_val),
            unit=_format_unit_tag(measure_col.unit_kind),
            detail=top_label if len(ties) == 1 else f"{len(ties)} tied",
        )
    ]
    if can_sum_safely:
        kpis.append(
            AnalyticalKpi(
                label="Returned total" if not is_complete_population else "Total",
                value=_kpi_number(total_returned),
                unit=_format_unit_tag(measure_col.unit_kind),
                detail=f"{len(ranked_desc)} {entity_plural}",
            )
        )
    elif not measure_col.is_additive and len(ranked_desc) >= 2:
        kpis.append(
            AnalyticalKpi(
                label=f"Lowest {entity_singular}",
                value=_kpi_number(low_val),
                unit=_format_unit_tag(measure_col.unit_kind),
                detail=low_label if len(low_ties) == 1 else f"{len(low_ties)} tied",
            )
        )

    return AnalyticalSummary(
        pattern=pattern,
        answer=answer,
        insights=insights[:6],
        kpis=kpis,
        recommended_chart=ChartRecommendation(
            type=chart_type,
            x_key=cat_col.name,
            y_key=measure_col.name,
            reason=reason,
            compatible_types=compatible,
        ),
        warnings=warnings[:6],
        synthesis_latency_ms=0.0,
    )


def _ambiguous_summary(
    rows: QueryRows,
    warning_text: str,
    extra_warnings: list[str] | None = None,
) -> AnalyticalSummary:
    warnings = list(extra_warnings or [])
    if warning_text and warning_text not in warnings:
        warnings.append(warning_text)
    answer = (
        f"Returned {rows.returned_row_count} row"
        f"{'s' if rows.returned_row_count != 1 else ''} across "
        f"{len(rows.columns)} column{'s' if len(rows.columns) != 1 else ''}. "
        "See the query results table for details."
    )
    if rows.truncated:
        answer += " Results were truncated."
    return AnalyticalSummary(
        pattern="ambiguous",
        answer=answer,
        insights=[],
        kpis=[],
        recommended_chart=ChartRecommendation(
            type="table",
            reason="Result structure is best inspected as a table.",
            compatible_types=["table"],
        ),
        warnings=warnings[:6],
        synthesis_latency_ms=0.0,
    )


def analyze_query_result(
    question: str,
    sql: str | None,
    rows: QueryRows,
    dialect: str = "sqlite",
) -> AnalyticalSummary:
    """Produce a strictly data-grounded summary and chart recommendation."""
    started = perf_counter()

    def _finish(summary: AnalyticalSummary) -> AnalyticalSummary:
        elapsed = round((perf_counter() - started) * 1000, 3)
        return summary.model_copy(update={"synthesis_latency_ms": elapsed})

    if not rows.rows or not rows.columns:
        return _finish(
            AnalyticalSummary(
                pattern="empty",
                answer="No matching records were found for this query.",
                insights=[],
                kpis=[],
                recommended_chart=ChartRecommendation(
                    type="table",
                    reason="No rows were returned to plot.",
                    compatible_types=["table"],
                ),
                warnings=[],
                synthesis_latency_ms=0.0,
            )
        )

    sample_rows = rows.rows[:_MAX_ANALYSIS_ROWS]
    meta = _extract_sql_metadata(sql, dialect)
    profiles = _profile_columns(rows.columns, sample_rows, meta)

    if len(rows.rows) == 1 and len(rows.columns) == 1:
        return _finish(_analyze_scalar(question, rows, profiles[0], meta))

    # Single-row multi-KPI summary (e.g., SELECT SUM(total), COUNT(*) FROM orders)
    if (
        len(rows.rows) == 1
        and len(profiles) >= 2
        and all(c.is_numeric and not c.is_id and not c.is_year_int for c in profiles)
    ):
        row = rows.rows[0]
        parts: list[str] = []
        kpis: list[AnalyticalKpi] = []
        for col in profiles[:4]:
            raw = row[col.index]
            if raw is None or not _is_number(raw):
                continue
            num = float(raw)
            formatted = _format_value(raw, col.unit_kind)
            parts.append(f"{col.label.lower()} is {formatted}")
            kpis.append(
                AnalyticalKpi(
                    label=col.label,
                    value=_kpi_number(num),
                    unit=_format_unit_tag(col.unit_kind),
                    detail="Matching query filter"
                    if meta.has_where
                    else "Database-wide result",
                )
            )
        if parts:
            answer = (
                "The " + ", ".join(parts[:-1]) + " and " + parts[-1] + "."
                if len(parts) > 1
                else f"The {parts[0]}."
            )
            return _finish(
                AnalyticalSummary(
                    pattern="scalar",
                    answer=answer,
                    insights=[
                        AnalyticalInsight(
                            type="scalar",
                            label="Summary metrics",
                            description=answer,
                        )
                    ],
                    kpis=kpis,
                    recommended_chart=ChartRecommendation(
                        type="kpi",
                        reason=(
                            "Multiple scalar aggregate metrics displayed as KPI cards."
                        ),
                        compatible_types=["kpi", "table"],
                    ),
                    warnings=_completeness_warnings(rows, meta),
                    synthesis_latency_ms=0.0,
                )
            )

    # Candidate columns excluding identifiers
    measure_cols = [
        c for c in profiles if c.is_numeric and not c.is_id and not c.is_year_int
    ]
    temporal_cols = [c for c in profiles if c.is_temporal]
    text_cols = [c for c in profiles if c.is_text and not c.is_id]

    if temporal_cols and measure_cols:
        chosen_measure = _choose_primary_measure(question, measure_cols, meta)
        return _finish(
            _analyze_time_series(
                rows, sample_rows, temporal_cols[0], chosen_measure, meta
            )
        )

    if text_cols and measure_cols:
        chosen_measure = _choose_primary_measure(question, measure_cols, meta)
        descriptors = [c for c in text_cols[1:] if c.index != chosen_measure.index]
        return _finish(
            _analyze_categorical(
                question,
                rows,
                sample_rows,
                text_cols[0],
                chosen_measure,
                descriptors,
                meta,
            )
        )

    # Two non-identifier numeric columns across >= 2 observations -> scatter plot
    if len(measure_cols) >= 2 and not text_cols and len(sample_rows) >= 2:
        warnings = _completeness_warnings(rows, meta)
        x_col, y_col = measure_cols[0], measure_cols[1]
        return _finish(
            AnalyticalSummary(
                pattern="grouped",
                answer=(
                    f"Returned {rows.returned_row_count} rows comparing "
                    f"{x_col.label} and {y_col.label}."
                    + (" Results were truncated." if rows.truncated else "")
                ),
                insights=[
                    AnalyticalInsight(
                        type="summary",
                        label="Numeric comparison",
                        description=(
                            f"Scatter view plots {x_col.label} against {y_col.label} "
                            f"across {len(sample_rows)} rows."
                        ),
                    )
                ],
                kpis=[],
                recommended_chart=ChartRecommendation(
                    type="scatter",
                    x_key=x_col.name,
                    y_key=y_col.name,
                    reason="Two numeric measures plotted against each other.",
                    compatible_types=["scatter", "line", "table"],
                ),
                warnings=warnings[:6],
                synthesis_latency_ms=0.0,
            )
        )

    # Descriptive table without numeric measure
    if text_cols and not measure_cols:
        warnings = _completeness_warnings(rows, meta)
        first_row = sample_rows[0]
        primary_col = text_cols[0]
        primary_val = _sanitize_text(first_row[primary_col.index])
        extra_parts = [
            f"{col.label}: {_sanitize_text(first_row[col.index], 48)}"
            for col in text_cols[1:3]
            if first_row[col.index] is not None
        ]
        lead_desc = primary_val
        if extra_parts:
            lead_desc += f" ({', '.join(extra_parts)})"
        prefix = (
            f"Among the {rows.returned_row_count} returned records"
            if (meta.has_limit or rows.truncated)
            else f"Returned {rows.returned_row_count} matching record"
            f"{'s' if rows.returned_row_count != 1 else ''}"
        )
        lead_label = "First ordered record" if meta.has_order_by else "First record"
        return _finish(
            AnalyticalSummary(
                pattern="detail_table",
                answer=(
                    f"{prefix}; the {lead_label.lower()} is {lead_desc}. "
                    "See the results table for all returned columns."
                    + (" Results were truncated." if rows.truncated else "")
                ),
                insights=[
                    AnalyticalInsight(
                        type="summary",
                        label=lead_label,
                        description=lead_desc,
                    )
                ],
                kpis=[],
                recommended_chart=ChartRecommendation(
                    type="table",
                    reason="Descriptive records without a numeric measure.",
                    compatible_types=["table"],
                ),
                warnings=warnings[:6],
                synthesis_latency_ms=0.0,
            )
        )

    return _finish(
        _ambiguous_summary(
            rows,
            "No non-identifier numeric measure was found for automated charting.",
            _completeness_warnings(rows, meta),
        )
    )
