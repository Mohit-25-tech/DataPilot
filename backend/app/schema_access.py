"""Apply the same SQL access policy to schema metadata and model context."""

from app.database_schemas import SchemaResponse, TableInfo
from app.sql_policy import SqlPolicy


def filter_schema(schema: SchemaResponse, policy: SqlPolicy) -> SchemaResponse:
    permitted = {
        table.name.casefold(): table
        for table in schema.tables
        if policy.table_allowed(table.name)
        and not table.name.casefold().startswith("sqlite_")
    }
    visible_columns = {
        name: {
            column.name.casefold()
            for column in table.columns
            if policy.column_allowed(table.name, column.name)
        }
        for name, table in permitted.items()
    }
    relationships = [
        key
        for key in schema.relationships
        if key.source_table.casefold() in permitted
        and key.referenced_table.casefold() in permitted
        and key.source_column.casefold() in visible_columns[key.source_table.casefold()]
        and key.referenced_column.casefold()
        in visible_columns[key.referenced_table.casefold()]
    ]
    tables: list[TableInfo] = []
    for name, table in permitted.items():
        columns = [
            column.model_copy(
                update={
                    "default": None,
                    "foreign_key": column.foreign_key
                    if any(
                        key.source_table.casefold() == name
                        and key.source_column.casefold() == column.name.casefold()
                        for key in relationships
                    )
                    else None,
                }
            )
            for column in table.columns
            if column.name.casefold() in visible_columns[name]
        ]
        tables.append(
            table.model_copy(
                update={
                    "columns": columns,
                    "column_count": len(columns),
                    "row_count": None,
                    "primary_key": [
                        column
                        for column in table.primary_key
                        if column.casefold() in visible_columns[name]
                    ],
                    "foreign_keys": [
                        key
                        for key in relationships
                        if key.source_table.casefold() == name
                    ],
                }
            )
        )
    return SchemaResponse(
        database=schema.database.model_copy(update={"table_count": len(tables)}),
        tables=tables,
        relationships=relationships,
    )
