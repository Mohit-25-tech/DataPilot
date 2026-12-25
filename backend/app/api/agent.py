"""Versioned endpoint for the bounded LangGraph analytics agent."""

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app.agent_schemas import AgentAskRequest, AgentResponse
from app.agent_service import AgentService
from app.analytics_context import ConnectionNotFoundError, resolve_analytics_context
from app.app_database import ApplicationDatabaseUnavailable
from app.auth import AuthUser, require_user
from app.connection_crypto import DecryptionError, EncryptionConfigurationError
from app.connection_security import ConnectionSecurityError
from app.conversation_context import conversation_store
from app.database import DatabaseConfigurationError
from app.workspace_store import record_query_history

router = APIRouter(prefix="/api/v1/agent", tags=["agent"])


class ConversationResetRequest(BaseModel):
    session_id: str | None = Field(default=None, max_length=64)
    connection_id: str | None = Field(default=None, max_length=64)


@router.post("/conversation/reset")
def reset_conversation(
    request: ConversationResetRequest, user: AuthUser = Depends(require_user)
) -> dict[str, int]:
    cleared = conversation_store.reset_session(
        owner_id=user.id,
        session_id=request.session_id,
        connection_id=request.connection_id,
    )
    return {"cleared": cleared}


def get_agent_service() -> AgentService:
    return AgentService()


@router.post("/ask", response_model=AgentResponse)
async def ask_agent(
    request: AgentAskRequest, user: AuthUser = Depends(require_user)
) -> AgentResponse | JSONResponse:
    service = get_agent_service()
    connection_id = request.connection_id or "demo"
    connection_name: str | None = "Chinook Demo" if connection_id == "demo" else None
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
        connection_name = context.display_name
        service = AgentService(context=context, owner_id=user.id)
    elif hasattr(service, "owner_id") and service.owner_id is None:
        service.owner_id = user.id
    response = await service.ask(request)
    codes = {item.code for item in response.agent.trace if item.code}
    error_category = (
        next(iter(sorted(codes)), None) if response.status != "completed" else None
    )
    history_saved = False
    try:
        record_query_history(
            owner_id=user.id,
            question=response.question,
            sql_text=response.sql,
            connection_id=connection_id,
            connection_name=connection_name,
            status=response.status,
            duration_ms=response.metrics.total_latency_ms,
            row_count=response.result.returned_row_count if response.result else None,
            error_category=error_category,
        )
        history_saved = True
    except ApplicationDatabaseUnavailable:
        history_saved = False
    headers = {
        "X-History-Saved": "true" if history_saved else "false",
        "X-Cache-Status": response.metrics.cache_status,
    }
    if response.status in {"completed", "clarification_required", "cannot_answer"}:
        return JSONResponse(
            status_code=200,
            content=response.model_dump(mode="json"),
            headers=headers,
        )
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
    return JSONResponse(
        status_code=status,
        content=response.model_dump(mode="json"),
        headers=headers,
    )
