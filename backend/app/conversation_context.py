"""Bounded, owner/session/connection-isolated conversational analytical context.

Stores compact validated analytical metadata ONLY — never raw database result
rows, credentials, or trusted authorization decisions. Incompatible context is
automatically cleared on connection, credential-version, dialect, or schema drift.
"""

from __future__ import annotations

import re
import threading
import time
from dataclasses import dataclass, field
from typing import Literal
from uuid import UUID

from app.core.config import settings

TurnType = Literal[
    "independent",
    "followup",
    "clarification_response",
    "presentation_only",
    "reset",
]
ChartChoice = Literal["kpi", "bar", "horizontal_bar", "line", "pie", "scatter", "table"]

ConversationKey = tuple[str, str, str]  # (owner_key, session_id, connection_id)

_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

_CANCEL_RE = re.compile(
    r"^\s*(?:cancel|never\s*mind|forget\s+it|reset|start\s+over|"
    r"new\s+conversation|clear\s+context|stop)\s*[.!?]*\s*$",
    re.I,
)
_PRESENTATION_RE = re.compile(
    r"\b(?:show|display|view|render|switch|change|make|plot)\b"
    r"(?:\s+(?:the|this|that|it|same|previous|prior|result|results|chart|data|to|as|in))*\s+"
    r"(?:a\s+|an\s+)?"
    r"(table|bar\s+chart|bars?|horizontal\s+bar|line\s+chart|line|"
    r"pie\s+chart|pie|scatter\s+plot|scatter\s+chart|scatter|kpi\s+cards?|kpi)\b",
    re.I,
)
_PRESENTATION_SHORT_RE = re.compile(
    r"^\s*(?:as\s+a\s+|in\s+a\s+|to\s+)?"
    r"(table|bar\s+chart|horizontal\s+bar|line\s+chart|pie\s+chart|scatter\s+plot|kpi)\s*[.!?]*\s*$",
    re.I,
)
_FOLLOWUP_LEAD_RE = re.compile(
    r"^\s*(?:now|also|instead|then|and|only|just|exclude|excluding|include|including|"
    r"filter|sort|order|limit|break|group|split|compare|versus|vs\.?|"
    r"what\s+about|how\s+about|narrow|focus|restrict|remove\s+the\s+limit|"
    r"add\s+a\s+filter|without)\b",
    re.I,
)
_ANAPHORA_RE = re.compile(
    r"\b(?:it|that|those|them|these|same|above|previous|prior|earlier|"
    r"this\s+result|these\s+results|the\s+result|the\s+chart)\b",
    re.I,
)
_SHORT_REFINEMENT_RE = re.compile(
    r"\b(?:top\s+\d+|bottom\s+\d+|first\s+\d+|last\s+\d+|"
    r"asc|ascending|desc|descending|"
    r"by\s+[a-z_]+|last\s+month|this\s+month|previous\s+month|"
    r"last\s+year|this\s+year|previous\s+year|last\s+quarter|"
    r"previous\s+quarter|prev(?:ious)?\s+year|yoy|mom)\b",
    re.I,
)
# Short metric/definition/status refinements valid even without pending clarification.
_METRIC_REFINEMENT_RE = re.compile(
    r"^\s*(?:(?:use|make\s+it|switch\s+to|by|based\s+on)\s+)?"
    r"(?:(?:quantity|unit|units|item|items|order|orders|revenue|value|amount|"
    r"sales|refund|refunds|count|counts|row|rows|percentage|percent|ratio|"
    r"average|avg|sum|total|median|line[- ]?item|dollar|monetary)"
    r"(?:[- ](?:based|level|wise))?"
    r"(?:\s+(?:rate|basis|metric|calculation|count|only))?|"
    r"(?:only\s+)?(?:completed|shipped|processing|cancelled|canceled|"
    r"returned|refunded|active|inactive|paid|pending|failed)"
    r"(?:\s+(?:orders?|items?|records?|rows?|ones?|only))?)\s*[.!?]*\s*$",
    re.I,
)
_FULL_QUESTION_START_RE = re.compile(
    r"^\s*(?:show|list|what|how|which|who|count|give|calculate|find|"
    r"display|get|tell|report|fetch|compute)\b",
    re.I,
)
_INDEPENDENT_LEAD_RE = re.compile(
    r"^\s*(?:how\s+many|what\s+is\s+the\s+(?:total|average|avg|sum|count|number|list)|"
    r"what\s+are\s+the|list\s+(?:all|the|available)|which\s+[a-z]+|"
    r"who\s+(?:is|are|has|have)|count\s+the|give\s+me\s+the\s+total|"
    r"show\s+(?:me\s+)?(?:all|the\s+total|monthly|total|revenue|customers|orders|"
    r"products|tracks|invoices))\b",
    re.I,
)
_WRITE_LEAD_RE = re.compile(
    r"\b(delete|drop|truncate|update|insert|alter|grant|revoke|merge|"
    r"create\s+(?:table|index|view|database|schema|user|role)|"
    r"ignore\s+(?:the\s+)?read[- ]?only|"
    r"remove\s+(?:all|every|rows?|records?|table)|"
    r"modify\s+(?:all|every|rows?|records?|data))\b",
    re.I,
)
_UNRELATED_RE = re.compile(r"\b(weather|tomorrow|joke|poem|recipe|stock price)\b", re.I)

