"""Bounded, owner-isolated connection pool manager with idle & rotation disposal."""

from __future__ import annotations

import logging
import threading
import time
from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import URL
from sqlalchemy.exc import SQLAlchemyError

from app.connection_security import ValidatedTarget, validate_connection_target
from app.core.config import settings

logger = logging.getLogger(__name__)

PoolKey = tuple[UUID, UUID, int]  # (owner_id, connection_id, credential_version)


@dataclass
class _PoolEntry:
    engine: Engine
    last_used: float
    resolved_ip: str


class ConnectionPoolManager:
    """Manage bounded SQLAlchemy pools for dynamic PostgreSQL analytics sources."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._entries: dict[PoolKey, _PoolEntry] = {}

    def _evict_locked(self, now: float) -> None:
        idle_limit = settings.connection_pool_idle_seconds
        expired = [
            key
            for key, entry in self._entries.items()
            if now - entry.last_used >= idle_limit
        ]
        for key in expired:
            entry = self._entries.pop(key)
            entry.engine.dispose()
        while len(self._entries) >= settings.connection_pool_max_sources:
            oldest_key = min(self._entries.items(), key=lambda item: item[1].last_used)[
                0
            ]
            oldest = self._entries.pop(oldest_key)
            oldest.engine.dispose()

    def build_engine(
        self,
        *,
        target: ValidatedTarget,
        username: str,
        password: str,
        pool_size: int | None = None,
    ) -> Engine:
        url = URL.create(
            drivername="postgresql+psycopg",
            username=username,
            password=password,
            host=target.host,
            port=target.port,
            database=target.database_name,
        )
        timeout = settings.connection_connect_timeout_seconds
        statement_ms = max(100, int(settings.query_timeout_seconds * 1000))
        lock_ms = max(100, min(2000, statement_ms))
        connect_args: dict[str, object] = {
            "hostaddr": target.resolved_ip,
            "sslmode": target.tls_mode,
            "connect_timeout": timeout,
            "prepare_threshold": None,
            "application_name": "datapilot-analytics-ro",
            "options": (
                f"-c default_transaction_read_only=on "
                f"-c statement_timeout={statement_ms} "
                f"-c lock_timeout={lock_ms}"
            ),
        }
        return create_engine(
            url,
            pool_pre_ping=True,
            pool_size=pool_size or settings.connection_pool_size,
            max_overflow=0,
            pool_timeout=timeout,
            pool_recycle=settings.connection_pool_idle_seconds,
            connect_args=connect_args,
        )

    def get_engine(
        self,
        *,
        owner_id: UUID,
        connection_id: UUID,
        credential_version: int,
        db_type: str,
        host: str,
        port: int,
        database_name: str,
        username: str,
        password: str,
        tls_mode: str,
    ) -> Engine:
        key: PoolKey = (owner_id, connection_id, credential_version)
        now = time.monotonic()
        with self._lock:
            existing = self._entries.get(key)
            if existing is not None:
                if now - existing.last_used < settings.connection_pool_idle_seconds:
                    existing.last_used = now
                    return existing.engine
                self._entries.pop(key).engine.dispose()
        # Validate target and DNS outside lock so network calls never stall pools.
        target = validate_connection_target(
            db_type=db_type,
            host=host,
            port=port,
            database_name=database_name,
            tls_mode=tls_mode,
        )
        engine = self.build_engine(target=target, username=username, password=password)
        with self._lock:
            now = time.monotonic()
            # Retire any older credential versions for this same (owner, connection).
            stale = [
                existing_key
                for existing_key in self._entries
                if existing_key[0] == owner_id
                and existing_key[1] == connection_id
                and existing_key[2] != credential_version
            ]
            for stale_key in stale:
                self._entries.pop(stale_key).engine.dispose()
            existing = self._entries.get(key)
            if existing is not None:
                engine.dispose()
                existing.last_used = now
                return existing.engine
            self._evict_locked(now)
            self._entries[key] = _PoolEntry(
                engine=engine, last_used=now, resolved_ip=target.resolved_ip
            )
            return engine

    def dispose_connection(self, owner_id: UUID, connection_id: UUID) -> int:
        disposed = 0
        with self._lock:
            matching = [
                key
                for key in self._entries
                if key[0] == owner_id and key[1] == connection_id
            ]
            for key in matching:
                self._entries.pop(key).engine.dispose()
                disposed += 1
        return disposed

    def dispose_all(self) -> None:
        with self._lock:
            entries = list(self._entries.values())
            self._entries.clear()
        for entry in entries:
            entry.engine.dispose()

    def active_pool_count(self) -> int:
        with self._lock:
            return len(self._entries)

    def test_connection(
        self,
        *,
        db_type: str,
        host: str,
        port: int,
        database_name: str,
        username: str,
        password: str,
        tls_mode: str,
    ) -> float:
        target = validate_connection_target(
            db_type=db_type,
            host=host,
            port=port,
            database_name=database_name,
            tls_mode=tls_mode,
        )
        engine = self.build_engine(
            target=target, username=username, password=password, pool_size=1
        )
        started = time.perf_counter()
        try:
            with engine.connect() as connection:
                connection.execute(text("SELECT 1"))
            return round((time.perf_counter() - started) * 1000, 2)
        except (SQLAlchemyError, OSError) as exc:
            logger.warning("connection_test_failed error_type=%s", type(exc).__name__)
            raise
        finally:
            engine.dispose()


pool_manager = ConnectionPoolManager()
