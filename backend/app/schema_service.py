"""Dynamic schema discovery, independent of HTTP routing."""

from pathlib import Path

from sqlalchemy import Engine, func, inspect, select, table
from sqlalchemy.engine import Connection
from sqlalchemy.engine.reflection import Inspector

from app.database_schemas import (
    ColumnInfo,
    DatabaseMetadata,
    ForeignKeyInfo,
    SchemaResponse,
    TableInfo,
    TablesResponse,
    TableSummary,
)


class SchemaService:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def _database_name(self) -> str:
        name = self.engine.url.database
        if not name or name == ":memory:":
            return "memory"
        if self.engine.dialect.name == "sqlite":
            return Path(name).stem
        return name

    def _metadata(self, table_count: int) -> DatabaseMetadata:
        return DatabaseMetadata(
            database_type=self.engine.dialect.name,
            database_name=self._database_name(),
            connection_status="connected",
            table_count=table_count,
        )

    def _table(
        self, connection: Connection, inspector: Inspector, table_name: str
    ) -> TableInfo:
        primary_key = inspector.get_pk_constraint(table_name).get(
            "constrained_columns", []
        )
        foreign_keys = [
            ForeignKeyInfo(
                source_table=table_name,
                source_column=source_column,
                referenced_table=foreign_key["referred_table"],
                referenced_column=referenced_column,
            )
            for foreign_key in inspector.get_foreign_keys(table_name)
            for source_column, referenced_column in zip(
                foreign_key["constrained_columns"], foreign_key["referred_columns"]
            )
        ]
        references = {
            key.source_column: f"{key.referenced_table}.{key.referenced_column}"
            for key in foreign_keys
        }
        columns = [
            ColumnInfo(
                name=column["name"],
                data_type=str(column["type"]),
                nullable=bool(column.get("nullable", True)),
                is_primary_key=column["name"] in primary_key,
                default=(
                    str(column["default"])
                    if column.get("default") is not None
                    else None
                ),
                foreign_key=references.get(column["name"]),
            )
            for column in inspector.get_columns(table_name)
        ]
        # SQLite optimizes COUNT(*) on ordinary tables. Other databases may not.
        row_count = (
            connection.scalar(select(func.count()).select_from(table(table_name)))
            if self.engine.dialect.name == "sqlite"
            else None
        )
        return TableInfo(
            name=table_name,
            column_count=len(columns),
            row_count=row_count,
            primary_key=primary_key,
            foreign_keys=foreign_keys,
            columns=columns,
        )

    def schema(self) -> SchemaResponse:
        with self.engine.connect() as connection:
            inspector = inspect(connection)
            names = sorted(inspector.get_table_names())
            tables = [self._table(connection, inspector, name) for name in names]
            return SchemaResponse(
                database=self._metadata(len(names)),
                tables=tables,
                relationships=[key for item in tables for key in item.foreign_keys],
            )

    def tables(self) -> TablesResponse:
        schema = self.schema()
        return TablesResponse(
            database=schema.database,
            tables=[
                TableSummary(
                    name=item.name,
                    column_count=item.column_count,
                    row_count=item.row_count,
                )
                for item in schema.tables
            ],
        )

    def table(self, name: str) -> TableInfo | None:
        with self.engine.connect() as connection:
            inspector = inspect(connection)
            if name not in inspector.get_table_names():
                return None
            return self._table(connection, inspector, name)
