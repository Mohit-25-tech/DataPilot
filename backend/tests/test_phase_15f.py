"""Regression tests for Phase 15F backend email-confirmation enforcement."""

from __future__ import annotations

import asyncio
from uuid import uuid4

import httpx
import pytest
from fastapi import HTTPException
from pydantic import SecretStr
from starlette.requests import Request

from app.auth import require_user
from app.core.config import settings


def _request(token: str = "valid-token") -> Request:
    scope = {
        "type": "http",
        "method": "GET",
        "path": "/api/v1/account/me",
        "headers": [(b"authorization", f"Bearer {token}".encode())],
    }
    return Request(scope)


def test_require_user_rejects_explicitly_unconfirmed_email(monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", "https://example.supabase.co")
    monkeypatch.setattr(settings, "supabase_publishable_key", SecretStr("pk-test"))
    user_id = str(uuid4())

    def _fake_client(*_args, **_kwargs):
        class _Client:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *_):
                return None

            async def get(self, *_a, **_kw):
                return httpx.Response(
                    200,
                    json={
                        "id": user_id,
                        "email": "pending@example.com",
                        "is_anonymous": False,
                        "email_confirmed_at": None,
                    },
                )

        return _Client()

    monkeypatch.setattr(httpx, "AsyncClient", _fake_client)
    with pytest.raises(HTTPException) as exc_info:
        asyncio.run(require_user(_request()))
    assert exc_info.value.status_code == 401
    assert "verification" in str(exc_info.value.detail).lower()


def test_require_user_accepts_confirmed_email(monkeypatch):
    monkeypatch.setattr(settings, "supabase_url", "https://example.supabase.co")
    monkeypatch.setattr(settings, "supabase_publishable_key", SecretStr("pk-test"))
    user_id = str(uuid4())

    def _fake_client(*_args, **_kwargs):
        class _Client:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *_):
                return None

            async def get(self, *_a, **_kw):
                return httpx.Response(
                    200,
                    json={
                        "id": user_id,
                        "email": "verified@example.com",
                        "is_anonymous": False,
                        "email_confirmed_at": "2026-12-27T10:00:00Z",
                    },
                )

        return _Client()

    monkeypatch.setattr(httpx, "AsyncClient", _fake_client)
    user = asyncio.run(require_user(_request()))
    assert str(user.id) == user_id
    assert user.email == "verified@example.com"
