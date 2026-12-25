"""Immutable, request-scoped analytics context with isolated schema cache."""

from __future__ import annotations

import hashlib
import json
import os
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Literal
from uuid import UUID

from sqlalchemy import Engine

from app.connection_pool import pool_manager
from app.connection_store import get_connection_with_secret
from app.core.config import settings
from app.database import (
    DatabaseConfigurationError,
    database_is_available,
    get_engine,
    resolve_database_url,
)
from app.database_schemas import SchemaResponse
from app.observability import record_cache_event
from app.schema_service import SchemaService
from app.sql_policy import (
    POLICY_VERSION,
    POSTGRES_POLICY_VERSION,
    SqlPolicy,
    policy_for_schema,
    postgres_policy_for_schema,
)

DEMO_CONNECTION_ID = "demo"
SchemaCacheKey = tuple[str, str, int]  # (owner_key, connection_id, credential_version)
_SCHEMA_CACHE_TTL_SECONDS = 300.0
_SCHEMA_CACHE_MAX_ENTRIES = 64


class ConnectionNotFoundError(LookupError):
    """Requested analytics connection does not exist or is not owned by the caller."""


@dataclass
class _CachedSchema:
    schema: SchemaResponse
    fingerprint: str
    expires_at: float
    last_accessed: float


