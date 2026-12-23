"""Authentication and app-data ownership boundaries without remote services."""

from uuid import UUID

import httpx
import pytest
from fastapi.testclient import TestClient

from app.app_database import ApplicationDatabaseUnavailable
from app.core.config import settings
from app.main import app

pytestmark = pytest.mark.real_auth


class FakeAuthClient:
    def __init__(self, *args, **kwargs):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return None

    async def get(self, url, headers):
        token = headers["Authorization"].removeprefix("Bearer ")
        if token in {"invalid", "expired"}:
            return httpx.Response(401, json={"message": "private detail"})
        if token == "outage":
            return httpx.Response(503, json={"message": "private detail"})
        if token == "anonymous":
            return httpx.Response(
                200,
                json={
                    "id": "00000000-0000-0000-0000-000000000003",
                    "is_anonymous": True,
                    "email": "anon@example.invalid",
                },
            )
        user_id = (
            "00000000-0000-0000-0000-000000000001"
            if token == "alice"
            else "00000000-0000-0000-0000-000000000002"
        )
        return httpx.Response(
            200, json={"id": user_id, "email": f"{token}@example.invalid"}
        )


def test_protected_routes_require_a_valid_token(monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", "https://example.supabase.co")
    from pydantic import SecretStr

    monkeypatch.setattr(
        settings, "supabase_publishable_key", SecretStr("test-publishable")
    )
    monkeypatch.setattr("app.auth.httpx.AsyncClient", FakeAuthClient)
    client = TestClient(app)
    for path in (
        "/api/v1/database/schema",
        "/api/v1/database/tables",
        "/api/v1/query/validate",
        "/api/v1/agent/ask",
        "/api/v1/account/me",
        "/api/v1/account/preferences",
    ):
        response = (
            client.post(path, json={"question": "test"})
            if path.endswith("ask")
            else (
                client.post(path, json={"sql": "SELECT 1"})
                if path.endswith("validate")
                else (
                    client.patch(path, json={"theme": "light"})
                    if path.endswith("preferences")
                    else client.get(path)
                )
            )
        )
        assert response.status_code == 401
    assert (
        client.get(
            "/api/v1/database/schema", headers={"Authorization": "Bearer expired"}
        ).status_code
        == 401
    )
    assert (
        client.get(
            "/api/v1/database/schema", headers={"Authorization": "Bearer invalid"}
        ).status_code
        == 401
    )
    assert (
        client.get(
            "/api/v1/database/schema", headers={"Authorization": "Bearer anonymous"}
        ).status_code
        == 401
    )
    assert (
        client.get(
            "/api/v1/database/schema", headers={"Authorization": "Bearer outage"}
        ).status_code
        == 503
    )
    assert client.get("/health").status_code == 200


def test_account_ownership_uses_verified_user_not_client_input(monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", "https://example.supabase.co")
    from pydantic import SecretStr

    monkeypatch.setattr(
        settings, "supabase_publishable_key", SecretStr("test-publishable")
    )
    monkeypatch.setattr("app.auth.httpx.AsyncClient", FakeAuthClient)
    seen = []

    def profile(user_id: UUID, email: str):
        seen.append(user_id)
        return {
            "id": str(user_id),
            "email": email,
            "display_name": None,
            "theme": "dark",
        }

    monkeypatch.setattr("app.api.account.get_or_create_profile", profile)
    client = TestClient(app)
    alice = client.get("/api/v1/account/me", headers={"Authorization": "Bearer alice"})
    bob = client.get("/api/v1/account/me", headers={"Authorization": "Bearer bob"})
    assert alice.status_code == bob.status_code == 200
    assert alice.json()["id"] != bob.json()["id"]
    assert seen == [UUID(alice.json()["id"]), UUID(bob.json()["id"])]
    assert (
        client.patch(
            "/api/v1/account/preferences",
            json={"theme": "unknown"},
            headers={"Authorization": "Bearer alice"},
        ).status_code
        == 422
    )


def test_app_database_failure_does_not_expose_connection_details(monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", "https://example.supabase.co")
    from pydantic import SecretStr

    monkeypatch.setattr(
        settings, "supabase_publishable_key", SecretStr("test-publishable")
    )
    monkeypatch.setattr("app.auth.httpx.AsyncClient", FakeAuthClient)

    def unavailable(*args):
        raise ApplicationDatabaseUnavailable

    monkeypatch.setattr("app.api.account.get_or_create_profile", unavailable)
    response = TestClient(app).get(
        "/api/v1/account/me", headers={"Authorization": "Bearer alice"}
    )
    assert response.status_code == 503
    assert response.json()["detail"] == "Application database unavailable"
