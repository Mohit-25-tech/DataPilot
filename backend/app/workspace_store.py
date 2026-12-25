"""Owner-scoped storage for history, saved queries, charts, and dashboards."""

from __future__ import annotations

import json
from datetime import datetime
from typing import Literal
from uuid import UUID, uuid4

from pydantic import BaseModel, Field, field_validator
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.app_database import ApplicationDatabaseUnavailable, get_app_engine
from app.connection_security import redact_secrets

ChartType = Literal["kpi", "bar", "line", "pie", "scatter", "table"]
DefaultChartPref = Literal["auto", "kpi", "bar", "line", "pie", "scatter", "table"]
DashboardWidth = Literal["half", "full"]
HistoryStatus = Literal[
    "completed",
    "clarification_required",
    "unsupported",
    "cannot_answer",
    "rejected",
    "failed",
    "timeout",
    "budget_exceeded",
]


def _safe_text(value: str | None, max_len: int) -> str | None:
    if value is None:
        return None
    cleaned = redact_secrets(value)[:max_len]
    return cleaned


def _strip_required(value: str) -> str:
    stripped = value.strip()
    if not stripped:
        raise ValueError("Field must not be blank")
    return stripped


class ChartConfig(BaseModel):
    """Strictly allowlisted chart display options; no HTML, JS, or raw datasets."""

    model_config = {"extra": "forbid"}

    x_key: str | None = Field(default=None, max_length=128)
    y_key: str | None = Field(default=None, max_length=128)
    x_label: str | None = Field(default=None, max_length=64)
    y_label: str | None = Field(default=None, max_length=64)
    show_legend: bool = True
    show_grid: bool = True


# --- History ---


class QueryHistoryItem(BaseModel):
    id: str
    question: str
    sql_text: str | None
    connection_id: str
    connection_name: str | None
    status: HistoryStatus
    duration_ms: float
    row_count: int | None
    error_category: str | None
    created_at: datetime


class QueryHistoryPage(BaseModel):
    items: list[QueryHistoryItem]
    total: int
    limit: int
    offset: int


# --- Saved Queries ---


class SavedQueryCreate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    question: str = Field(min_length=1, max_length=2000)
    sql_text: str | None = Field(default=None, max_length=10000)
    connection_id: str = Field(default="demo", min_length=1, max_length=64)

    _check_title = field_validator("title")(_strip_required)
    _check_question = field_validator("question")(_strip_required)


class SavedQueryUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    question: str | None = Field(default=None, min_length=1, max_length=2000)
    sql_text: str | None = Field(default=None, max_length=10000)
    connection_id: str | None = Field(default=None, min_length=1, max_length=64)

    @field_validator("title", "question")
    @classmethod
    def check_opt(cls, value: str | None) -> str | None:
        return None if value is None else _strip_required(value)


class SavedQueryRecord(BaseModel):
    id: str
    title: str
    description: str | None
    question: str
    sql_text: str | None
    connection_id: str
    created_at: datetime
    updated_at: datetime


# --- Visualizations ---


class VisualizationCreate(BaseModel):
    saved_query_id: str = Field(min_length=1, max_length=64)
    title: str = Field(min_length=1, max_length=120)
    chart_type: ChartType
    config: ChartConfig = Field(default_factory=ChartConfig)

    _check_title = field_validator("title")(_strip_required)


class VisualizationUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    chart_type: ChartType | None = None
    config: ChartConfig | None = None

    @field_validator("title")
    @classmethod
    def check_opt(cls, value: str | None) -> str | None:
        return None if value is None else _strip_required(value)


class VisualizationRecord(BaseModel):
    id: str
    saved_query_id: str
    title: str
    chart_type: ChartType
    config: ChartConfig
    question: str | None = None
    connection_id: str | None = None
    created_at: datetime
    updated_at: datetime


# --- Dashboards ---


class DashboardCreate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)

    _check_title = field_validator("title")(_strip_required)


class DashboardUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)

    @field_validator("title")
    @classmethod
    def check_opt(cls, value: str | None) -> str | None:
        return None if value is None else _strip_required(value)


class DashboardItemAdd(BaseModel):
    visualization_id: str = Field(min_length=1, max_length=64)
    width: DashboardWidth = "half"


class DashboardItemReorder(BaseModel):
    item_ids: list[str] = Field(min_length=1, max_length=50)


class DashboardItemRecord(BaseModel):
    id: str
    dashboard_id: str
    visualization_id: str
    position: int
    width: DashboardWidth
    visualization_title: str
    chart_type: ChartType
    config: ChartConfig
    saved_query_id: str
    question: str
    sql_text: str | None
    connection_id: str


class DashboardRecord(BaseModel):
    id: str
    title: str
    description: str | None
    item_count: int = 0
    created_at: datetime
    updated_at: datetime


class DashboardDetail(DashboardRecord):
    items: list[DashboardItemRecord]


# --- Helpers ---


def _owned_connection_exists(connection, owner_id: UUID, connection_id: str) -> bool:
    if connection_id == "demo":
        return True
    try:
        conn_uuid = UUID(connection_id)
    except ValueError:
        return False
    row = connection.execute(
        text(
            "SELECT 1 FROM public.datapilot_connections "
            "WHERE owner_id = :owner_id AND id = :id"
        ),
        {"owner_id": owner_id, "id": conn_uuid},
    ).first()
    return row is not None


def _row_history(row) -> QueryHistoryItem:
    return QueryHistoryItem(
        id=str(row["id"]),
        question=row["question"],
        sql_text=row["sql_text"],
        connection_id=row["connection_id"],
        connection_name=row["connection_name"],
        status=row["status"],
        duration_ms=float(row["duration_ms"]),
        row_count=row["row_count"],
        error_category=row["error_category"],
        created_at=row["created_at"],
    )


