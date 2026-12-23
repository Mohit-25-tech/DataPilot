"""Apply versioned application migrations only when explicitly invoked."""

import argparse
from pathlib import Path

import psycopg
from sqlalchemy.engine import make_url

from app.core.config import settings

MIGRATIONS = Path(__file__).resolve().parents[1] / "migrations"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true", help="Apply pending migrations")
    args = parser.parse_args()
    if not args.apply:
        parser.error("Pass --apply after reviewing migrations and the target database")
    if not settings.app_database_url:
        parser.error("APP_DATABASE_URL is required")
    url = make_url(settings.app_database_url.get_secret_value())
    if url.get_backend_name() != "postgresql":
        parser.error("APP_DATABASE_URL must use PostgreSQL")
    conninfo = url.set(drivername="postgresql").render_as_string(hide_password=False)
    with psycopg.connect(
        conninfo, prepare_threshold=None, sslmode="require"
    ) as connection:
        with connection.transaction():
            connection.execute("""
                CREATE SCHEMA IF NOT EXISTS datapilot_private;
                CREATE TABLE IF NOT EXISTS datapilot_private.schema_migrations (
                    version text PRIMARY KEY,
                    applied_at timestamptz NOT NULL DEFAULT now()
                )
            """)
        for file in sorted(MIGRATIONS.glob("[0-9][0-9][0-9]_*.sql")):
            with connection.transaction():
                applied = connection.execute(
                    "SELECT 1 FROM datapilot_private.schema_migrations "
                    "WHERE version = %s",
                    (file.name,),
                ).fetchone()
                if applied:
                    print(f"Already applied: {file.name}")
                    continue
                connection.execute(file.read_text(encoding="utf-8"))
                connection.execute(
                    "INSERT INTO datapilot_private.schema_migrations "
                    "(version) VALUES (%s)",
                    (file.name,),
                )
                print(f"Applied: {file.name}")


if __name__ == "__main__":
    main()
