"""Lazy SQLAlchemy engine and request-scoped session management."""

from collections.abc import Iterator
from functools import lru_cache
from pathlib import Path
from typing import Annotated

from fastapi import Depends
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError, SQLAlchemyError
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.core.config import BACKEND_DIR, settings


class DatabaseConfigurationError(ValueError):
    """The configured database URL is invalid or its SQLite file is missing."""


def resolve_database_url(database_url: str) -> URL:
    """Resolve relative SQLite files from the backend directory, not the CWD."""
    try:
        url = make_url(database_url)
    except ArgumentError as exc:
        raise DatabaseConfigurationError("Invalid database URL") from exc

    if url.get_backend_name() != "sqlite" or url.database in (None, ":memory:"):
        return url

    path = Path(url.database)
    if not path.is_absolute():
        path = BACKEND_DIR / path
    path = path.resolve()
    if not path.is_file():
        raise DatabaseConfigurationError("SQLite database file is unavailable")
    return url.set(database=str(path))


def create_database_engine(database_url: str) -> Engine:
    """Create an engine without opening a connection."""
    url = resolve_database_url(database_url)
    options: dict[str, object] = {"pool_pre_ping": True}
    if url.get_backend_name() == "sqlite":
        options["connect_args"] = {"check_same_thread": False}
        if url.database in (None, ":memory:"):
            options["poolclass"] = StaticPool
    return create_engine(url, **options)


@lru_cache(maxsize=1)
def get_engine() -> Engine:
    """Reuse the configured engine across requests, creating it on first use."""
    return create_database_engine(settings.database_url)


def create_session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


def get_session(engine: Annotated[Engine, Depends(get_engine)]) -> Iterator[Session]:
    """Yield one session and always release its connection at request end."""
    with create_session_factory(engine)() as session:
        yield session


def database_is_available(engine: Engine) -> bool:
    try:
        with engine.connect() as connection:
            statement = (
                text("SELECT name FROM sqlite_master LIMIT 1")
                if engine.dialect.name == "sqlite"
                else text("SELECT 1")
            )
            connection.execute(statement)
        return True
    except (SQLAlchemyError, OSError):
        return False
