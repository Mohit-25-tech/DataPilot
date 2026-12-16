"""Convert inspected metadata into concise, deterministic model context."""

import json
from dataclasses import dataclass

from app.database_schemas import SchemaResponse
from app.llm import GenerationFailure


@dataclass(frozen=True)
class SchemaContext:
    dialect: str
    text: str


def _identifier(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def build_schema_context(schema: SchemaResponse) -> SchemaContext:
    if not schema.tables:
        raise GenerationFailure(
            "empty_schema", "The database has no discoverable tables"
        )

    lines = [f"Dialect: {_identifier(schema.database.database_type)}"]
    for table in sorted(schema.tables, key=lambda item: item.name):
        lines.append(f"Table {_identifier(table.name)}")
        for column in sorted(table.columns, key=lambda item: item.name):
            flags = ["PRIMARY KEY"] if column.is_primary_key else []
            if not column.nullable:
                flags.append("NOT NULL")
            suffix = f" {' '.join(flags)}" if flags else ""
            lines.append(
                f"  {_identifier(column.name)} {_identifier(column.data_type)}{suffix}"
            )

    relationships = sorted(
        {
            (
                key.source_table,
                key.source_column,
                key.referenced_table,
                key.referenced_column,
            )
            for key in schema.relationships
        }
    )
    if relationships:
        lines.append("Foreign keys:")
        for source_table, source_column, target_table, target_column in relationships:
            lines.append(
                f"  {_identifier(source_table)}.{_identifier(source_column)}"
                f" -> {_identifier(target_table)}.{_identifier(target_column)}"
            )

    return SchemaContext(dialect=schema.database.database_type, text="\n".join(lines))
