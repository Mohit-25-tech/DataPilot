"""Fail-closed SQLGlot AST, schema, and access-policy validation."""

import logging
from time import perf_counter
from uuid import uuid4

import sqlglot
from sqlglot import exp
from sqlglot.errors import OptimizeError, ParseError
from sqlglot.optimizer.qualify import qualify
from sqlglot.optimizer.scope import traverse_scope

from app.database_schemas import SchemaResponse
from app.security_schemas import PolicyViolation, ValidationResult
from app.sql_policy import SqlPolicy

logger = logging.getLogger(__name__)

_QUERY_ROOTS = (exp.Select, exp.Union, exp.Except, exp.Intersect)
_ALLOWED_NODES = frozenset(
    {
        "Add",
        "Alias",
        "And",
        "Between",
        "Boolean",
        "Bracket",
        "Case",
        "Cast",
        "Column",
        "CTE",
        "DataType",
        "Distinct",
        "Div",
        "EQ",
        "Except",
        "Exists",
        "From",
        "GTE",
        "GT",
        "Group",
        "Having",
        "Identifier",
        "If",
        "ILike",
        "In",
        "Intersect",
        "Is",
        "Join",
        "Like",
        "Limit",
        "Literal",
        "LTE",
        "LT",
        "Mod",
        "Mul",
        "Neg",
        "NEQ",
        "Not",
        "Null",
        "Offset",
        "Or",
        "Order",
        "Ordered",
        "Paren",
        "Select",
        "Star",
        "Sub",
        "Subquery",
        "Table",
        "TableAlias",
        "Union",
        "Where",
        "With",
    }
)


def _violation(
    code: str, message: str, policy_id: str = "sqlite-analytics-v1"
) -> PolicyViolation:
    return PolicyViolation(code=code, message=message, policy_id=policy_id)


def _schema_map(schema: SchemaResponse) -> dict[str, dict[str, str]]:
    return {
        table.name: {column.name: column.data_type for column in table.columns}
        for table in schema.tables
    }


def _has_ambiguous_column(tree: exp.Expression, schema: SchemaResponse) -> bool:
    columns_by_table = {
        table.name.casefold(): {column.name.casefold() for column in table.columns}
        for table in schema.tables
    }
    for scope in traverse_scope(tree):
        sources = [
            source.name.casefold()
            for _, source in scope.selected_sources.values()
            if isinstance(source, exp.Table)
        ]
        for column in scope.columns:
            if (
                not column.table
                and sum(
                    column.name.casefold() in columns_by_table.get(table, set())
                    for table in sources
                )
                > 1
            ):
                return True
    return False


_SUPPORTED_DIALECTS = frozenset({"sqlite", "postgresql"})
_PG_SQLGLOT_DIALECT = "postgres"


_SAFE_DATE_UNITS = frozenset(
    {"YEAR", "QUARTER", "MONTH", "WEEK", "DAY", "HOUR", "MINUTE", "SECOND"}
)
_SAFE_INTERVAL_UNITS = _SAFE_DATE_UNITS | frozenset(
    {"YEARS", "QUARTERS", "MONTHS", "WEEKS", "DAYS", "HOURS", "MINUTES", "SECONDS"}
)


def _is_safe_date_unit(node: exp.Expression) -> bool:
    if not isinstance(node, exp.Var):
        return False
    upper = node.name.upper()
    if (
        isinstance(node.parent, (exp.TimestampTrunc, exp.DateTrunc))
        and node.arg_key == "unit"
    ) or (isinstance(node.parent, exp.Extract) and node.arg_key == "this"):
        return upper in _SAFE_DATE_UNITS
    if isinstance(node.parent, exp.Interval) and node.arg_key == "unit":
        return upper in _SAFE_INTERVAL_UNITS
    return False


def _is_safe_filter_clause(node: exp.Expression) -> bool:
    return (
        isinstance(node, exp.Filter)
        and isinstance(node.this, exp.AggFunc)
        and isinstance(node.expression, exp.Where)
    )


