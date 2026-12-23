"""Immutable, request-scoped analytics context with isolated schema cache."""

from __future__ import annotations

import threading
import time
from dataclasses import dataclass
from typing import Callable, Literal
from uuid import UUID

from sqlalchemy import Engine

from app.connection_pool import pool_manager
from app.connection_store import get_connection_with_secret
from app.core.config import settings
from app.database import DatabaseConfigurationError, database_is_available, get_engine
from app.database_schemas import SchemaResponse
from app.schema_service import SchemaService
from app.sql_policy import SqlPolicy, policy_for_schema, postgres_policy_for_schema

DEMO_CONNECTION_ID = "demo"
SchemaCacheKey = tuple[str, str, int]  # (owner_key, connection_id, credential_version)
_SCHEMA_CACHE_TTL_SECONDS = 60.0
_SCHEMA_CACHE_MAX_ENTRIES = 64


class ConnectionNotFoundError(LookupError):
    """Requested analytics connection does not exist or is not owned by the caller."""


@dataclass(frozen=True)
class _CachedSchema:
    schema: SchemaResponse
    expires_at: float


class SchemaCache:
    """Bounded schema cache isolated by (owner, connection, credential_version)."""

    def __init__(self, ttl_seconds: float = _SCHEMA_CACHE_TTL_SECONDS) -> None:
        self._lock = threading.Lock()
        self._ttl = ttl_seconds
        self._entries: dict[SchemaCacheKey, _CachedSchema] = {}

    def get(self, key: SchemaCacheKey) -> SchemaResponse | None:
        now = time.monotonic()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            if now >= entry.expires_at:
                self._entries.pop(key, None)
                return None
            return entry.schema

    def set(self, key: SchemaCacheKey, schema: SchemaResponse) -> None:
        now = time.monotonic()
        with self._lock:
            if len(self._entries) >= _SCHEMA_CACHE_MAX_ENTRIES:
                expired = [k for k, v in self._entries.items() if now >= v.expires_at]
                for k in expired:
                    self._entries.pop(k, None)
                if len(self._entries) >= _SCHEMA_CACHE_MAX_ENTRIES:
                    oldest_key = min(
                        self._entries.items(), key=lambda item: item[1].expires_at
                    )[0]
                    self._entries.pop(oldest_key, None)
            self._entries[key] = _CachedSchema(
                schema=schema, expires_at=now + self._ttl
            )

    def invalidate(self, owner_id: UUID, connection_id: UUID) -> None:
        owner_key = str(owner_id)
        conn_key = str(connection_id)
        with self._lock:
            stale = [k for k in self._entries if k[0] == owner_key and k[1] == conn_key]
            for k in stale:
                self._entries.pop(k, None)

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()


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
    def cache_key(self) -> SchemaCacheKey:
        return (
            str(self.owner_id) if self.owner_id else "global",
            self.connection_id,
            self.credential_version,
        )

    def load_schema(self) -> SchemaResponse:
        if self.use_cache:
            cached = schema_cache.get(self.cache_key)
            if cached is not None:
                return cached
        engine = self.engine_factory()
        schemas = self.allowed_schemas if self.dialect == "postgresql" else None
        schema = SchemaService(engine, allowed_schemas=schemas).schema()
        if self.use_cache:
            schema_cache.set(self.cache_key, schema)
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
    use_cache: bool = False,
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