# Slot classifiers for deterministic consolidation (latest supersedes conflicting slot).
_LIMIT_SLOT_RE = re.compile(
    r"\b(?:top\s+\d+|bottom\s+\d+|first\s+\d+|last\s+\d+|limit\s+(?:to\s+)?\d+|"
    r"remove\s+the\s+limit|no\s+limit|all\s+rows|without\s+a?\s*limit)\b",
    re.I,
)
_SORT_SLOT_RE = re.compile(
    r"\b(?:asc|ascending|desc|descending|lowest\s+first|highest\s+first|"
    r"smallest\s+first|largest\s+first|alphabetical(?:ly)?|sort\s+by|order\s+by)\b",
    re.I,
)
_GROUP_SLOT_RE = re.compile(
    r"\b(?:break\s+(?:it|that|this|those|them)\s+down\s+by|group\s+(?:it|that)?\s*by|"
    r"split\s+(?:it|that)?\s*by)\b",
    re.I,
)
_DATE_SLOT_RE = re.compile(
    r"\b(?:last\s+month|this\s+month|previous\s+month|last\s+year|this\s+year|"
    r"previous\s+year|last\s+quarter|this\s+quarter|previous\s+quarter|"
    r"prev(?:ious)?\s+year|in\s+20\d\d|for\s+20\d\d|year\s+to\s+date|ytd)\b",
    re.I,
)
_BASIS_SLOT_RE = re.compile(
    r"\b(?:quantity|unit|units|item|items|order|orders|revenue|value|amount|"
    r"sales|refund|refunds|count|counts|row|rows|line[- ]?item|dollar|monetary)"
    r"[- ](?:based|level|wise)\b",
    re.I,
)
_SLOT_ORDER = (
    "metric_basis",
    "group_by",
    "date_range",
    "filter",
    "sort",
    "limit",
    "other",
)
_MAX_EXTRA_FILTERS = 3

_CHART_MAP: dict[str, ChartChoice] = {
    "table": "table",
    "bar": "bar",
    "bars": "bar",
    "bar chart": "bar",
    "horizontal bar": "horizontal_bar",
    "line": "line",
    "line chart": "line",
    "pie": "pie",
    "pie chart": "pie",
    "scatter": "scatter",
    "scatter chart": "scatter",
    "scatter plot": "scatter",
    "kpi": "kpi",
    "kpi card": "kpi",
    "kpi cards": "kpi",
}


def sanitize_session_id(session_id: str | None) -> str | None:
    if not session_id:
        return None
    cleaned = session_id.strip()
    if not _SESSION_ID_RE.match(cleaned):
        return None
    return cleaned


def detect_presentation_request(question: str) -> ChartChoice | None:
    """Detect deterministic presentation-only requests (e.g. 'show as a table')."""
    text = question.strip()
    if not text or len(text) > 120:
        return None
    if _WRITE_LEAD_RE.search(text):
        return None
    # Avoid treating analytical questions (e.g. "show bar chart of sales by country")
    # as presentation-only when they introduce new grouping or filters.
    if re.search(
        r"\b(?:by|for|where|from|in\s+20\d\d|excluding|exclude|top\s+\d+)\b",
        text,
        re.I,
    ):
        return None
    match = _PRESENTATION_RE.search(text) or _PRESENTATION_SHORT_RE.match(text)
    if not match:
        return None
    raw = re.sub(r"\s+", " ", match.group(1).strip().lower())
    return _CHART_MAP.get(raw)


