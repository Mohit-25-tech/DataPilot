"""Explicit, request-scoped allow policies for SQLite and PostgreSQL queries."""

from dataclasses import dataclass, field

from app.core.config import Settings, settings
from app.database_schemas import SchemaResponse

POLICY_VERSION = "sqlite-analytics-v1"
POSTGRES_POLICY_VERSION = "postgresql-analytics-v1"
SUPPORTED_POLICY_VERSIONS = frozenset({POLICY_VERSION, POSTGRES_POLICY_VERSION})

SYSTEM_SCHEMAS = frozenset(
    {
        "pg_catalog",
        "information_schema",
        "pg_toast",
        "auth",
        "storage",
        "vault",
        "extensions",
        "realtime",
        "datapilot_private",
        "supabase_functions",
        "graphql",
        "graphql_public",
        "pgsodium",
        "pgsodium_masks",
    }
)

# Keep these lists small. Unknown functions fail closed.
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

# Strict PostgreSQL allowlist: blocks pg_sleep, pg_read_file, dblink, lo_*, nextval.
POSTGRES_DEFAULT_FUNCTIONS = frozenset(
    {
        "ABS",
        "AVG",
        "BTRIM",
        "CEIL",
        "CEILING",
        "CHAR_LENGTH",
        "CHARACTER_LENGTH",
        "COALESCE",
        "CONCAT",
        "COUNT",
        "CURRENT_DATE",
        "DATE_PART",
        "DATE_TRUNC",
        "EXTRACT",
        "FLOOR",
        "GREATEST",
        "INITCAP",
        "LEAST",
        "LEFT",
        "LENGTH",
        "LOWER",
        "LTRIM",
        "MAX",
        "MIN",
        "NULLIF",
        "POSITION",
        "REPLACE",
        "RIGHT",
        "ROUND",
        "RTRIM",
        "SPLIT_PART",
        "STDDEV",
        "SUBSTR",
        "SUBSTRING",
        "SUM",
        "TIMESTAMP_TRUNC",
        "TO_CHAR",
        "TO_DATE",
        "TO_TIMESTAMP",
        "TRIM",
        "UPPER",
        "VARIANCE",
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
    allowed_schemas: frozenset[str] = frozenset()
    supported_functions: frozenset[str] = field(
        default_factory=lambda: DEFAULT_FUNCTIONS
    )
    max_sql_length: int = 10000
    max_ast_nodes: int = 1000
    max_rows: int = 1000
    timeout_seconds: float = 5
    max_result_bytes: int = 1048576
    version: str = POLICY_VERSION

    def schema_allowed(self, schema_name: str) -> bool:
        name = schema_name.casefold()
        if name in SYSTEM_SCHEMAS:
            return False
        return not self.allowed_schemas or name in self.allowed_schemas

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


def postgres_policy_for_schema(
    schema: SchemaResponse,
    *,
    allowed_schemas: tuple[str, ...] = ("public",),
    allowed_tables: tuple[str, ...] = (),
    config: Settings = settings,
) -> SqlPolicy:
    """Build a fail-closed PostgreSQL policy scoped to one user connection."""
    safe_schemas = frozenset(
        s.strip().casefold()
        for s in allowed_schemas
        if s.strip() and s.strip().casefold() not in SYSTEM_SCHEMAS
    ) or frozenset({"public"})
    discovered = frozenset(table.name.casefold() for table in schema.tables)
    configured = frozenset(t.strip().casefold() for t in allowed_tables if t.strip())
    # If the connection owner configured an explicit table allowlist, intersect it.
    # Otherwise allow only tables discovered inside the connection's allowed schemas.
    permitted_tables = discovered & configured if configured else discovered
    return SqlPolicy(
        allowed_tables=permitted_tables,
        allowed_schemas=safe_schemas,
        supported_functions=POSTGRES_DEFAULT_FUNCTIONS,
        max_sql_length=config.sql_max_length,
        max_ast_nodes=config.sql_max_ast_nodes,
        max_rows=config.query_max_rows,
        timeout_seconds=config.query_timeout_seconds,
        max_result_bytes=config.query_max_result_bytes,
        version=POSTGRES_POLICY_VERSION,
    )
