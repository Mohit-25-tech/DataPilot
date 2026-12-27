"""Verify bearer tokens with Supabase Auth independently of the frontend."""

from dataclasses import dataclass
from uuid import UUID

import httpx
from fastapi import HTTPException, Request

from app.core.config import settings


@dataclass(frozen=True)
class AuthUser:
    id: UUID
    email: str


async def require_user(request: Request) -> AuthUser:
    authorization = request.headers.get("authorization", "")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token or len(token) > 8192:
        raise HTTPException(status_code=401, detail="Authentication required")
    if not settings.supabase_url or not settings.supabase_publishable_key:
        raise HTTPException(status_code=503, detail="Authentication unavailable")
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            response = await client.get(
                settings.supabase_url.rstrip("/") + "/auth/v1/user",
                headers={
                    "Authorization": "Bearer " + token,
                    "apikey": settings.supabase_publishable_key.get_secret_value(),
                },
            )
        if response.status_code in (401, 403):
            raise HTTPException(status_code=401, detail="Invalid or expired session")
        if response.status_code != 200:
            raise HTTPException(status_code=503, detail="Authentication unavailable")
        payload = response.json()
        if not isinstance(payload, dict):
            raise HTTPException(status_code=401, detail="Invalid or expired session")
        if payload.get("is_anonymous") or not payload.get("email"):
            raise HTTPException(status_code=401, detail="Invalid or expired session")
        if (
            "email_confirmed_at" in payload
            and payload.get("email_confirmed_at") is None
        ):
            raise HTTPException(status_code=401, detail="Email verification required")
        if "email_confirmed_at" in payload and payload.get("email_confirmed_at") is None:
            raise HTTPException(status_code=401, detail="Email verification required")
        return AuthUser(id=UUID(payload["id"]), email=payload.get("email") or "")
    except (httpx.TimeoutException, httpx.TransportError) as exc:
        raise HTTPException(
            status_code=503, detail="Authentication unavailable"
        ) from exc
    except (ValueError, KeyError, TypeError) as exc:
        raise HTTPException(
            status_code=401, detail="Invalid or expired session"
        ) from exc
