"""Application metadata storage, separate from read-only analytics databases."""

from functools import lru_cache
from uuid import UUID

from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError, SQLAlchemyError

from app.core.config import settings


class ApplicationDatabaseUnavailable(Exception):
    pass


@lru_cache(maxsize=1)
def get_app_engine() -> Engine:
    configured = settings.app_database_url
    if not configured:
        raise ApplicationDatabaseUnavailable
    try:
        url = make_url(configured.get_secret_value())
        if url.get_backend_name() != "postgresql":
            raise ApplicationDatabaseUnavailable
        return create_engine(
            url.set(drivername="postgresql+psycopg"),
            pool_pre_ping=True,
            pool_size=5,
            max_overflow=0,
            connect_args={"prepare_threshold": None, "sslmode": "require"},
        )
    except (ArgumentError, ImportError) as exc:
        raise ApplicationDatabaseUnavailable from exc


def _valid_preferred_connection(connection, user_id: UUID, conn_id: str | None) -> str:
    if not conn_id or conn_id == "demo":
        return "demo"
    try:
        conn_uuid = UUID(conn_id)
    except ValueError:
        return "demo"
    exists = connection.execute(
        text(
            "SELECT 1 FROM public.datapilot_connections "
            "WHERE owner_id = :owner_id AND id = :id"
        ),
        {"owner_id": user_id, "id": conn_uuid},
    ).first()
    return str(conn_uuid) if exists else "demo"


def get_or_create_profile(user_id: UUID, email: str) -> dict:
    try:
        with get_app_engine().begin() as connection:
            profile = (
                connection.execute(
                    text("""
                    INSERT INTO public.datapilot_profiles (user_id, email)
                    VALUES (:user_id, :email)
                    ON CONFLICT (user_id) DO UPDATE
                    SET email = EXCLUDED.email, updated_at = now()
                    RETURNING user_id, email, display_name
                """),
                    {"user_id": user_id, "email": email},
                )
                .mappings()
                .one()
            )
            preference = (
                connection.execute(
                    text("""
                    INSERT INTO public.datapilot_preferences (user_id)
                    VALUES (:user_id)
                    ON CONFLICT (user_id) DO NOTHING
                    RETURNING theme
                """),
                    {"user_id": user_id},
                )
                .mappings()
                .first()
            )
            if preference is None:
                preference = (
                    connection.execute(
                        text(
                            "SELECT theme FROM public.datapilot_preferences "
                            "WHERE user_id = :user_id"
                        ),
                        {"user_id": user_id},
                    )
                    .mappings()
                    .one()
                )
            preferred_connection_id = "demo"
            default_chart_type = "auto"
            # Support databases where 003_personal_workspaces.sql is not yet applied.
            if hasattr(connection, "begin_nested"):
                try:
                    with connection.begin_nested():
                        extended = (
                            connection.execute(
                                text(
                                    "SELECT preferred_connection_id, "
                                    "default_chart_type "
                                    "FROM public.datapilot_preferences "
                                    "WHERE user_id = :user_id"
                                ),
                                {"user_id": user_id},
                            )
                            .mappings()
                            .first()
                        )
                    if extended is not None:
                        raw_pref = extended["preferred_connection_id"]
                        preferred_connection_id = _valid_preferred_connection(
                            connection, user_id, raw_pref
                        )
                        if preferred_connection_id != raw_pref:
                            connection.execute(
                                text(
                                    "UPDATE public.datapilot_preferences "
                                    "SET preferred_connection_id = 'demo', "
                                    "updated_at = now() "
                                    "WHERE user_id = :user_id"
                                ),
                                {"user_id": user_id},
                            )
                        default_chart_type = extended["default_chart_type"] or "auto"
                except SQLAlchemyError:
                    preferred_connection_id = "demo"
                    default_chart_type = "auto"
            return {
                "id": str(profile["user_id"]),
                "email": profile["email"],
                "display_name": profile["display_name"],
                "theme": preference["theme"],
                "preferred_connection_id": preferred_connection_id,
                "default_chart_type": default_chart_type,
            }
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def set_theme(user_id: UUID, theme: str) -> dict:
    try:
        with get_app_engine().begin() as connection:
            row = (
                connection.execute(
                    text("""
                    UPDATE public.datapilot_preferences
                    SET theme = :theme, updated_at = now()
                    WHERE user_id = :user_id RETURNING theme
                """),
                    {"user_id": user_id, "theme": theme},
                )
                .mappings()
                .first()
            )
            if row is None:
                raise ApplicationDatabaseUnavailable
            return {"theme": row["theme"]}
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc


def update_user_preferences(
    user_id: UUID,
    *,
    theme: str | None = None,
    preferred_connection_id: str | None = None,
    default_chart_type: str | None = None,
) -> dict:
    """Update validated preferences; resets unauthorized/deleted connection to demo."""
    try:
        with get_app_engine().begin() as connection:
            updates: list[str] = ["updated_at = now()"]
            params: dict[str, object] = {"user_id": user_id}
            if theme is not None:
                updates.append("theme = :theme")
                params["theme"] = theme
            if preferred_connection_id is not None:
                resolved = _valid_preferred_connection(
                    connection, user_id, preferred_connection_id
                )
                updates.append("preferred_connection_id = :preferred_connection_id")
                params["preferred_connection_id"] = resolved
            if default_chart_type is not None:
                updates.append("default_chart_type = :default_chart_type")
                params["default_chart_type"] = default_chart_type
            row = (
                connection.execute(
                    text(
                        f"UPDATE public.datapilot_preferences "
                        f"SET {', '.join(updates)} "
                        f"WHERE user_id = :user_id "
                        f"RETURNING theme, preferred_connection_id, default_chart_type"
                    ),
                    params,
                )
                .mappings()
                .first()
            )
            if row is None:
                raise ApplicationDatabaseUnavailable
            return {
                "theme": row["theme"],
                "preferred_connection_id": row["preferred_connection_id"],
                "default_chart_type": row["default_chart_type"],
            }
    except SQLAlchemyError as exc:
        raise ApplicationDatabaseUnavailable from exc
