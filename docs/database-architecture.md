# Database architecture

## Why SQLite and Chinook

SQLite keeps Phase 1 local and reproducible without a database server. It is suitable for the small demonstration dataset and schema exploration; it is not a production concurrency or access-control decision. [Chinook](https://github.com/lerocha/chinook-database) represents a digital music store with customers, staff, sales, tracks, albums, artists, genres, media types, and playlists.

The setup script downloads the official `Chinook_Sqlite.sqlite` asset from [Chinook release v1.4.5](https://github.com/lerocha/chinook-database/releases/tag/v1.4.5). Its pinned SHA-256 is `bdf635be69850bd3be09c9a2dbeef7ddfb80036bd3ef3381383cd03b61e4a61a`. The upstream project is MIT licensed, copyright © 2008–2024 Luis Rocha; see the [upstream license](https://github.com/lerocha/chinook-database/blob/master/LICENSE.md). The database file is local and ignored by Git.

## Setup on Windows

From `backend` in PowerShell:

```powershell
.\.venv\Scripts\python.exe -m pip install -e '.[dev]'
.\.venv\Scripts\python.exe scripts/setup_database.py
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

The script verifies the SQLite header, pinned SHA-256, `PRAGMA integrity_check`, and all 11 expected tables. It rechecks an existing file instead of downloading again. A failed or corrupt download is not installed. If the official release is unreachable, retry later; the script does not fabricate a replacement dataset.

`DATABASE_URL` defaults to `sqlite:///./data/chinook.sqlite`. You may copy `backend/.env.example` to `backend/.env` and change it there. Relative SQLite paths resolve from the backend directory even when Uvicorn starts from another directory. A missing file produces an unavailable response; the app does not silently create an empty replacement.

## Connection and inspection

`app.database` creates a SQLAlchemy 2.x engine lazily, so importing or starting the app does not open a connection. The configured engine is reused, with pool pre-ping enabled. File-backed SQLite uses SQLAlchemy's standard pool and `check_same_thread=False`; an in-memory SQLite URL uses `StaticPool`. The `get_session` dependency creates a request-scoped SQLAlchemy `Session` and closes it after use. No global session exists.

`app.schema_service.SchemaService` uses SQLAlchemy inspection on the configured engine. It discovers table names, columns, primary keys, foreign keys, and structured relationships without a Chinook-specific schema definition. Only SQLite tables get exact `COUNT(*)` row counts. SQLite can optimize this for ordinary rowid tables, and Chinook is small; counts may still cost time on large or unusual SQLite tables. Other database types return `null` row counts until a suitable estimate strategy is added. No user-supplied SQL is accepted or executed by the API.

```mermaid
erDiagram
    Artist ||--o{ Album : has
    Album ||--o{ Track : has
    Genre ||--o{ Track : classifies
    MediaType ||--o{ Track : formats
    Employee ||--o{ Employee : reports_to
    Employee ||--o{ Customer : supports
    Customer ||--o{ Invoice : places
    Invoice ||--o{ InvoiceLine : contains
    Track ||--o{ InvoiceLine : sold_as
    Playlist ||--o{ PlaylistTrack : includes
    Track ||--o{ PlaylistTrack : appears_in
```

## Read-only API

| Endpoint | Response |
| --- | --- |
| `GET /health` | Existing application health check |
| `GET /api/v1/database/health` | Connection status, database type, availability |
| `GET /api/v1/database/schema` | Database metadata, full table and column details, relationships |
| `GET /api/v1/database/tables` | Table names, column counts, row counts |
| `GET /api/v1/database/tables/{table_name}` | One table's columns, keys, and row count |

Database connection failure returns HTTP 503 without credentials or file paths. A table name absent from the inspected database returns HTTP 404. The API has no SQL execution endpoint.

Example health response:

```json
{"status":"connected","database_type":"sqlite","available":true}
```

Example table detail excerpt for Chinook's `Artist` table:

```json
{
  "name": "Artist",
  "column_count": 2,
  "row_count": 275,
  "primary_key": ["ArtistId"],
  "foreign_keys": [],
  "columns": [
    {"name":"ArtistId","data_type":"INTEGER","nullable":false,"is_primary_key":true,"default":null,"foreign_key":null},
    {"name":"Name","data_type":"NVARCHAR(120)","nullable":true,"is_primary_key":false,"default":null,"foreign_key":null}
  ]
}
```

Column type strings come from the connected database dialect. Relationship objects contain `source_table`, `source_column`, `referenced_table`, and `referenced_column`.

## Tests and future database support

Run `python -m pytest` from `backend` after installing development dependencies. Most tests create isolated temporary SQLite files. The separate Chinook integration test runs when the official local database has been set up; otherwise it is skipped. Run `python -m ruff check .` and `python -m ruff format --check .` for lint and format checks.

To introduce PostgreSQL later, install a PostgreSQL SQLAlchemy driver and set `DATABASE_URL` to a PostgreSQL URL. The engine, session factory, and SQLAlchemy inspector are dialect aware; route and response contracts can stay the same. PostgreSQL-specific pooling, permissions, schema selection, and row-count estimates must be designed and tested in that milestone.