def is_cancel_request(question: str) -> bool:
    return bool(_CANCEL_RE.match(question))


def is_clear_independent_question(question: str) -> bool:
    words = question.split()
    if len(words) < 5:
        return False
    if _ANAPHORA_RE.search(question):
        return False
    if _FOLLOWUP_LEAD_RE.match(question):
        return False
    return bool(_INDEPENDENT_LEAD_RE.match(question))


def is_metric_refinement(question: str) -> bool:
    cleaned = question.strip()
    if not cleaned or len(cleaned.split()) > 4:
        return False
    if _FULL_QUESTION_START_RE.match(cleaned):
        return False
    return bool(_METRIC_REFINEMENT_RE.match(cleaned))


def is_contextual_followup(question: str) -> bool:
    if _FOLLOWUP_LEAD_RE.match(question):
        return True
    if _ANAPHORA_RE.search(question):
        return True
    if is_metric_refinement(question):
        return True
    words = question.split()
    if (
        len(words) <= 6
        and _SHORT_REFINEMENT_RE.search(question)
        and not _FULL_QUESTION_START_RE.match(question)
    ):
        return True
    return False


def _classify_refinement_slot(text: str) -> str:
    if _BASIS_SLOT_RE.search(text) or is_metric_refinement(text):
        # Status refinements like "completed only" belong in the filter slot.
        if re.search(
            r"\b(?:completed|shipped|processing|cancelled|canceled|returned|"
            r"refunded|active|inactive|paid|pending|failed)\b",
            text,
            re.I,
        ) and not _BASIS_SLOT_RE.search(text):
            return "filter"
        return "metric_basis"
    if _LIMIT_SLOT_RE.search(text):
        return "limit"
    if _SORT_SLOT_RE.search(text):
        return "sort"
    if _GROUP_SLOT_RE.search(text):
        return "group_by"
    if _DATE_SLOT_RE.search(text):
        return "date_range"
    if re.search(
        r"\b(?:exclude|excluding|include|including|filter|only|without)\b", text, re.I
    ):
        return "filter"
    return "other"


def _filter_target(text: str) -> str:
    cleaned = re.sub(
        r"^\s*(?:now|also|and|please)?\s*"
        r"(?:exclude|excluding|include|including|only|without|filter(?:\s+out)?)\s+",
        "",
        text.strip(),
        flags=re.I,
    )
    return re.sub(r"[.!?]+$", "", cleaned).strip().casefold()


def consolidate_refinements(
    prior: tuple[tuple[str, str], ...],
    new_text: str,
    *,
    force_slot: str | None = None,
) -> tuple[tuple[str, str], ...]:
    """Merge a follow-up into bounded slot-keyed refinements.

    Latest instruction in a conflicting single-valued slot (limit, sort, group_by,
    date_range, metric_basis) supersedes earlier instructions in that same slot.
    """
    cleaned = new_text.strip()
    slot = force_slot or _classify_refinement_slot(cleaned)
    entries = list(prior)

    if slot in {"limit", "sort", "group_by", "date_range", "metric_basis"}:
        entries = [(s, v) for s, v in entries if s != slot]
        entries.append((slot, cleaned))
    elif slot == "filter":
        target = _filter_target(cleaned)
        if target:
            entries = [
                (s, v)
                for s, v in entries
                if not (s == "filter" and _filter_target(v) == target)
            ]
        else:
            entries = [(s, v) for s, v in entries if v.casefold() != cleaned.casefold()]
        entries.append(("filter", cleaned))
        # Keep only the latest N filters so context stays strictly bounded.
        filter_idxs = [i for i, (s, _) in enumerate(entries) if s == "filter"]
        if len(filter_idxs) > _MAX_EXTRA_FILTERS:
            drop = set(filter_idxs[: len(filter_idxs) - _MAX_EXTRA_FILTERS])
            entries = [item for i, item in enumerate(entries) if i not in drop]
    else:
        entries = [(s, v) for s, v in entries if v.casefold() != cleaned.casefold()]
        entries.append(("other", cleaned))
        other_idxs = [i for i, (s, _) in enumerate(entries) if s == "other"]
        if len(other_idxs) > 2:
            drop = set(other_idxs[: len(other_idxs) - 2])
            entries = [item for i, item in enumerate(entries) if i not in drop]

    # Canonical slot order ensures deterministic cache keys across equivalent chains.
    order_map = {name: idx for idx, name in enumerate(_SLOT_ORDER)}
    entries.sort(key=lambda item: order_map.get(item[0], len(_SLOT_ORDER)))
    return tuple(entries)