def compute_schema_fingerprint(schema: SchemaResponse) -> str:
    """Return a stable SHA-256 fingerprint of schema structure and relationships."""
    payload = {
        "database_type": schema.database.database_type,
        "database_name": schema.database.database_name,
        "tables": [
            {
                "name": table.name,
                "primary_key": list(table.primary_key),
                "columns": [
                    {
                        "name": col.name,
                        "data_type": col.data_type,
                        "nullable": col.nullable,
                        "is_primary_key": col.is_primary_key,
                        "foreign_key": col.foreign_key,
                    }
                    for col in table.columns
                ],
                "foreign_keys": [
                    {
                        "source_column": fk.source_column,
                        "referenced_table": fk.referenced_table,
                        "referenced_column": fk.referenced_column,
                    }
                    for fk in table.foreign_keys
                ],
            }
            for table in sorted(schema.tables, key=lambda item: item.name.casefold())
        ],
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def compute_policy_fingerprint(
    *,
    dialect: str,
    allowed_schemas: tuple[str, ...] = (),
    allowed_tables: tuple[str, ...] = (),
) -> str:
    """Return a stable SHA-256 fingerprint of active SQL security policy settings."""
    if dialect == "postgresql":
        payload = {
            "dialect": dialect,
            "version": POSTGRES_POLICY_VERSION,
            "allowed_schemas": sorted(
                s.strip().casefold() for s in allowed_schemas if s.strip()
            ),
            "allowed_tables": sorted(
                t.strip().casefold() for t in allowed_tables if t.strip()
            ),
            "max_sql_length": settings.sql_max_length,
            "max_ast_nodes": settings.sql_max_ast_nodes,
            "max_rows": settings.query_max_rows,
            "max_result_bytes": settings.query_max_result_bytes,
            "timeout_seconds": settings.query_timeout_seconds,
        }
    else:
        payload = {
            "dialect": dialect,
            "version": POLICY_VERSION,
            "sql_allowed_tables": sorted(
                t.strip().casefold()
                for t in (settings.sql_allowed_tables or "").split(",")
                if t.strip()
            ),
            "sql_denied_tables": sorted(
                t.strip().casefold()
                for t in (settings.sql_denied_tables or "").split(",")
                if t.strip()
            ),
            "sql_allowed_columns": sorted(
                c.strip().casefold()
                for c in (settings.sql_allowed_columns or "").split(",")
                if c.strip()
            ),
            "sql_denied_columns": sorted(
                c.strip().casefold()
                for c in (settings.sql_denied_columns or "").split(",")
                if c.strip()
            ),
            "max_sql_length": settings.sql_max_length,
            "max_ast_nodes": settings.sql_max_ast_nodes,
            "max_rows": settings.query_max_rows,
            "max_result_bytes": settings.query_max_result_bytes,
            "timeout_seconds": settings.query_timeout_seconds,
        }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _sqlite_cache_key(database_url: str | None) -> SchemaCacheKey | None:
    """Build a stat-versioned cache key for a local SQLite file so edits invalidate."""
    if not database_url:
        return None
    try:
        url = resolve_database_url(database_url)
    except DatabaseConfigurationError:
        return None
    if url.get_backend_name() != "sqlite" or not url.database:
        return None
    if url.database == ":memory:":
        return None
    try:
        path = Path(url.database)
        stat = os.stat(path)
    except OSError:
        return None
    # Encode file identity + mtime + size so modified DBs never serve stale schema.
    identity = f"{DEMO_CONNECTION_ID}:{path.resolve()}:{stat.st_size}"
    return ("global", identity, stat.st_mtime_ns)


class SchemaCache:
    """Bounded LRU/TTL schema cache isolated by owner, connection, and version."""

    def __init__(
        self,
        ttl_seconds: float | None = None,
        max_entries: int | None = None,
    ) -> None:
        self._lock = threading.Lock()
        self._ttl_override = ttl_seconds
        self._max_override = max_entries
        self._entries: dict[SchemaCacheKey, _CachedSchema] = {}
        self._hits = 0
        self._misses = 0
        self._evictions = 0

    @property
    def _ttl(self) -> float:
        return (
            self._ttl_override
            if self._ttl_override is not None
            else settings.schema_cache_ttl_seconds
        )

    @property
    def _max_entries(self) -> int:
        return (
            self._max_override
            if self._max_override is not None
            else settings.schema_cache_max_entries
        )

    def get(self, key: SchemaCacheKey) -> SchemaResponse | None:
        entry = self.get_entry(key)
        return entry[0] if entry is not None else None

    def get_entry(self, key: SchemaCacheKey) -> tuple[SchemaResponse, str] | None:
        now = time.monotonic()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                self._misses += 1
                record_cache_event("schema", "miss")
                return None
            if now >= entry.expires_at:
                self._entries.pop(key, None)
                self._evictions += 1
                self._misses += 1
                record_cache_event("schema", "evict")
                record_cache_event("schema", "miss")
                return None
            entry.last_accessed = now
            self._hits += 1
            record_cache_event("schema", "hit")
            return entry.schema, entry.fingerprint

    def peek_fingerprint(self, key: SchemaCacheKey) -> str | None:
        """Return cached schema fingerprint without emitting hit/miss telemetry."""
        now = time.monotonic()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None or now >= entry.expires_at:
                return None
            return entry.fingerprint

    def set(self, key: SchemaCacheKey, schema: SchemaResponse) -> str:
        fingerprint = compute_schema_fingerprint(schema)
        now = time.monotonic()
        max_entries = self._max_entries
        ttl = self._ttl
        with self._lock:
            if key not in self._entries and len(self._entries) >= max_entries:
                expired = [k for k, v in self._entries.items() if now >= v.expires_at]
                for k in expired:
                    self._entries.pop(k, None)
                    self._evictions += 1
                    record_cache_event("schema", "evict")
                while len(self._entries) >= max_entries:
                    lru_key = min(
                        self._entries.items(), key=lambda item: item[1].last_accessed
                    )[0]
                    self._entries.pop(lru_key, None)
                    self._evictions += 1
                    record_cache_event("schema", "evict")
            self._entries[key] = _CachedSchema(
                schema=schema,
                fingerprint=fingerprint,
                expires_at=now + ttl,
                last_accessed=now,
            )
        return fingerprint

    def invalidate(self, owner_id: UUID, connection_id: UUID) -> int:
        owner_key = str(owner_id)
        conn_key = str(connection_id)
        removed = 0
        with self._lock:
            stale = [k for k in self._entries if k[0] == owner_key and k[1] == conn_key]
            for k in stale:
                self._entries.pop(k, None)
                removed += 1
        if removed:
            record_cache_event("schema", "invalidated")
        return removed

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()
            self._hits = 0
            self._misses = 0
            self._evictions = 0

    def stats(self) -> dict[str, int]:
        with self._lock:
            return {
                "entries": len(self._entries),
                "hits": self._hits,
                "misses": self._misses,
                "evictions": self._evictions,
            }


schema_cache = SchemaCache()


@dataclass(frozen=True)
class AnalyticsContext:
    """Immutable descriptor for one analytics source. Never holds passwords."""

    connection_id: str
    owner_id: UUID | None
    dialect: Literal["sqlite", "postgresql"]
    display_name: str
    allowed_schemas: tuple[str, ...]
    allowed_tables: tuple[str, ...]
    credential_version: int
    engine_factory: Callable[[], Engine]
    sqlite_database_url: str | None = None
    use_cache: bool = True

    @property
    def is_demo(self) -> bool:
        return self.connection_id == DEMO_CONNECTION_ID

    @property
    def cache_key(self) -> SchemaCacheKey | None:
        if self.is_demo:
            return _sqlite_cache_key(self.sqlite_database_url)
        return (
            str(self.owner_id) if self.owner_id else "global",
            self.connection_id,
            self.credential_version,
        )

    def peek_schema_fingerprint(self) -> str | None:
        key = self.cache_key
        if not self.use_cache or key is None:
            return None
        return schema_cache.peek_fingerprint(key)

    def policy_fingerprint(self) -> str:
        return compute_policy_fingerprint(
            dialect=self.dialect,
            allowed_schemas=self.allowed_schemas,
            allowed_tables=self.allowed_tables,
        )

    def load_schema(self) -> SchemaResponse:
        key = self.cache_key
        if self.use_cache and key is not None:
            cached = schema_cache.get(key)
            if cached is not None:
                return cached
        engine = self.engine_factory()
        schemas = self.allowed_schemas if self.dialect == "postgresql" else None
        schema = SchemaService(engine, allowed_schemas=schemas).schema()
        if self.use_cache and key is not None:
            schema_cache.set(key, schema)
        return schema

    def is_available(self) -> bool:
        return database_is_available(self.engine_factory())

    def policy(self, schema: SchemaResponse) -> SqlPolicy:
        if self.dialect == "postgresql":
            return postgres_policy_for_schema(
                schema,
                allowed_schemas=self.allowed_schemas,
                allowed_tables=self.allowed_tables,
                config=settings,
            )
        return policy_for_schema(schema, settings)


def demo_context(
    *,
    engine_factory: Callable[[], Engine] | None = None,
    database_url: str | None = None,
    use_cache: bool = True,
) -> AnalyticsContext:
    """Build the default Chinook SQLite demo context."""
    return AnalyticsContext(
        connection_id=DEMO_CONNECTION_ID,
        owner_id=None,
        dialect="sqlite",
        display_name="Chinook Demo (SQLite)",
        allowed_schemas=(),
        allowed_tables=(),
        credential_version=0,
        engine_factory=engine_factory or get_engine,
        sqlite_database_url=database_url or settings.database_url,
        use_cache=use_cache,
    )


def resolve_analytics_context(
    owner_id: UUID | None, connection_id: str | None = None
) -> AnalyticsContext:
    """Resolve an immutable AnalyticsContext verified against owner_id."""
    if not connection_id or connection_id == DEMO_CONNECTION_ID:
        return demo_context()
    if owner_id is None:
        raise ConnectionNotFoundError("Connection not found")
    try:
        conn_uuid = UUID(connection_id)
    except ValueError as exc:
        raise ConnectionNotFoundError("Invalid connection identifier") from exc
    secret = get_connection_with_secret(owner_id, conn_uuid)
    if secret is None:
        raise ConnectionNotFoundError("Connection not found")
    if secret.db_type != "postgresql":
        raise DatabaseConfigurationError("Unsupported analytics database type")

    def factory() -> Engine:
        return pool_manager.get_engine(
            owner_id=secret.owner_id,
            connection_id=secret.id,
            credential_version=secret.credential_version,
            db_type=secret.db_type,
            host=secret.host,
            port=secret.port,
            database_name=secret.database_name,
            username=secret.username,
            password=secret.password,
            tls_mode=secret.tls_mode,
        )

    return AnalyticsContext(
        connection_id=str(secret.id),
        owner_id=secret.owner_id,
        dialect="postgresql",
        display_name=secret.name,
        allowed_schemas=secret.allowed_schemas,
        allowed_tables=secret.allowed_tables,
        credential_version=secret.credential_version,
        engine_factory=factory,
        use_cache=True,
    )