def _is_safe_interval(node: exp.Expression) -> bool:
    return (
        isinstance(node, exp.Interval)
        and isinstance(node.this, exp.Literal)
        and (
            node.args.get("unit") is None
            or (
                isinstance(node.args.get("unit"), exp.Var)
                and node.args["unit"].name.upper() in _SAFE_INTERVAL_UNITS
            )
        )
    )


def _sqlglot_dialect(dialect: str) -> str:
    return _PG_SQLGLOT_DIALECT if dialect == "postgresql" else dialect


def _pg_schema_map(schema: SchemaResponse, default_schema: str) -> dict:
    nested: dict[str, dict[str, dict[str, str]]] = {}
    for table in schema.tables:
        if "." in table.name:
            schema_name, table_name = table.name.split(".", 1)
        else:
            schema_name, table_name = default_schema, table.name
        nested.setdefault(schema_name, {})[table_name] = {
            column.name: column.data_type for column in table.columns
        }
    return nested


class SqlValidator:
    def __init__(self, schema: SchemaResponse, policy: SqlPolicy) -> None:
        self.schema = schema
        self.policy = policy

    def _fail(self, code: str, message: str) -> PolicyViolation:
        return _violation(code, message, policy_id=self.policy.version)

    def validate(self, sql: str, *, request_id: str | None = None) -> ValidationResult:
        from app.observability import (
            record_sql_rejection,
            set_observation_attributes,
            span,
        )

        identifier = request_id or str(uuid4())
        started = perf_counter()
        with span("sql.validate", as_type="guardrail") as observation:
            violation = self._check(sql)
            set_observation_attributes(
                observation,
                {
                    "sql.validation.allowed": violation is None,
                    "sql.validation.code": violation.code if violation else None,
                },
            )
        if violation:
            record_sql_rejection(violation.code)
        result = ValidationResult(
            request_id=identifier,
            allowed=violation is None,
            policy_version=self.policy.version,
            dialect=self.schema.database.database_type,
            violations=[violation] if violation else [],
            validation_latency_ms=round((perf_counter() - started) * 1000, 2),
        )
        logger.info(
            "sql_validation request_id=%s allowed=%s code=%s latency_ms=%s",
            identifier,
            result.allowed,
            violation.code if violation else None,
            result.validation_latency_ms,
        )
        return result

    def _check(self, sql: str) -> PolicyViolation | None:
        if not sql or not sql.strip():
            return self._fail("INVALID_SQL", "SQL must not be empty")
        if len(sql) > self.policy.max_sql_length:
            return self._fail("SQL_TOO_LONG", "SQL exceeds the configured length limit")
        if any(ord(char) < 32 and char not in "\t\n\r" for char in sql):
            return self._fail(
                "INVALID_SQL", "SQL contains an invalid control character"
            )
        dialect = self.schema.database.database_type
        if dialect not in _SUPPORTED_DIALECTS:
            return self._fail(
                "UNSUPPORTED_DIALECT",
                "Secure execution supports SQLite and PostgreSQL only",
            )
        read_dialect = _sqlglot_dialect(dialect)
        try:
            statements = sqlglot.parse(sql, read=read_dialect, error_level="RAISE")
        except (ParseError, ValueError, TypeError, RecursionError):
            return self._fail("INVALID_SQL", "SQL could not be parsed")
        if len(statements) != 1 or statements[0] is None:
            return self._fail(
                "MULTIPLE_STATEMENTS", "Exactly one SQL statement is required"
            )
        tree = statements[0]
        nodes = list(tree.walk())
        if len(nodes) > self.policy.max_ast_nodes or any(
            node.depth > 100 for node in nodes
        ):
            return self._fail(
                "QUERY_TOO_COMPLEX", "SQL query exceeds the complexity limit"
            )
        if not isinstance(tree, _QUERY_ROOTS):
            return self._fail(
                "FORBIDDEN_OPERATION", "Only read-only SELECT queries are allowed"
            )
        allowed_funcs = self.policy.supported_functions | {
            "CAST",
            "CASE",
            "EXISTS",
            "IF",
            "TIME_TO_STR",
            "TS_OR_DS_TO_TIMESTAMP",
        }
        for node in nodes:
            if isinstance(
                node,
                (
                    exp.Insert,
                    exp.Update,
                    exp.Delete,
                    exp.Merge,
                    exp.Create,
                    exp.Drop,
                    exp.Alter,
                    exp.Copy,
                    exp.Grant,
                    exp.Revoke,
                    exp.Command,
                ),
            ):
                return self._fail(
                    "FORBIDDEN_OPERATION",
                    "Write or administrative SQL is not allowed",
                )
            if isinstance(node, exp.Select) and not node.expressions:
                return self._fail("INVALID_SQL", "SELECT must contain a projection")
            if isinstance(node, exp.Func):
                # Allow only real boolean connectors, never Anonymous("AND"/"OR").
                if isinstance(node, (exp.And, exp.Or)):
                    continue
                function_name = (
                    node.name.upper()
                    if isinstance(node, exp.Anonymous)
                    else node.sql_name().upper()
                )
                if function_name not in allowed_funcs:
                    return self._fail(
                        "FORBIDDEN_FUNCTION", "SQL function is not approved"
                    )
            elif (
                type(node).__name__ not in _ALLOWED_NODES
                and not _is_safe_date_unit(node)
                and not _is_safe_filter_clause(node)
                and not _is_safe_interval(node)
            ):
                return self._fail(
                    "UNSUPPORTED_SYNTAX", "SQL construct is not supported"
                )
            if isinstance(node, exp.Table):
                if node.catalog:
                    return self._fail(
                        "UNSUPPORTED_SYNTAX",
                        "Cross-database table names are not supported",
                    )
                if dialect == "sqlite" and node.db:
                    return self._fail(
                        "UNSUPPORTED_SYNTAX",
                        "Qualified database names are not supported",
                    )
                if dialect == "postgresql" and node.db:
                    if not self.policy.schema_allowed(node.db):
                        return self._fail(
                            "RESTRICTED_SCHEMA",
                            "SQL references an unauthorized schema",
                        )
        actual_tables = {table.name.casefold() for table in self.schema.tables}
        default_pg_schema = (
            next(iter(sorted(self.policy.allowed_schemas)), "public")
            if dialect == "postgresql"
            else ""
        )
        for scope in traverse_scope(tree):
            for _, source in scope.selected_sources.values():
                if isinstance(source, exp.Table):
                    table_name = source.name.casefold()
                    qualified_name = (
                        f"{source.db.casefold()}.{table_name}"
                        if dialect == "postgresql" and source.db
                        else table_name
                    )
                    candidate = (
                        qualified_name
                        if qualified_name in actual_tables
                        else table_name
                    )
                    if candidate not in actual_tables:
                        return self._fail(
                            "UNKNOWN_TABLE", "SQL references an unknown table"
                        )
                    if not self.policy.table_allowed(candidate):
                        return self._fail(
                            "RESTRICTED_TABLE", "SQL references a restricted table"
                        )
        try:
            qualify_schema = (
                _pg_schema_map(self.schema, default_pg_schema)
                if dialect == "postgresql"
                and any("." in t.name for t in self.schema.tables)
                else _schema_map(self.schema)
            )
            qualified = qualify(
                tree.copy(),
                dialect=read_dialect,
                schema=qualify_schema,
                validate_qualify_columns=True,
                expand_stars=True,
            )
        except (OptimizeError, ValueError, KeyError, RecursionError):
            if _has_ambiguous_column(tree, self.schema):
                return self._fail(
                    "AMBIGUOUS_COLUMN", "SQL column reference is ambiguous"
                )
            return self._fail("UNKNOWN_COLUMN", "SQL references an unknown column")
        for scope in traverse_scope(qualified):
            for column in scope.columns:
                source = scope.selected_sources.get(column.table)
                if source and isinstance(source[1], exp.Table):
                    raw_tbl = source[1].name
                    table_name = (
                        f"{source[1].db}.{raw_tbl}"
                        if dialect == "postgresql"
                        and source[1].db
                        and f"{source[1].db}.{raw_tbl}".casefold() in actual_tables
                        else raw_tbl
                    )
                    if not self.policy.column_allowed(table_name, column.name):
                        return self._fail(
                            "RESTRICTED_COLUMN", "SQL references a restricted column"
                        )
        return None
