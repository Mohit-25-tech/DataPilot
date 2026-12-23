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
    def __init__(
        self, engine: Engine, *, allowed_schemas: tuple[str, ...] | None = None
    ) -> None:
        self.engine = engine
        self.allowed_schemas = allowed_schemas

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
        self,
        connection: Connection,
        inspector: Inspector,
        table_name: str,
        *,
        schema_name: str | None = None,
        display_name: str | None = None,
    ) -> TableInfo:
        public_name = display_name or table_name
        primary_key = inspector.get_pk_constraint(table_name, schema=schema_name).get(
            "constrained_columns", []
        )
        foreign_keys = [
            ForeignKeyInfo(
                source_table=public_name,
                source_column=source_column,
                referenced_table=(
                    f"{foreign_key['referred_schema']}.{foreign_key['referred_table']}"
                    if schema_name
                    and self.allowed_schemas
                    and len(self.allowed_schemas) > 1
                    and foreign_key.get("referred_schema")
                    else foreign_key["referred_table"]
                ),
                referenced_column=referenced_column,
            )
            for foreign_key in inspector.get_foreign_keys(
                table_name, schema=schema_name
            )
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
            for column in inspector.get_columns(table_name, schema=schema_name)
        ]
        # SQLite optimizes COUNT(*) on ordinary tables. Other databases may not.
        row_count = (
            connection.scalar(select(func.count()).select_from(table(table_name)))
            if self.engine.dialect.name == "sqlite"
            else None
        )
        return TableInfo(
            name=public_name,
            column_count=len(columns),
            row_count=row_count,
            primary_key=primary_key,
            foreign_keys=foreign_keys,
            columns=columns,
        )

    def _schema_targets(
        self, inspector: Inspector
    ) -> list[tuple[str | None, str, str]]:
        if self.engine.dialect.name != "postgresql" or not self.allowed_schemas:
            return [(None, name, name) for name in sorted(inspector.get_table_names())]
        from app.sql_policy import SYSTEM_SCHEMAS

        available = {item.casefold(): item for item in inspector.get_schema_names()}
        targets: list[tuple[str | None, str, str]] = []
        qualify_names = len(self.allowed_schemas) > 1
        for requested in self.allowed_schemas:
            if requested.casefold() in SYSTEM_SCHEMAS:
                continue
            actual_schema = available.get(requested.casefold())
            if not actual_schema:
                continue
            for tbl in sorted(inspector.get_table_names(schema=actual_schema)):
                display = f"{actual_schema}.{tbl}" if qualify_names else tbl
                targets.append((actual_schema, tbl, display))
        return targets

    def schema(self) -> SchemaResponse:
        with self.engine.connect() as connection:
            inspector = inspect(connection)
            targets = self._schema_targets(inspector)
            tables = [
                self._table(
                    connection,
                    inspector,
                    tbl_name,
                    schema_name=schema_name,
                    display_name=display_name,
                )
                for schema_name, tbl_name, display_name in targets
            ]
            return SchemaResponse(
                database=self._metadata(len(tables)),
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
            for schema_name, tbl_name, display_name in self._schema_targets(inspector):
                if display_name.casefold() == name.casefold():
                    return self._table(
                        connection,
                        inspector,
                        tbl_name,
                        schema_name=schema_name,
                        display_name=display_name,
                    )
            return None
