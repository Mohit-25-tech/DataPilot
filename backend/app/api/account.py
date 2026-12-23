"""Authenticated, owner-scoped application profile endpoints."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from app.app_database import (
    ApplicationDatabaseUnavailable,
    get_or_create_profile,
    set_theme,
)
from app.auth import AuthUser, require_user

router = APIRouter(prefix="/api/v1/account", tags=["account"])


class ThemeUpdate(BaseModel):
    theme: Literal["dark", "light"]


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
    request: ThemeUpdate, user: AuthUser = Depends(require_user)
) -> dict:
    try:
        get_or_create_profile(user.id, user.email)
        return set_theme(user.id, request.theme)
    except ApplicationDatabaseUnavailable as exc:
        raise HTTPException(
            status_code=503, detail="Application database unavailable"
        ) from exc