def _row_saved(row) -> SavedQueryRecord:
    return SavedQueryRecord(
        id=str(row["id"]),
        title=row["title"],
        description=row["description"],
        question=row["question"],
        sql_text=row["sql_text"],
        connection_id=row["connection_id"],
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


def _parse_config(raw: object) -> ChartConfig:
    if isinstance(raw, dict):
        return ChartConfig.model_validate(
            {k: v for k, v in raw.items() if k in ChartConfig.model_fields}
        )
    if isinstance(raw, str):
        try:
            loaded = json.loads(raw)
            if isinstance(loaded, dict):
                return ChartConfig.model_validate(
                    {k: v for k, v in loaded.items() if k in ChartConfig.model_fields}
                )
        except ValueError:
            pass
    return ChartConfig()


def _row_viz(row) -> VisualizationRecord:
    return VisualizationRecord(
        id=str(row["id"]),
        saved_query_id=str(row["saved_query_id"]),
        title=row["title"],
        chart_type=row["chart_type"],
        config=_parse_config(row["config"]),
        question=row.get("question"),
        connection_id=row.get("connection_id"),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


# --- Query History CRUD ---


def record_query_history(
    *,
    owner_id: UUID,
    question: str,
    sql_text: str | None,
    connection_id: str,
    connection_name: str | None,
    status: HistoryStatus,
    duration_ms: float,
    row_count: int | None,
    error_category: str | None,
) -> QueryHistoryItem:
    try:
        with get_app_engine().begin() as connection:
            row = (
                connection.execute(
                    text("""
                        INSERT INTO public.datapilot_query_history (
                            id, owner_id, question, sql_text, connection_id,
                            connection_name, status, duration_ms, row_count,
                            error_category
                        )
                        VALUES (
                            :id, :owner_id, :question, :sql_text, :connection_id,
                            :connection_name, :status, :duration_ms, :row_count,
                            :error_category
                        )
                        RETURNING id, question, sql_text, connection_id,
                                  connection_name, status, duration_ms, row_count,
                                  error_category, created_at
                    """),
                    {
                        "id": uuid4(),
                        "owner_id": owner_id,
                        "question": _safe_text(question, 2000) or "",
                        "sql_text": _safe_text(sql_text, 10000),
                        "connection_id": (connection_id or "demo")[:64],
                        "connection_name": _safe_text(connection_name, 80),
                        "status": status,
                        "duration_ms": max(0.0, float(duration_ms)),
                        "row_count": row_count,
                        "error_category": _safe_text(error_category, 64),
                    },
                )
                .mappings()
                .one()
            )
            return _row_history(row)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def list_query_history(
    owner_id: UUID,
    *,
    limit: int = 20,
    offset: int = 0,
    q: str | None = None,
    connection_id: str | None = None,
    status: str | None = None,
    date_from: datetime | None = None,
    date_to: datetime | None = None,
) -> QueryHistoryPage:
    clauses = ["owner_id = :owner_id"]
    params: dict[str, object] = {
        "owner_id": owner_id,
        "limit": max(1, min(100, limit)),
        "offset": max(0, offset),
    }
    if q and q.strip():
        escaped = (
            q.strip()[:120]
            .replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_")
        )
        clauses.append(
            "(question ILIKE :q ESCAPE '\\' "
            "OR COALESCE(sql_text, '') ILIKE :q ESCAPE '\\')"
        )
        params["q"] = f"%{escaped}%"
    if connection_id and connection_id.strip():
        clauses.append("connection_id = :connection_id")
        params["connection_id"] = connection_id.strip()[:64]
    if status and status.strip():
        clauses.append("status = :status")
        params["status"] = status.strip()[:32]
    if date_from is not None:
        clauses.append("created_at >= :date_from")
        params["date_from"] = date_from
    if date_to is not None:
        clauses.append("created_at <= :date_to")
        params["date_to"] = date_to
    where = " AND ".join(clauses)
    try:
        with get_app_engine().begin() as connection:
            total = int(
                connection.execute(
                    text(
                        f"SELECT count(*) FROM public.datapilot_query_history "
                        f"WHERE {where}"
                    ),
                    params,
                ).scalar_one()
            )
            rows = (
                connection.execute(
                    text(f"""
                        SELECT id, question, sql_text, connection_id, connection_name,
                               status, duration_ms, row_count, error_category,
                               created_at
                        FROM public.datapilot_query_history
                        WHERE {where}
                        ORDER BY created_at DESC
                        LIMIT :limit OFFSET :offset
                    """),
                    params,
                )
                .mappings()
                .all()
            )
            return QueryHistoryPage(
                items=[_row_history(r) for r in rows],
                total=total,
                limit=int(params["limit"]),
                offset=int(params["offset"]),
            )
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def delete_query_history_item(owner_id: UUID, item_id: UUID) -> bool:
    try:
        with get_app_engine().begin() as connection:
            res = connection.execute(
                text(
                    "DELETE FROM public.datapilot_query_history "
                    "WHERE owner_id = :owner_id AND id = :id"
                ),
                {"owner_id": owner_id, "id": item_id},
            )
            return bool(res.rowcount)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def clear_query_history(owner_id: UUID) -> int:
    try:
        with get_app_engine().begin() as connection:
            res = connection.execute(
                text(
                    "DELETE FROM public.datapilot_query_history "
                    "WHERE owner_id = :owner_id"
                ),
                {"owner_id": owner_id},
            )
            return int(res.rowcount or 0)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


# --- Saved Queries CRUD ---


def list_saved_queries(owner_id: UUID) -> list[SavedQueryRecord]:
    try:
        with get_app_engine().begin() as connection:
            rows = (
                connection.execute(
                    text("""
                        SELECT id, title, description, question, sql_text,
                               connection_id, created_at, updated_at
                        FROM public.datapilot_saved_queries
                        WHERE owner_id = :owner_id
                        ORDER BY updated_at DESC
                    """),
                    {"owner_id": owner_id},
                )
                .mappings()
                .all()
            )
            return [_row_saved(r) for r in rows]
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def get_saved_query(owner_id: UUID, query_id: UUID) -> SavedQueryRecord | None:
    try:
        with get_app_engine().begin() as connection:
            row = (
                connection.execute(
                    text("""
                        SELECT id, title, description, question, sql_text,
                               connection_id, created_at, updated_at
                        FROM public.datapilot_saved_queries
                        WHERE owner_id = :owner_id AND id = :id
                    """),
                    {"owner_id": owner_id, "id": query_id},
                )
                .mappings()
                .first()
            )
            return _row_saved(row) if row else None
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def create_saved_query(owner_id: UUID, data: SavedQueryCreate) -> SavedQueryRecord:
    try:
        with get_app_engine().begin() as connection:
            if not _owned_connection_exists(connection, owner_id, data.connection_id):
                raise LookupError("Referenced connection not found")
            row = (
                connection.execute(
                    text("""
                        INSERT INTO public.datapilot_saved_queries (
                            id, owner_id, title, description, question,
                            sql_text, connection_id
                        )
                        VALUES (
                            :id, :owner_id, :title, :description, :question,
                            :sql_text, :connection_id
                        )
                        RETURNING id, title, description, question, sql_text,
                                  connection_id, created_at, updated_at
                    """),
                    {
                        "id": uuid4(),
                        "owner_id": owner_id,
                        "title": data.title,
                        "description": _safe_text(data.description, 1000),
                        "question": _safe_text(data.question, 2000) or "",
                        "sql_text": _safe_text(data.sql_text, 10000),
                        "connection_id": data.connection_id,
                    },
                )
                .mappings()
                .one()
            )
            return _row_saved(row)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def update_saved_query(
    owner_id: UUID, query_id: UUID, data: SavedQueryUpdate
) -> SavedQueryRecord | None:
    try:
        with get_app_engine().begin() as connection:
            existing = (
                connection.execute(
                    text("""
                        SELECT id, title, description, question, sql_text,
                               connection_id
                        FROM public.datapilot_saved_queries
                        WHERE owner_id = :owner_id AND id = :id
                    """),
                    {"owner_id": owner_id, "id": query_id},
                )
                .mappings()
                .first()
            )
            if existing is None:
                return None
            new_conn = (
                data.connection_id
                if data.connection_id is not None
                else existing["connection_id"]
            )
            if data.connection_id is not None and not _owned_connection_exists(
                connection, owner_id, new_conn
            ):
                raise LookupError("Referenced connection not found")
            row = (
                connection.execute(
                    text("""
                        UPDATE public.datapilot_saved_queries
                        SET title = :title,
                            description = :description,
                            question = :question,
                            sql_text = :sql_text,
                            connection_id = :connection_id,
                            updated_at = now()
                        WHERE owner_id = :owner_id AND id = :id
                        RETURNING id, title, description, question, sql_text,
                                  connection_id, created_at, updated_at
                    """),
                    {
                        "owner_id": owner_id,
                        "id": query_id,
                        "title": data.title
                        if data.title is not None
                        else existing["title"],
                        "description": (
                            _safe_text(data.description, 1000)
                            if "description" in data.model_fields_set
                            else existing["description"]
                        ),
                        "question": (
                            _safe_text(data.question, 2000) or ""
                            if data.question is not None
                            else existing["question"]
                        ),
                        "sql_text": (
                            _safe_text(data.sql_text, 10000)
                            if "sql_text" in data.model_fields_set
                            else existing["sql_text"]
                        ),
                        "connection_id": new_conn,
                    },
                )
                .mappings()
                .one()
            )
            return _row_saved(row)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def delete_saved_query(owner_id: UUID, query_id: UUID) -> bool:
    try:
        with get_app_engine().begin() as connection:
            res = connection.execute(
                text(
                    "DELETE FROM public.datapilot_saved_queries "
                    "WHERE owner_id = :owner_id AND id = :id"
                ),
                {"owner_id": owner_id, "id": query_id},
            )
            return bool(res.rowcount)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


# --- Visualizations CRUD ---


def list_visualizations(owner_id: UUID) -> list[VisualizationRecord]:
    try:
        with get_app_engine().begin() as connection:
            rows = (
                connection.execute(
                    text("""
                        SELECT v.id, v.saved_query_id, v.title, v.chart_type, v.config,
                               v.created_at, v.updated_at,
                               q.question, q.connection_id
                        FROM public.datapilot_visualizations v
                        JOIN public.datapilot_saved_queries q
                          ON q.id = v.saved_query_id AND q.owner_id = :owner_id
                        WHERE v.owner_id = :owner_id
                        ORDER BY v.updated_at DESC
                    """),
                    {"owner_id": owner_id},
                )
                .mappings()
                .all()
            )
            return [_row_viz(r) for r in rows]
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def create_visualization(
    owner_id: UUID, data: VisualizationCreate
) -> VisualizationRecord:
    try:
        saved_uuid = UUID(data.saved_query_id)
    except ValueError as exc:
        raise LookupError("Referenced saved query not found") from exc
    try:
        with get_app_engine().begin() as connection:
            parent = (
                connection.execute(
                    text(
                        "SELECT id, question, connection_id "
                        "FROM public.datapilot_saved_queries "
                        "WHERE owner_id = :owner_id AND id = :id"
                    ),
                    {"owner_id": owner_id, "id": saved_uuid},
                )
                .mappings()
                .first()
            )
            if parent is None:
                raise LookupError("Referenced saved query not found")
            row = (
                connection.execute(
                    text("""
                        INSERT INTO public.datapilot_visualizations (
                            id, owner_id, saved_query_id, title, chart_type, config
                        )
                        VALUES (
                            :id, :owner_id, :saved_query_id, :title,
                            :chart_type, CAST(:config AS jsonb)
                        )
                        RETURNING id, saved_query_id, title, chart_type, config,
                                  created_at, updated_at
                    """),
                    {
                        "id": uuid4(),
                        "owner_id": owner_id,
                        "saved_query_id": saved_uuid,
                        "title": data.title,
                        "chart_type": data.chart_type,
                        "config": data.config.model_dump_json(),
                    },
                )
                .mappings()
                .one()
            )
            merged = dict(row)
            merged["question"] = parent["question"]
            merged["connection_id"] = parent["connection_id"]
            return _row_viz(merged)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def update_visualization(
    owner_id: UUID, viz_id: UUID, data: VisualizationUpdate
) -> VisualizationRecord | None:
    try:
        with get_app_engine().begin() as connection:
            existing = (
                connection.execute(
                    text("""
                        SELECT v.id, v.saved_query_id, v.title, v.chart_type, v.config,
                               q.question, q.connection_id
                        FROM public.datapilot_visualizations v
                        JOIN public.datapilot_saved_queries q
                          ON q.id = v.saved_query_id AND q.owner_id = :owner_id
                        WHERE v.owner_id = :owner_id AND v.id = :id
                    """),
                    {"owner_id": owner_id, "id": viz_id},
                )
                .mappings()
                .first()
            )
            if existing is None:
                return None
            new_cfg = (
                data.config.model_dump_json()
                if data.config is not None
                else _parse_config(existing["config"]).model_dump_json()
            )
            row = (
                connection.execute(
                    text("""
                        UPDATE public.datapilot_visualizations
                        SET title = :title,
                            chart_type = :chart_type,
                            config = CAST(:config AS jsonb),
                            updated_at = now()
                        WHERE owner_id = :owner_id AND id = :id
                        RETURNING id, saved_query_id, title, chart_type, config,
                                  created_at, updated_at
                    """),
                    {
                        "owner_id": owner_id,
                        "id": viz_id,
                        "title": (
                            data.title if data.title is not None else existing["title"]
                        ),
                        "chart_type": (
                            data.chart_type
                            if data.chart_type is not None
                            else existing["chart_type"]
                        ),
                        "config": new_cfg,
                    },
                )
                .mappings()
                .one()
            )
            merged = dict(row)
            merged["question"] = existing["question"]
            merged["connection_id"] = existing["connection_id"]
            return _row_viz(merged)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def delete_visualization(owner_id: UUID, viz_id: UUID) -> bool:
    try:
        with get_app_engine().begin() as connection:
            res = connection.execute(
                text(
                    "DELETE FROM public.datapilot_visualizations "
                    "WHERE owner_id = :owner_id AND id = :id"
                ),
                {"owner_id": owner_id, "id": viz_id},
            )
            return bool(res.rowcount)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


# --- Dashboards & Items CRUD ---


def list_dashboards(owner_id: UUID) -> list[DashboardRecord]:
    try:
        with get_app_engine().begin() as connection:
            rows = (
                connection.execute(
                    text("""
                        SELECT d.id, d.title, d.description, d.created_at, d.updated_at,
                               (SELECT count(*) FROM public.datapilot_dashboard_items i
                                WHERE i.dashboard_id = d.id AND i.owner_id = :owner_id)
                                AS item_count
                        FROM public.datapilot_dashboards d
                        WHERE d.owner_id = :owner_id
                        ORDER BY d.updated_at DESC
                    """),
                    {"owner_id": owner_id},
                )
                .mappings()
                .all()
            )
            return [
                DashboardRecord(
                    id=str(r["id"]),
                    title=r["title"],
                    description=r["description"],
                    item_count=int(r["item_count"]),
                    created_at=r["created_at"],
                    updated_at=r["updated_at"],
                )
                for r in rows
            ]
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def get_dashboard_detail(owner_id: UUID, dashboard_id: UUID) -> DashboardDetail | None:
    try:
        with get_app_engine().begin() as connection:
            dash = (
                connection.execute(
                    text("""
                        SELECT id, title, description, created_at, updated_at
                        FROM public.datapilot_dashboards
                        WHERE owner_id = :owner_id AND id = :id
                    """),
                    {"owner_id": owner_id, "id": dashboard_id},
                )
                .mappings()
                .first()
            )
            if dash is None:
                return None
            rows = (
                connection.execute(
                    text("""
                        SELECT i.id, i.dashboard_id, i.visualization_id, i.position,
                               i.width, v.title AS visualization_title, v.chart_type,
                               v.config, v.saved_query_id, q.question, q.sql_text,
                               q.connection_id
                        FROM public.datapilot_dashboard_items i
                        JOIN public.datapilot_visualizations v
                          ON v.id = i.visualization_id AND v.owner_id = :owner_id
                        JOIN public.datapilot_saved_queries q
                          ON q.id = v.saved_query_id AND q.owner_id = :owner_id
                        WHERE i.owner_id = :owner_id AND i.dashboard_id = :dashboard_id
                        ORDER BY i.position ASC, i.created_at ASC
                    """),
                    {"owner_id": owner_id, "dashboard_id": dashboard_id},
                )
                .mappings()
                .all()
            )
            items = [
                DashboardItemRecord(
                    id=str(r["id"]),
                    dashboard_id=str(r["dashboard_id"]),
                    visualization_id=str(r["visualization_id"]),
                    position=int(r["position"]),
                    width=r["width"],
                    visualization_title=r["visualization_title"],
                    chart_type=r["chart_type"],
                    config=_parse_config(r["config"]),
                    saved_query_id=str(r["saved_query_id"]),
                    question=r["question"],
                    sql_text=r["sql_text"],
                    connection_id=r["connection_id"],
                )
                for r in rows
            ]
            return DashboardDetail(
                id=str(dash["id"]),
                title=dash["title"],
                description=dash["description"],
                item_count=len(items),
                created_at=dash["created_at"],
                updated_at=dash["updated_at"],
                items=items,
            )
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def create_dashboard(owner_id: UUID, data: DashboardCreate) -> DashboardRecord:
    try:
        with get_app_engine().begin() as connection:
            row = (
                connection.execute(
                    text("""
                        INSERT INTO public.datapilot_dashboards (
                            id, owner_id, title, description
                        )
                        VALUES (:id, :owner_id, :title, :description)
                        RETURNING id, title, description, created_at, updated_at
                    """),
                    {
                        "id": uuid4(),
                        "owner_id": owner_id,
                        "title": data.title,
                        "description": _safe_text(data.description, 1000),
                    },
                )
                .mappings()
                .one()
            )
            return DashboardRecord(
                id=str(row["id"]),
                title=row["title"],
                description=row["description"],
                item_count=0,
                created_at=row["created_at"],
                updated_at=row["updated_at"],
            )
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def update_dashboard(
    owner_id: UUID, dashboard_id: UUID, data: DashboardUpdate
) -> DashboardRecord | None:
    try:
        with get_app_engine().begin() as connection:
            existing = (
                connection.execute(
                    text(
                        "SELECT id, title, description "
                        "FROM public.datapilot_dashboards "
                        "WHERE owner_id = :owner_id AND id = :id"
                    ),
                    {"owner_id": owner_id, "id": dashboard_id},
                )
                .mappings()
                .first()
            )
            if existing is None:
                return None
            row = (
                connection.execute(
                    text("""
                        UPDATE public.datapilot_dashboards
                        SET title = :title,
                            description = :description,
                            updated_at = now()
                        WHERE owner_id = :owner_id AND id = :id
                        RETURNING id, title, description, created_at, updated_at
                    """),
                    {
                        "owner_id": owner_id,
                        "id": dashboard_id,
                        "title": (
                            data.title if data.title is not None else existing["title"]
                        ),
                        "description": (
                            _safe_text(data.description, 1000)
                            if "description" in data.model_fields_set
                            else existing["description"]
                        ),
                    },
                )
                .mappings()
                .one()
            )
            count = int(
                connection.execute(
                    text(
                        "SELECT count(*) FROM public.datapilot_dashboard_items "
                        "WHERE owner_id = :owner_id AND dashboard_id = :id"
                    ),
                    {"owner_id": owner_id, "id": dashboard_id},
                ).scalar_one()
            )
            return DashboardRecord(
                id=str(row["id"]),
                title=row["title"],
                description=row["description"],
                item_count=count,
                created_at=row["created_at"],
                updated_at=row["updated_at"],
            )
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def delete_dashboard(owner_id: UUID, dashboard_id: UUID) -> bool:
    try:
        with get_app_engine().begin() as connection:
            res = connection.execute(
                text(
                    "DELETE FROM public.datapilot_dashboards "
                    "WHERE owner_id = :owner_id AND id = :id"
                ),
                {"owner_id": owner_id, "id": dashboard_id},
            )
            return bool(res.rowcount)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def add_dashboard_item(
    owner_id: UUID, dashboard_id: UUID, data: DashboardItemAdd
) -> DashboardDetail:
    try:
        viz_uuid = UUID(data.visualization_id)
    except ValueError as exc:
        raise LookupError("Referenced visualization not found") from exc
    try:
        with get_app_engine().begin() as connection:
            dash = connection.execute(
                text(
                    "SELECT 1 FROM public.datapilot_dashboards "
                    "WHERE owner_id = :owner_id AND id = :id"
                ),
                {"owner_id": owner_id, "id": dashboard_id},
            ).first()
            if dash is None:
                raise LookupError("Dashboard not found")
            viz = connection.execute(
                text(
                    "SELECT 1 FROM public.datapilot_visualizations "
                    "WHERE owner_id = :owner_id AND id = :id"
                ),
                {"owner_id": owner_id, "id": viz_uuid},
            ).first()
            if viz is None:
                raise LookupError("Referenced visualization not found")
            next_pos = int(
                connection.execute(
                    text(
                        "SELECT COALESCE(MAX(position) + 1, 0) "
                        "FROM public.datapilot_dashboard_items "
                        "WHERE owner_id = :owner_id AND dashboard_id = :dashboard_id"
                    ),
                    {"owner_id": owner_id, "dashboard_id": dashboard_id},
                ).scalar_one()
            )
            connection.execute(
                text("""
                    INSERT INTO public.datapilot_dashboard_items (
                        id, owner_id, dashboard_id, visualization_id, position, width
                    )
                    VALUES (
                        :id, :owner_id, :dashboard_id, :viz_id, :position, :width
                    )
                    ON CONFLICT (dashboard_id, visualization_id) DO NOTHING
                """),
                {
                    "id": uuid4(),
                    "owner_id": owner_id,
                    "dashboard_id": dashboard_id,
                    "viz_id": viz_uuid,
                    "position": next_pos,
                    "width": data.width,
                },
            )
            connection.execute(
                text(
                    "UPDATE public.datapilot_dashboards SET updated_at = now() "
                    "WHERE owner_id = :owner_id AND id = :id"
                ),
                {"owner_id": owner_id, "id": dashboard_id},
            )
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc
    detail = get_dashboard_detail(owner_id, dashboard_id)
    assert detail is not None
    return detail


def reorder_dashboard_items(
    owner_id: UUID, dashboard_id: UUID, item_ids: list[str]
) -> DashboardDetail | None:
    try:
        ordered_uuids = [UUID(i) for i in item_ids]
    except ValueError as exc:
        raise LookupError("Invalid item identifier") from exc
    try:
        with get_app_engine().begin() as connection:
            dash = connection.execute(
                text(
                    "SELECT 1 FROM public.datapilot_dashboards "
                    "WHERE owner_id = :owner_id AND id = :id"
                ),
                {"owner_id": owner_id, "id": dashboard_id},
            ).first()
            if dash is None:
                return None
            owned_rows = connection.execute(
                text(
                    "SELECT id FROM public.datapilot_dashboard_items "
                    "WHERE owner_id = :owner_id AND dashboard_id = :dashboard_id"
                ),
                {"owner_id": owner_id, "dashboard_id": dashboard_id},
            ).fetchall()
            owned_ids = {r[0] for r in owned_rows}
            if any(uid not in owned_ids for uid in ordered_uuids):
                raise LookupError("Dashboard item not found")
            for position, uid in enumerate(ordered_uuids):
                connection.execute(
                    text(
                        "UPDATE public.datapilot_dashboard_items "
                        "SET position = :position "
                        "WHERE owner_id = :owner_id AND dashboard_id = :dashboard_id "
                        "AND id = :id"
                    ),
                    {
                        "position": position,
                        "owner_id": owner_id,
                        "dashboard_id": dashboard_id,
                        "id": uid,
                    },
                )
            connection.execute(
                text(
                    "UPDATE public.datapilot_dashboards SET updated_at = now() "
                    "WHERE owner_id = :owner_id AND id = :id"
                ),
                {"owner_id": owner_id, "id": dashboard_id},
            )
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc
    return get_dashboard_detail(owner_id, dashboard_id)


def remove_dashboard_item(owner_id: UUID, dashboard_id: UUID, item_id: UUID) -> bool:
    try:
        with get_app_engine().begin() as connection:
            res = connection.execute(
                text(
                    "DELETE FROM public.datapilot_dashboard_items "
                    "WHERE owner_id = :owner_id AND dashboard_id = :dashboard_id "
                    "AND id = :id"
                ),
                {"owner_id": owner_id, "dashboard_id": dashboard_id, "id": item_id},
            )
            return bool(res.rowcount)
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc
