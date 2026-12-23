"""Application database queries always bind the verified owner UUID."""

from contextlib import contextmanager
from uuid import UUID

from app import app_database


class Result:
    def __init__(self, value):
        self.value = value

    def mappings(self):
        return self

    def one(self):
        return self.value

    def first(self):
        return self.value


class Connection:
    def __init__(self):
        self.statements = []

    def execute(self, statement, params):
        self.statements.append((str(statement), params))
        if "RETURNING user_id" in str(statement):
            return Result(
                {
                    "user_id": params["user_id"],
                    "email": params["email"],
                    "display_name": None,
                }
            )
        return Result({"theme": params.get("theme", "dark")})


class Engine:
    def __init__(self):
        self.connection = Connection()

    @contextmanager
    def begin(self):
        yield self.connection


def test_profile_and_preference_queries_bind_owner(monkeypatch):
    engine = Engine()
    monkeypatch.setattr(app_database, "get_app_engine", lambda: engine)
    user_id = UUID("00000000-0000-0000-0000-000000000001")
    profile = app_database.get_or_create_profile(user_id, "alice@example.invalid")
    preference = app_database.set_theme(user_id, "light")
    assert profile["id"] == str(user_id)
    assert preference["theme"] == "light"
    assert all(
        params["user_id"] == user_id for _, params in engine.connection.statements
    )
    assert "WHERE user_id = :user_id" in engine.connection.statements[-1][0]
