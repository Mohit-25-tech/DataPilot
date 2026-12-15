"""Public response models for database discovery endpoints."""

from typing import Literal

from pydantic import BaseModel


class DatabaseHealth(BaseModel):
    status: Literal["connected", "unavailable"]
    database_type: str | None
    available: bool


class DatabaseMetadata(BaseModel):
    database_type: str
    database_name: str
    connection_status: Literal["connected"]
    table_count: int


class ForeignKeyInfo(BaseModel):
    source_table: str
    source_column: str
    referenced_table: str
    referenced_column: str


class ColumnInfo(BaseModel):
    name: str
    data_type: str
    nullable: bool
    is_primary_key: bool
    default: str | None
    foreign_key: str | None


class TableSummary(BaseModel):
    name: str
    column_count: int
    row_count: int | None


class TableInfo(TableSummary):
    primary_key: list[str]
    foreign_keys: list[ForeignKeyInfo]
    columns: list[ColumnInfo]


class TablesResponse(BaseModel):
    database: DatabaseMetadata
    tables: list[TableSummary]


class SchemaResponse(BaseModel):
    database: DatabaseMetadata
    tables: list[TableInfo]
    relationships: list[ForeignKeyInfo]
