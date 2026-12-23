"""Authenticated, owner-scoped application profile and preferences endpoints."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.app_database import (
    ApplicationDatabaseUnavailable,
    get_or_create_profile,
    set_theme,
    update_user_preferences,
)
from app.auth import AuthUser, require_user

router = APIRouter(prefix="/api/v1/account", tags=["account"])


class PreferencesUpdate(BaseModel):
    theme: Literal["dark", "light"] | None = None
    preferred_connection_id: str | None = Field(default=None, max_length=64)
    default_chart_type: (
        Literal["auto", "kpi", "bar", "line", "pie", "scatter", "table"] | None
    ) = None


@router.get("/me")
def account_me(user: AuthUser = Depends(require_user)) -> dict:
    try:
        return get_or_create_profile(user.id, user.email)
    except ApplicationDatabaseUnavailable as exc:
        raise HTTPException(
            status_code=503, detail="Application database unavailable"
        ) from exc


@router.patch("/preferences")
def update_preferences(
    request: PreferencesUpdate, user: AuthUser = Depends(require_user)
) -> dict:
    try:
        get_or_create_profile(user.id, user.email)
        if (
            request.preferred_connection_id is None
            and request.default_chart_type is None
            and request.theme is not None
        ):
            return set_theme(user.id, request.theme)
        return update_user_preferences(
            user.id,
            theme=request.theme,
            preferred_connection_id=request.preferred_connection_id,
            default_chart_type=request.default_chart_type,
        )
    except ApplicationDatabaseUnavailable as exc:
        raise HTTPException(
            status_code=503, detail="Application database unavailable"
        ) from exc
