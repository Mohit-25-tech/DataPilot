"""Legacy analytics contract tests run with an authenticated test principal."""

from uuid import UUID

import pytest

from app.auth import AuthUser, require_user
from app.core.config import settings
from app.main import app


@pytest.fixture(autouse=True)
def authenticated_legacy_routes(request, monkeypatch):
    # Local developer credentials must never cause regression tests to call paid APIs.
    for name in ("gemini_api_key", "openai_api_key", "groq_api_key"):
        monkeypatch.setattr(settings, name, None)
    if request.node.get_closest_marker("real_auth"):
        yield
        return
    app.dependency_overrides[require_user] = lambda: AuthUser(
        id=UUID("00000000-0000-0000-0000-000000000001"), email="test@example.invalid"
    )
    yield
    app.dependency_overrides.pop(require_user, None)
