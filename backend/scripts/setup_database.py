"""Download and verify the official Chinook SQLite release asset."""

import hashlib
import sqlite3
import sys
import tempfile
from contextlib import closing
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

BACKEND_DIR = Path(__file__).resolve().parents[1]
DATABASE_PATH = BACKEND_DIR / "data" / "chinook.sqlite"
SOURCE_URL = (
    "https://github.com/lerocha/chinook-database/releases/download/"
    "v1.4.5/Chinook_Sqlite.sqlite"
)
EXPECTED_SHA256 = "bdf635be69850bd3be09c9a2dbeef7ddfb80036bd3ef3381383cd03b61e4a61a"
EXPECTED_TABLES = {
    "Album",
    "Artist",
    "Customer",
    "Employee",
    "Genre",
    "Invoice",
    "InvoiceLine",
    "MediaType",
    "Playlist",
    "PlaylistTrack",
    "Track",
}
MAX_BYTES = 20 * 1024 * 1024


def verify_database(path: Path) -> list[str]:
    if path.read_bytes()[:16] != b"SQLite format 3\x00":
        raise ValueError("Downloaded file is not a SQLite database")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != EXPECTED_SHA256:
        raise ValueError("Chinook checksum does not match the pinned v1.4.5 asset")

    with closing(sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)) as db:
        if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise ValueError("Chinook SQLite integrity check failed")
        tables = {
            row[1]
            for row in db.execute("PRAGMA table_list")
            if row[2] == "table" and not row[1].startswith("sqlite_")
        }
    missing = EXPECTED_TABLES - tables
    if missing:
        raise ValueError(
            f"Chinook is missing expected tables: {', '.join(sorted(missing))}"
        )
    return sorted(tables)


def download_database() -> list[str]:
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    if DATABASE_PATH.exists():
        return verify_database(DATABASE_PATH)

    request = Request(SOURCE_URL, headers={"User-Agent": "DataPilot-setup/1.0"})
    with tempfile.TemporaryDirectory(dir=DATABASE_PATH.parent) as temporary_dir:
        temporary_path = Path(temporary_dir) / "chinook.sqlite"
        with (
            urlopen(request, timeout=30) as response,
            temporary_path.open("wb") as file,
        ):
            total = 0
            while chunk := response.read(64 * 1024):
                total += len(chunk)
                if total > MAX_BYTES:
                    raise ValueError("Chinook download exceeded the expected size")
                file.write(chunk)
        tables = verify_database(temporary_path)
        temporary_path.replace(DATABASE_PATH)
    return tables


def main() -> int:
    try:
        tables = download_database()
    except (HTTPError, URLError, TimeoutError) as exc:
        print(
            f"Could not download Chinook from the official release: {exc}",
            file=sys.stderr,
        )
        return 1
    except (OSError, sqlite3.DatabaseError, ValueError) as exc:
        print(f"Could not set up Chinook: {exc}", file=sys.stderr)
        return 1

    print(f"Chinook verified at {DATABASE_PATH} ({len(tables)} tables).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
