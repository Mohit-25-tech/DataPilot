"""Explicit, request-scoped allow policy for analytical SQLite queries."""

from dataclasses import dataclass, field

from app.core.config import Settings, settings
from app.database_schemas import SchemaResponse

POLICY_VERSION = "sqlite-analytics-v1"

# Keep this list small. Unknown functions fail closed.
DEFAULT_FUNCTIONS = frozenset(
    {
        "ABS",
        "AVG",
        "COALESCE",
        "COUNT",
        "DATE",
        "DATETIME",
        "IFNULL",
        "LENGTH",
        "LOWER",
        "MAX",
        "MIN",
        "NULLIF",
        "ROUND",
        "STRFTIME",
        "SUBSTR",
        "SUM",
        "TIME",
        "TOTAL",
        "TRIM",
        "UPPER",
    }
)


def _items(value: str | None) -> frozenset[str]:
    return frozenset(
        part.strip().casefold() for part in (value or "").split(",") if part.strip()
    )


@dataclass(frozen=True)
class SqlPolicy:
    allowed_tables: frozenset[str]
    denied_tables: frozenset[str] = frozenset()
    allowed_columns: frozenset[str] = frozenset()
    denied_columns: frozenset[str] = frozenset()
    supported_functions: frozenset[str] = field(
        default_factory=lambda: DEFAULT_FUNCTIONS
    )
    max_sql_length: int = 10000
    max_ast_nodes: int = 1000
    max_rows: int = 1000
    timeout_seconds: float = 5
    max_result_bytes: int = 1048576
    version: str = POLICY_VERSION

    def table_allowed(self, table: str) -> bool:
        name = table.casefold()
        return name in self.allowed_tables and name not in self.denied_tables

    def column_allowed(self, table: str, column: str) -> bool:
        name = f"{table.casefold()}.{column.casefold()}"
        return name not in self.denied_columns and (
            not self.allowed_columns or name in self.allowed_columns
        )


def policy_for_schema(schema: SchemaResponse, config: Settings = settings) -> SqlPolicy:
    discovered = frozenset(
        table.name.casefold()
        for table in schema.tables
        if not table.name.casefold().startswith("sqlite_")
    )
    configured = _items(config.sql_allowed_tables)
    return SqlPolicy(
        allowed_tables=discovered & configured,
        denied_tables=_items(config.sql_denied_tables),
        allowed_columns=_items(config.sql_allowed_columns),
        denied_columns=_items(config.sql_denied_columns),
        max_sql_length=config.sql_max_length,
        max_ast_nodes=config.sql_max_ast_nodes,
        max_rows=config.query_max_rows,
        timeout_seconds=config.query_timeout_seconds,
        max_result_bytes=config.query_max_result_bytes,
    )
