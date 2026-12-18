"""Versioned endpoint for the bounded LangGraph analytics agent."""

from fastapi import APIRouter
from fastapi.responses import JSONResponse

from app.agent_schemas import AgentAskRequest, AgentResponse
from app.agent_service import AgentService

router = APIRouter(prefix="/api/v1/agent", tags=["agent"])


def get_agent_service() -> AgentService:
    return AgentService()


@router.post("/ask", response_model=AgentResponse)
async def ask_agent(request: AgentAskRequest) -> AgentResponse | JSONResponse:
    response = await get_agent_service().ask(request)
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
