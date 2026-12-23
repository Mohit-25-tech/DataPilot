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
            return {
                "id": str(profile["user_id"]),
                "email": profile["email"],
                "display_name": profile["display_name"],
                "theme": preference["theme"],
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
