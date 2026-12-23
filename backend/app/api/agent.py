"""Versioned endpoint for the bounded LangGraph analytics agent."""

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse

from app.agent_schemas import AgentAskRequest, AgentResponse
from app.agent_service import AgentService
from app.analytics_context import ConnectionNotFoundError, resolve_analytics_context
from app.app_database import ApplicationDatabaseUnavailable
from app.auth import AuthUser, require_user
from app.connection_crypto import DecryptionError, EncryptionConfigurationError
from app.connection_security import ConnectionSecurityError
from app.database import DatabaseConfigurationError

router = APIRouter(prefix="/api/v1/agent", tags=["agent"])


def get_agent_service() -> AgentService:
    return AgentService()


@router.post("/ask", response_model=AgentResponse)
async def ask_agent(
    request: AgentAskRequest, user: AuthUser = Depends(require_user)
) -> AgentResponse | JSONResponse:
    service = get_agent_service()
    if request.connection_id and request.connection_id != "demo":
        try:
            context = resolve_analytics_context(user.id, request.connection_id)
        except ConnectionNotFoundError as exc:
            raise HTTPException(status_code=404, detail="Connection not found") from exc
        except ConnectionSecurityError as exc:
            raise HTTPException(
                status_code=400, detail={"code": exc.code, "message": str(exc)}
            ) from exc
        except (
            ApplicationDatabaseUnavailable,
            DecryptionError,
            EncryptionConfigurationError,
            DatabaseConfigurationError,
        ) as exc:
            raise HTTPException(status_code=503, detail="Database unavailable") from exc
        service = AgentService(context=context)
    response = await service.ask(request)
    if response.status in {"completed", "clarification_required", "cannot_answer"}:
        return response
    codes = {item.code for item in response.agent.trace if item.code}
    status = {
        "unsupported": 422,
        "rejected": 422,
        "timeout": 504,
        "budget_exceeded": 429,
    }.get(response.status, 502)
    if response.status == "failed" and (
        "LLM_MISSING_CREDENTIALS" in codes or "MCP_UNAVAILABLE" in codes
    ):
        status = 503
    return JSONResponse(status_code=status, content=response.model_dump(mode="json"))
