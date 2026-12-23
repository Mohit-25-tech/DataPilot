"""Owner-scoped storage for dynamic analytics connections in the app database."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime
from typing import Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, Field, field_validator
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.app_database import ApplicationDatabaseUnavailable, get_app_engine
from app.connection_crypto import decrypt_secret, encrypt_secret

DbType = Literal["postgresql"]
TlsMode = Literal["require", "verify-ca", "verify-full"]
ConnectionStatus = Literal["untested", "connected", "failed"]

_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")
_SYSTEM_SCHEMAS = frozenset(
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


def _clean_identifiers(values: list[str], *, reject_system: bool = False) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in values:
        item = raw.strip()
        if not item:
            continue
        if not _IDENT_RE.match(item):
            raise ValueError(f"Invalid identifier: {item!r}")
        if reject_system and item.casefold() in _SYSTEM_SCHEMAS:
            raise ValueError(f"System schema is not permitted: {item}")
        folded = item.casefold()
        if folded not in seen:
            seen.add(folded)
            cleaned.append(item)
    return cleaned


class ConnectionCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    db_type: DbType = "postgresql"
    host: str = Field(min_length=1, max_length=253)
    port: int = Field(default=5432, ge=1, le=65535)
    database_name: str = Field(min_length=1, max_length=128)
    username: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=512)
    tls_mode: TlsMode = "require"
    allowed_schemas: list[str] = Field(
        default_factory=lambda: ["public"], max_length=20
    )
    allowed_tables: list[str] = Field(default_factory=list, max_length=100)

    @field_validator("name", "host", "database_name", "username")
    @classmethod
    def strip_value(cls, value: str) -> str:
        stripped = value.strip()
        if not stripped:
            raise ValueError("Field must not be blank")
        return stripped

    @field_validator("allowed_schemas")
    @classmethod
    def validate_schemas(cls, value: list[str]) -> list[str]:
        cleaned = _clean_identifiers(value, reject_system=True)
        return cleaned or ["public"]

    @field_validator("allowed_tables")
    @classmethod
    def validate_tables(cls, value: list[str]) -> list[str]:
        return _clean_identifiers(value)


class ConnectionUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    host: str | None = Field(default=None, min_length=1, max_length=253)
    port: int | None = Field(default=None, ge=1, le=65535)
    database_name: str | None = Field(default=None, min_length=1, max_length=128)
    username: str | None = Field(default=None, min_length=1, max_length=128)
    # Optional: omit or leave empty to keep existing encrypted password.
    password: str | None = Field(default=None, max_length=512)
    tls_mode: TlsMode | None = None
    allowed_schemas: list[str] | None = Field(default=None, max_length=20)
    allowed_tables: list[str] | None = Field(default=None, max_length=100)

    @field_validator("name", "host", "database_name", "username")
    @classmethod
    def strip_optional(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        if not stripped:
            raise ValueError("Field must not be blank")
        return stripped

    @field_validator("allowed_schemas")
    @classmethod
    def validate_schemas(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        cleaned = _clean_identifiers(value, reject_system=True)
        return cleaned or ["public"]

    @field_validator("allowed_tables")
    @classmethod
    def validate_tables(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return _clean_identifiers(value)


class ConnectionTestRequest(BaseModel):
    db_type: DbType = "postgresql"
    host: str = Field(min_length=1, max_length=253)
    port: int = Field(default=5432, ge=1, le=65535)
    database_name: str = Field(min_length=1, max_length=128)
    username: str = Field(min_length=1, max_length=128)
    password: str = Field(min_length=1, max_length=512)
    tls_mode: TlsMode = "require"


class ConnectionSummary(BaseModel):
    """Public metadata returned to clients; never contains password or DSN."""

    id: str
    name: str
    db_type: Literal["sqlite", "postgresql"]
    host: str | None
    port: int | None
    database_name: str
    username: str | None
    tls_mode: TlsMode | None
    allowed_schemas: list[str]
    allowed_tables: list[str]
    credential_version: int
    last_status: ConnectionStatus
    last_tested_at: datetime | None
    is_demo: bool = False
    created_at: datetime | None = None
    updated_at: datetime | None = None


class ConnectionTestResponse(BaseModel):
    ok: bool
    status: Literal["connected", "failed"]
    latency_ms: float | None = None
    message: str


@dataclass(frozen=True)
class StoredConnectionSecret:
    id: UUID
    owner_id: UUID
    name: str
    db_type: str
    host: str
    port: int
    database_name: str
    username: str
    password: str
    tls_mode: str
    allowed_schemas: tuple[str, ...]
    allowed_tables: tuple[str, ...]
    credential_version: int


def _row_to_summary(row) -> ConnectionSummary:
    return ConnectionSummary(
        id=str(row["id"]),
        name=row["name"],
        db_type=row["db_type"],
        host=row["host"],
        port=row["port"],
        database_name=row["database_name"],
        username=row["username"],
        tls_mode=row["tls_mode"],
        allowed_schemas=list(row["allowed_schemas"] or ["public"]),
        allowed_tables=list(row["allowed_tables"] or []),
        credential_version=row["credential_version"],
        last_status=row["last_status"],
        last_tested_at=row["last_tested_at"],
        is_demo=False,
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def list_connections(owner_id: UUID) -> list[ConnectionSummary]:
    try:
        with get_app_engine().begin() as connection:
            rows = (
                connection.execute(
                    text("""
                        SELECT id, name, db_type, host, port, database_name, username,
                               tls_mode, allowed_schemas, allowed_tables,
                               credential_version, last_status, last_tested_at,
                               created_at, updated_at
                        FROM public.datapilot_connections
                        WHERE owner_id = :owner_id
                        ORDER BY created_at ASC
                    """),
                    {"owner_id": owner_id},
                )
                .mappings()
                .all()
            )
            return [_row_to_summary(row) for row in rows]
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def get_connection_summary(
    owner_id: UUID, connection_id: UUID
) -> ConnectionSummary | None:
    try:
        with get_app_engine().begin() as connection:
            row = (
                connection.execute(
                    text("""
                        SELECT id, name, db_type, host, port, database_name, username,
                               tls_mode, allowed_schemas, allowed_tables,
                               credential_version, last_status, last_tested_at,
                               created_at, updated_at
                        FROM public.datapilot_connections
                        WHERE owner_id = :owner_id AND id = :connection_id
                    """),
                    {"owner_id": owner_id, "connection_id": connection_id},
                )
                .mappings()
                .first()
            )
            return _row_to_summary(row) if row else None
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def get_connection_with_secret(
    owner_id: UUID, connection_id: UUID
) -> StoredConnectionSecret | None:
    try:
        with get_app_engine().begin() as connection:
            row = (
                connection.execute(
                    text("""
                        SELECT id, owner_id, name, db_type, host, port, database_name,
                               username, tls_mode, allowed_schemas, allowed_tables,
                               encrypted_password, encryption_key_id, credential_version
                        FROM public.datapilot_connections
                        WHERE owner_id = :owner_id AND id = :connection_id
                    """),
                    {"owner_id": owner_id, "connection_id": connection_id},
                )
                .mappings()
                .first()
            )
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc
    if row is None:
        return None
    password = decrypt_secret(
        bytes(row["encrypted_password"]),
        key_id=row["encryption_key_id"],
        owner_id=row["owner_id"],
        connection_id=row["id"],
        credential_version=row["credential_version"],
    )
    return StoredConnectionSecret(
        id=row["id"],
        owner_id=row["owner_id"],
        name=row["name"],
        db_type=row["db_type"],
        host=row["host"],
        port=row["port"],
        database_name=row["database_name"],
        username=row["username"],
        password=password,
        tls_mode=row["tls_mode"],
        allowed_schemas=tuple(row["allowed_schemas"] or ["public"]),
        allowed_tables=tuple(row["allowed_tables"] or []),
        credential_version=row["credential_version"],
    )


def create_connection(
    owner_id: UUID, request: ConnectionCreateRequest
) -> ConnectionSummary:
    connection_id = uuid4()
    credential_version = 1
    encrypted_password, key_id = encrypt_secret(
        request.password,
        owner_id=owner_id,
        connection_id=connection_id,
        credential_version=credential_version,
    )
    try:
        with get_app_engine().begin() as connection:
            row = (
                connection.execute(
                    text("""
                        INSERT INTO public.datapilot_connections (
                            id, owner_id, name, db_type, host, port, database_name,
                            username, tls_mode, allowed_schemas, allowed_tables,
                            encrypted_password, encryption_key_id, credential_version
                        )
                        VALUES (
                            :id, :owner_id, :name, :db_type, :host, :port,
                            :database_name, :username, :tls_mode, :allowed_schemas,
                            :allowed_tables, :encrypted_password,
                            :encryption_key_id, :credential_version
                        )
                        RETURNING id, name, db_type, host, port, database_name,
                                  username, tls_mode, allowed_schemas, allowed_tables,
                                  credential_version, last_status, last_tested_at,
                                  created_at, updated_at
                    """),
                    {
                        "id": connection_id,
                        "owner_id": owner_id,
                        "name": request.name,
                        "db_type": request.db_type,
                        "host": request.host,
                        "port": request.port,
                        "database_name": request.database_name,
                        "username": request.username,
                        "tls_mode": request.tls_mode,
                        "allowed_schemas": request.allowed_schemas,
                        "allowed_tables": request.allowed_tables,
                        "encrypted_password": encrypted_password,
                        "encryption_key_id": key_id,
                        "credential_version": credential_version,
                    },
                )
                .mappings()
                .one()
            )
            return _row_to_summary(row)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def update_connection(
    owner_id: UUID, connection_id: UUID, request: ConnectionUpdateRequest
) -> ConnectionSummary | None:
    try:
        with get_app_engine().begin() as connection:
            existing = (
                connection.execute(
                    text("""
                        SELECT id, owner_id, name, db_type, host, port, database_name,
                               username, tls_mode, allowed_schemas, allowed_tables,
                               encrypted_password, encryption_key_id, credential_version
                        FROM public.datapilot_connections
                        WHERE owner_id = :owner_id AND id = :connection_id
                        FOR UPDATE
                    """),
                    {"owner_id": owner_id, "connection_id": connection_id},
                )
                .mappings()
                .first()
            )
            if existing is None:
                return None
            rotate = bool(request.password) or any(
                val is not None
                for val in (
                    request.host,
                    request.port,
                    request.database_name,
                    request.username,
                    request.tls_mode,
                )
            )
            new_version = (
                existing["credential_version"] + 1
                if rotate
                else existing["credential_version"]
            )
            if request.password:
                plaintext = request.password
                encrypted_password, key_id = encrypt_secret(
                    plaintext,
                    owner_id=owner_id,
                    connection_id=connection_id,
                    credential_version=new_version,
                )
            elif rotate:
                # Re-bind existing password ciphertext to bumped version AAD.
                plaintext = decrypt_secret(
                    bytes(existing["encrypted_password"]),
                    key_id=existing["encryption_key_id"],
                    owner_id=owner_id,
                    connection_id=connection_id,
                    credential_version=existing["credential_version"],
                )
                encrypted_password, key_id = encrypt_secret(
                    plaintext,
                    owner_id=owner_id,
                    connection_id=connection_id,
                    credential_version=new_version,
                )
            else:
                encrypted_password = bytes(existing["encrypted_password"])
                key_id = existing["encryption_key_id"]
            row = (
                connection.execute(
                    text("""
                        UPDATE public.datapilot_connections
                        SET name = :name,
                            host = :host,
                            port = :port,
                            database_name = :database_name,
                            username = :username,
                            tls_mode = :tls_mode,
                            allowed_schemas = :allowed_schemas,
                            allowed_tables = :allowed_tables,
                            encrypted_password = :encrypted_password,
                            encryption_key_id = :encryption_key_id,
                            credential_version = :credential_version,
                            last_status = CASE
                                WHEN :reset_status THEN 'untested'
                                ELSE last_status
                            END,
                            updated_at = now()
                        WHERE owner_id = :owner_id AND id = :connection_id
                        RETURNING id, name, db_type, host, port, database_name,
                                  username, tls_mode, allowed_schemas, allowed_tables,
                                  credential_version, last_status, last_tested_at,
                                  created_at, updated_at
                    """),
                    {
                        "owner_id": owner_id,
                        "connection_id": connection_id,
                        "name": request.name
                        if request.name is not None
                        else existing["name"],
                        "host": request.host
                        if request.host is not None
                        else existing["host"],
                        "port": request.port
                        if request.port is not None
                        else existing["port"],
                        "database_name": (
                            request.database_name
                            if request.database_name is not None
                            else existing["database_name"]
                        ),
                        "username": (
                            request.username
                            if request.username is not None
                            else existing["username"]
                        ),
                        "tls_mode": (
                            request.tls_mode
                            if request.tls_mode is not None
                            else existing["tls_mode"]
                        ),
                        "allowed_schemas": (
                            request.allowed_schemas
                            if request.allowed_schemas is not None
                            else existing["allowed_schemas"]
                        ),
                        "allowed_tables": (
                            request.allowed_tables
                            if request.allowed_tables is not None
                            else existing["allowed_tables"]
                        ),
                        "encrypted_password": encrypted_password,
                        "encryption_key_id": key_id,
                        "credential_version": new_version,
                        "reset_status": rotate,
                    },
                )
                .mappings()
                .one()
            )
            return _row_to_summary(row)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def delete_connection(owner_id: UUID, connection_id: UUID) -> bool:
    try:
        with get_app_engine().begin() as connection:
            result = connection.execute(
                text("""
                    DELETE FROM public.datapilot_connections
                    WHERE owner_id = :owner_id AND id = :connection_id
                """),
                {"owner_id": owner_id, "connection_id": connection_id},
            )
            return bool(result.rowcount)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def record_connection_status(
    owner_id: UUID, connection_id: UUID, status: Literal["connected", "failed"]
) -> None:
    try:
        with get_app_engine().begin() as connection:
            connection.execute(
                text("""
                    UPDATE public.datapilot_connections
                    SET last_status = :status,
                        last_tested_at = now(),
                        updated_at = now()
                    WHERE owner_id = :owner_id AND id = :connection_id
                """),
                {
                    "owner_id": owner_id,
                    "connection_id": connection_id,
                    "status": status,
                },
            )
    except SQLAlchemyError:
        pass