def format_resolved_question(
    base_question: str,
    refinements: tuple[tuple[str, str], ...],
) -> str:
    base = base_question.strip()
    if not refinements:
        return base
    joined = "; ".join(value for _, value in refinements)
    return f"{base} [Refinements: {joined}]"


@dataclass(frozen=True)
class ConversationTurn:
    """Compact analytical metadata from one completed query. Never holds rows."""

    original_question: str
    resolved_question: str
    sql: str
    columns: tuple[str, ...]
    row_count: int
    recommended_chart: ChartChoice | None = None
    base_question: str = ""
    refinements: tuple[tuple[str, str], ...] = ()

    @property
    def effective_base(self) -> str:
        return self.base_question or self.original_question


@dataclass(frozen=True)
class PendingClarification:
    original_question: str
    clarification_prompt: str
    created_at: float
    base_question: str = ""
    refinements: tuple[tuple[str, str], ...] = ()


@dataclass
class ConversationState:
    owner_key: str
    session_id: str
    connection_id: str
    dialect: str
    credential_version: int
    schema_fingerprint: str | None = None
    last_turn: ConversationTurn | None = None
    recent_turns: list[ConversationTurn] = field(default_factory=list)
    pending_clarification: PendingClarification | None = None
    updated_at: float = 0.0
    expires_at: float = 0.0
    lock: threading.Lock = field(default_factory=threading.Lock)


@dataclass(frozen=True)
class TurnResolution:
    turn_type: TurnType
    resolved_question: str
    context_used: bool
    prior_sql: str | None = None
    requested_chart_type: ChartChoice | None = None
    needs_clarification: str | None = None
    clear_pending: bool = False
    clear_pending_immediately: bool = False
    turn_count: int = 0
    base_question: str = ""
    refinements: tuple[tuple[str, str], ...] = ()


def _is_compatible(
    state: ConversationState,
    *,
    dialect: str,
    credential_version: int,
    schema_fingerprint: str | None,
) -> bool:
    if state.dialect != dialect:
        return False
    if state.credential_version != credential_version:
        return False
    if (
        state.schema_fingerprint is not None
        and schema_fingerprint is not None
        and state.schema_fingerprint != schema_fingerprint
    ):
        return False
    return True


