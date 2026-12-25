"""Bounded, owner-isolated exact-match query-plan cache and in-flight coalescer.

Stores validated SQL plans ONLY — never query result rows, credentials, or
failed/rejected/unsupported/clarification responses. Every cache hit is still
revalidated against the live policy and executed freshly against the database.
"""

from __future__ import annotations

import asyncio
import re
import threading
import time
from dataclasses import dataclass
from uuid import UUID

from app.core.config import settings
from app.observability import record_cache_event

_WHITESPACE_RE = re.compile(r"\s+")
# Bump when SQL prompt, validator, or semantic checks change to invalidate old plans.
PLAN_CACHE_VERSION = 3

# (owner, connection, credential_version, dialect, norm_question, schema_fp, policy_fp)
QueryPlanCacheKey = tuple[str, str, int, str, str, str, str]


def normalize_question(question: str) -> str:
    """Normalize whitespace and casing for conservative exact-match plan lookup."""
    return _WHITESPACE_RE.sub(" ", question.strip()).casefold()


def make_query_plan_key(
    *,
    owner_id: UUID | str | None,
    connection_id: str,
    credential_version: int,
    dialect: str,
    question: str,
    schema_fingerprint: str,
    policy_fingerprint: str,
) -> QueryPlanCacheKey:
    owner_key = str(owner_id) if owner_id is not None else "global"
    return (
        owner_key,
        connection_id,
        credential_version,
        dialect,
        normalize_question(question),
        schema_fingerprint,
        f"v{PLAN_CACHE_VERSION}:{policy_fingerprint}",
    )


@dataclass
class QueryPlanEntry:
    sql: str
    permitted_tables: tuple[str, ...]
    schema_fingerprint: str
    policy_fingerprint: str
    dialect: str
    created_at: float
    expires_at: float
    last_accessed: float
    hits: int = 0


class QueryPlanCache:
    """Thread-safe, bounded LRU/TTL cache storing validated SQL plans only."""

    def __init__(
        self,
        ttl_seconds: float | None = None,
        max_entries: int | None = None,
    ) -> None:
        self._lock = threading.Lock()
        self._ttl_override = ttl_seconds
        self._max_override = max_entries
        self._entries: dict[QueryPlanCacheKey, QueryPlanEntry] = {}
        self._hits = 0
        self._misses = 0
        self._evictions = 0

    @property
    def _ttl(self) -> float:
        return (
            self._ttl_override
            if self._ttl_override is not None
            else settings.query_plan_cache_ttl_seconds
        )

    @property
    def _max_entries(self) -> int:
        return (
            self._max_override
            if self._max_override is not None
            else settings.query_plan_cache_max_entries
        )

    def get(
        self, key: QueryPlanCacheKey, *, record_metric: bool = True
    ) -> QueryPlanEntry | None:
        now = time.monotonic()
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                if record_metric:
                    self._misses += 1
                    record_cache_event("query_plan", "miss")
                return None
            if now >= entry.expires_at:
                self._entries.pop(key, None)
                self._evictions += 1
                if record_metric:
                    self._misses += 1
                    record_cache_event("query_plan", "evict")
                    record_cache_event("query_plan", "miss")
                return None
            entry.last_accessed = now
            entry.hits += 1
            if record_metric:
                self._hits += 1
                record_cache_event("query_plan", "hit")
            return entry

    def set(
        self,
        key: QueryPlanCacheKey,
        *,
        sql: str,
        permitted_tables: tuple[str, ...],
        schema_fingerprint: str,
        policy_fingerprint: str,
        dialect: str,
    ) -> None:
        if not sql or not sql.strip():
            return
        now = time.monotonic()
        ttl = self._ttl
        max_entries = self._max_entries
        with self._lock:
            if key not in self._entries and len(self._entries) >= max_entries:
                expired = [k for k, v in self._entries.items() if now >= v.expires_at]
                for k in expired:
                    self._entries.pop(k, None)
                    self._evictions += 1
                    record_cache_event("query_plan", "evict")
                while len(self._entries) >= max_entries:
                    lru_key = min(
                        self._entries.items(), key=lambda item: item[1].last_accessed
                    )[0]
                    self._entries.pop(lru_key, None)
                    self._evictions += 1
                    record_cache_event("query_plan", "evict")
            self._entries[key] = QueryPlanEntry(
                sql=sql,
                permitted_tables=permitted_tables,
                schema_fingerprint=schema_fingerprint,
                policy_fingerprint=policy_fingerprint,
                dialect=dialect,
                created_at=now,
                expires_at=now + ttl,
                last_accessed=now,
                hits=0,
            )

    def evict_key(self, key: QueryPlanCacheKey, *, reason: str = "evict") -> bool:
        with self._lock:
            removed = self._entries.pop(key, None) is not None
            if removed:
                self._evictions += 1
        if removed:
            record_cache_event("query_plan", reason)
        return removed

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
            record_cache_event("query_plan", "invalidated")
        return removed

    def invalidate_owner(self, owner_id: UUID) -> int:
        owner_key = str(owner_id)
        removed = 0
        with self._lock:
            stale = [k for k in self._entries if k[0] == owner_key]
            for k in stale:
                self._entries.pop(k, None)
                removed += 1
        if removed:
            record_cache_event("query_plan", "invalidated")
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


class InFlightCoalescer:
    """Coordinate concurrent identical plan lookups so only one request calls LLMs.

    Waiters never share execution results or request IDs — once the leader releases
    the key, each waiter checks the query-plan cache and executes its own validated
    query freshly.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._events: dict[
            QueryPlanCacheKey, tuple[asyncio.Event, asyncio.AbstractEventLoop]
        ] = {}

    def begin_or_wait_event(
        self, key: QueryPlanCacheKey
    ) -> tuple[bool, asyncio.Event | None]:
        """Return (is_leader, event). Leader must always call release(key, event)."""
        loop = asyncio.get_running_loop()
        with self._lock:
            existing = self._events.get(key)
            if existing is not None:
                event, owner_loop = existing
                if owner_loop is loop and not owner_loop.is_closed():
                    return False, event
                # Different or closed event loop: never wait across loops.
                return True, None
            event = asyncio.Event()
            self._events[key] = (event, loop)
            return True, event

    def release(self, key: QueryPlanCacheKey, event: asyncio.Event | None) -> None:
        if event is None:
            return
        with self._lock:
            existing = self._events.get(key)
            if existing is not None and existing[0] is event:
                self._events.pop(key, None)
        event.set()

    def clear(self) -> None:
        with self._lock:
            pending = list(self._events.values())
            self._events.clear()
        for event, owner_loop in pending:
            if not owner_loop.is_closed():
                try:
                    owner_loop.call_soon_threadsafe(event.set)
                except RuntimeError:
                    pass


query_plan_cache = QueryPlanCache()
in_flight_coalescer = InFlightCoalescer()
