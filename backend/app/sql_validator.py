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


def _violation(code: str, message: str) -> PolicyViolation:
    return PolicyViolation(code=code, message=message, policy_id="sqlite-analytics-v1")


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


class SqlValidator:
    def __init__(self, schema: SchemaResponse, policy: SqlPolicy) -> None:
        self.schema = schema
        self.policy = policy

    def validate(self, sql: str, *, request_id: str | None = None) -> ValidationResult:
        from app.observability import record_sql_rejection, span

        identifier = request_id or str(uuid4())
        started = perf_counter()
        with span("sql.validate") as observation:
            violation = self._check(sql)
            if observation:
                observation.set_attribute("sql.validation.allowed", violation is None)
                if violation:
                    observation.set_attribute("sql.validation.code", violation.code)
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
            return _violation("INVALID_SQL", "SQL must not be empty")
        if len(sql) > self.policy.max_sql_length:
            return _violation("SQL_TOO_LONG", "SQL exceeds the configured length limit")
        if any(ord(char) < 32 and char not in "\t\n\r" for char in sql):
            return _violation(
                "INVALID_SQL", "SQL contains an invalid control character"
            )
        dialect = self.schema.database.database_type
        if dialect != "sqlite":
            return _violation(
                "UNSUPPORTED_DIALECT", "Secure execution supports SQLite only"
            )
        try:
            statements = sqlglot.parse(sql, read=dialect, error_level="RAISE")
        except (ParseError, ValueError, TypeError, RecursionError):
            return _violation("INVALID_SQL", "SQL could not be parsed")
        if len(statements) != 1 or statements[0] is None:
            return _violation(
                "MULTIPLE_STATEMENTS", "Exactly one SQL statement is required"
            )
        tree = statements[0]
        nodes = list(tree.walk())
        if len(nodes) > self.policy.max_ast_nodes or any(
            node.depth > 100 for node in nodes
        ):
            return _violation(
                "QUERY_TOO_COMPLEX", "SQL query exceeds the complexity limit"
            )
        if not isinstance(tree, _QUERY_ROOTS):
            return _violation(
                "FORBIDDEN_OPERATION", "Only read-only SELECT queries are allowed"
            )
        for node in nodes:
            if isinstance(node, exp.Select) and not node.expressions:
                return _violation("INVALID_SQL", "SELECT must contain a projection")
            if isinstance(node, exp.Func):
                function_name = (
                    node.name.upper()
                    if isinstance(node, exp.Anonymous)
                    else node.sql_name().upper()
                )
                if function_name not in self.policy.supported_functions | {
                    "CAST",
                    "CASE",
                    "EXISTS",
                    "IF",
                    "TIME_TO_STR",
                    "TS_OR_DS_TO_TIMESTAMP",
                }:
                    return _violation(
                        "FORBIDDEN_FUNCTION", "SQL function is not approved"
                    )
            elif type(node).__name__ not in _ALLOWED_NODES:
                return _violation(
                    "UNSUPPORTED_SYNTAX", "SQL construct is not supported"
                )
            if isinstance(node, exp.Table) and (node.db or node.catalog):
                return _violation(
                    "UNSUPPORTED_SYNTAX", "Qualified database names are not supported"
                )
        actual_tables = {table.name.casefold() for table in self.schema.tables}
        for scope in traverse_scope(tree):
            for _, source in scope.selected_sources.values():
                if isinstance(source, exp.Table):
                    table_name = source.name.casefold()
                    if table_name not in actual_tables:
                        return _violation(
                            "UNKNOWN_TABLE", "SQL references an unknown table"
                        )
                    if not self.policy.table_allowed(table_name):
                        return _violation(
                            "RESTRICTED_TABLE", "SQL references a restricted table"
                        )
        try:
            qualified = qualify(
                tree.copy(),
                dialect=dialect,
                schema=_schema_map(self.schema),
                validate_qualify_columns=True,
                expand_stars=True,
            )
        except (OptimizeError, ValueError, KeyError, RecursionError):
            if _has_ambiguous_column(tree, self.schema):
                return _violation(
                    "AMBIGUOUS_COLUMN", "SQL column reference is ambiguous"
                )
            return _violation("UNKNOWN_COLUMN", "SQL references an unknown column")
        for scope in traverse_scope(qualified):
            for column in scope.columns:
                source = scope.selected_sources.get(column.table)
                if source and isinstance(source[1], exp.Table):
                    table_name = source[1].name
                    if not self.policy.column_allowed(table_name, column.name):
                        return _violation(
                            "RESTRICTED_COLUMN", "SQL references a restricted column"
                        )
        return None