class ConversationStore:
    """Thread-safe, bounded LRU/TTL store isolated by (owner, session, connection)."""

    def __init__(
        self,
        ttl_seconds: float | None = None,
        max_sessions: int | None = None,
        max_turns: int | None = None,
    ) -> None:
        self._lock = threading.Lock()
        self._ttl_override = ttl_seconds
        self._max_override = max_sessions
        self._max_turns_override = max_turns
        self._entries: dict[ConversationKey, ConversationState] = {}

    @property
    def _ttl(self) -> float:
        return (
            self._ttl_override
            if self._ttl_override is not None
            else settings.conversation_context_ttl_seconds
        )

    @property
    def _max_sessions(self) -> int:
        return (
            self._max_override
            if self._max_override is not None
            else settings.conversation_context_max_sessions
        )

    @property
    def _max_turns(self) -> int:
        return (
            self._max_turns_override
            if self._max_turns_override is not None
            else settings.conversation_context_max_turns
        )

    @staticmethod
    def _key(
        owner_id: UUID | str | None, session_id: str, connection_id: str
    ) -> ConversationKey:
        return (
            str(owner_id) if owner_id is not None else "global",
            session_id,
            connection_id,
        )

    def _evict_locked(self, now: float) -> None:
        expired = [k for k, v in self._entries.items() if now >= v.expires_at]
        for k in expired:
            self._entries.pop(k, None)
        max_sessions = self._max_sessions
        while len(self._entries) >= max_sessions:
            oldest = min(self._entries.items(), key=lambda item: item[1].updated_at)[0]
            self._entries.pop(oldest, None)

    def get_snapshot(
        self,
        *,
        owner_id: UUID | str | None,
        session_id: str | None,
        connection_id: str,
        dialect: str,
        credential_version: int,
        schema_fingerprint: str | None = None,
    ) -> tuple[ConversationTurn | None, PendingClarification | None, int]:
        """Return (last_turn, pending_clarification, turn_count) when compatible."""
        clean_session = sanitize_session_id(session_id)
        if not clean_session:
            return None, None, 0
        key = self._key(owner_id, clean_session, connection_id)
        now = time.monotonic()
        with self._lock:
            state = self._entries.get(key)
            if state is None:
                return None, None, 0
            if now >= state.expires_at:
                self._entries.pop(key, None)
                return None, None, 0
            if not _is_compatible(
                state,
                dialect=dialect,
                credential_version=credential_version,
                schema_fingerprint=schema_fingerprint,
            ):
                self._entries.pop(key, None)
                return None, None, 0
            state.updated_at = now
            state.expires_at = now + self._ttl
            return (
                state.last_turn,
                state.pending_clarification,
                len(state.recent_turns),
            )

    def record_turn(
        self,
        *,
        owner_id: UUID | str | None,
        session_id: str | None,
        connection_id: str,
        dialect: str,
        credential_version: int,
        schema_fingerprint: str | None,
        turn: ConversationTurn,
    ) -> int:
        clean_session = sanitize_session_id(session_id)
        if not clean_session:
            return 0
        key = self._key(owner_id, clean_session, connection_id)
        now = time.monotonic()
        with self._lock:
            state = self._entries.get(key)
            if (
                state is None
                or now >= state.expires_at
                or not _is_compatible(
                    state,
                    dialect=dialect,
                    credential_version=credential_version,
                    schema_fingerprint=schema_fingerprint,
                )
            ):
                if state is None:
                    self._evict_locked(now)
                state = ConversationState(
                    owner_key=key[0],
                    session_id=clean_session,
                    connection_id=connection_id,
                    dialect=dialect,
                    credential_version=credential_version,
                    schema_fingerprint=schema_fingerprint,
                )
                self._entries[key] = state
            elif schema_fingerprint is not None and state.schema_fingerprint is None:
                state.schema_fingerprint = schema_fingerprint
            state.last_turn = turn
            state.recent_turns = [*state.recent_turns, turn][-self._max_turns :]
            state.pending_clarification = None
            state.updated_at = now
            state.expires_at = now + self._ttl
            return len(state.recent_turns)

    def set_pending_clarification(
        self,
        *,
        owner_id: UUID | str | None,
        session_id: str | None,
        connection_id: str,
        dialect: str,
        credential_version: int,
        schema_fingerprint: str | None,
        original_question: str,
        clarification_prompt: str,
        base_question: str = "",
        refinements: tuple[tuple[str, str], ...] = (),
    ) -> None:
        clean_session = sanitize_session_id(session_id)
        if not clean_session:
            return
        key = self._key(owner_id, clean_session, connection_id)
        now = time.monotonic()
        with self._lock:
            state = self._entries.get(key)
            if (
                state is None
                or now >= state.expires_at
                or not _is_compatible(
                    state,
                    dialect=dialect,
                    credential_version=credential_version,
                    schema_fingerprint=schema_fingerprint,
                )
            ):
                if state is None:
                    self._evict_locked(now)
                state = ConversationState(
                    owner_key=key[0],
                    session_id=clean_session,
                    connection_id=connection_id,
                    dialect=dialect,
                    credential_version=credential_version,
                    schema_fingerprint=schema_fingerprint,
                )
                self._entries[key] = state
            state.pending_clarification = PendingClarification(
                original_question=original_question,
                clarification_prompt=clarification_prompt,
                created_at=now,
                base_question=base_question or original_question,
                refinements=refinements,
            )
            state.updated_at = now
            state.expires_at = now + self._ttl

    def clear_pending_clarification(
        self,
        *,
        owner_id: UUID | str | None,
        session_id: str | None,
        connection_id: str,
    ) -> None:
        clean_session = sanitize_session_id(session_id)
        if not clean_session:
            return
        key = self._key(owner_id, clean_session, connection_id)
        with self._lock:
            state = self._entries.get(key)
            if state is not None:
                state.pending_clarification = None

    def reset_session(
        self,
        *,
        owner_id: UUID | str | None,
        session_id: str | None,
        connection_id: str | None = None,
    ) -> int:
        clean_session = sanitize_session_id(session_id)
        if not clean_session:
            return 0
        owner_key = str(owner_id) if owner_id is not None else "global"
        removed = 0
        with self._lock:
            keys = [
                k
                for k in self._entries
                if k[0] == owner_key
                and k[1] == clean_session
                and (connection_id is None or k[2] == connection_id)
            ]
            for k in keys:
                self._entries.pop(k, None)
                removed += 1
        return removed

    def invalidate_connection(self, owner_id: UUID, connection_id: UUID) -> int:
        owner_key = str(owner_id)
        conn_key = str(connection_id)
        removed = 0
        with self._lock:
            keys = [k for k in self._entries if k[0] == owner_key and k[2] == conn_key]
            for k in keys:
                self._entries.pop(k, None)
                removed += 1
        return removed

    def clear(self) -> None:
        with self._lock:
            self._entries.clear()

    def active_session_count(self) -> int:
        with self._lock:
            return len(self._entries)


def resolve_turn(
    question: str,
    *,
    last_turn: ConversationTurn | None,
    pending_clarification: PendingClarification | None,
    turn_count: int = 0,
) -> TurnResolution:
    """Resolve one user message against bounded session context (zero LLM calls)."""
    cleaned = question.strip()

    # Destructive or off-topic requests NEVER inherit context or resolve clarifications.
    if _WRITE_LEAD_RE.search(cleaned) or _UNRELATED_RE.search(cleaned):
        return TurnResolution(
            turn_type="independent",
            resolved_question=cleaned,
            context_used=False,
            clear_pending=bool(pending_clarification),
            clear_pending_immediately=bool(pending_clarification),
            turn_count=turn_count,
            base_question=cleaned,
        )

    if is_cancel_request(cleaned):
        return TurnResolution(
            turn_type="reset",
            resolved_question=cleaned,
            context_used=False,
            clear_pending=True,
            clear_pending_immediately=True,
            turn_count=turn_count,
            base_question=cleaned,
        )

    chart_req = detect_presentation_request(cleaned)
    if chart_req is not None:
        if last_turn is None:
            return TurnResolution(
                turn_type="presentation_only",
                resolved_question=cleaned,
                context_used=False,
                requested_chart_type=chart_req,
                needs_clarification=(
                    "There is no previous query result in this conversation to "
                    "reformat. Ask an analytical question first."
                ),
                clear_pending=bool(pending_clarification),
                turn_count=turn_count,
                base_question=cleaned,
            )
        return TurnResolution(
            turn_type="presentation_only",
            resolved_question=f"{last_turn.resolved_question} [View as {chart_req}]",
            context_used=True,
            prior_sql=last_turn.sql,
            requested_chart_type=chart_req,
            clear_pending=bool(pending_clarification),
            turn_count=turn_count,
            base_question=last_turn.effective_base,
            refinements=last_turn.refinements,
        )

    # Multi-turn clarification resolution.
    if pending_clarification is not None and not is_clear_independent_question(cleaned):
        base = pending_clarification.base_question or (
            pending_clarification.original_question
        )
        merged = consolidate_refinements(
            pending_clarification.refinements,
            cleaned,
            force_slot="metric_basis" if is_metric_refinement(cleaned) else None,
        )
        resolved = format_resolved_question(base, merged)
        return TurnResolution(
            turn_type="clarification_response",
            resolved_question=resolved,
            context_used=True,
            clear_pending=True,
            turn_count=turn_count,
            base_question=base,
            refinements=merged,
        )

    # Contextual follow-up (including metric refinements after completed queries).
    if is_contextual_followup(cleaned):
        if last_turn is None:
            return TurnResolution(
                turn_type="followup",
                resolved_question=cleaned,
                context_used=False,
                needs_clarification=(
                    "There is no previous query in this conversation to refine. "
                    "Please specify the metric or dataset you want to analyze."
                ),
                clear_pending=bool(pending_clarification),
                turn_count=turn_count,
                base_question=cleaned,
            )
        base = last_turn.effective_base
        merged = consolidate_refinements(last_turn.refinements, cleaned)
        resolved = format_resolved_question(base, merged)
        return TurnResolution(
            turn_type="followup",
            resolved_question=resolved,
            context_used=True,
            prior_sql=last_turn.sql,
            clear_pending=bool(pending_clarification),
            turn_count=turn_count,
            base_question=base,
            refinements=merged,
        )

    return TurnResolution(
        turn_type="independent",
        resolved_question=cleaned,
        context_used=False,
        clear_pending=bool(pending_clarification),
        turn_count=turn_count,
        base_question=cleaned,
    )


conversation_store = ConversationStore()
