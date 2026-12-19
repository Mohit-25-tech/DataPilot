"""Typed public contracts and constrained model outputs for the agent."""

from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, Field

from app.query_schemas import ProviderAttempt, QueryGenerationRequest
from app.security_schemas import QueryRows, ValidationResult

AgentIntent = Literal[
    "analytical_query",
    "schema_exploration",
    "clarification_required",
    "unsupported_question",
]
AgentStatus = Literal[
    "completed",
    "clarification_required",
    "unsupported",
    "cannot_answer",
    "rejected",
    "failed",
    "timeout",
    "budget_exceeded",
]


class AgentAskRequest(QueryGenerationRequest):
    """Use the same question validation as existing SQL generation routes."""


class IntentDecision(BaseModel):
    intent: AgentIntent
    clarification: str | None = Field(default=None, max_length=500)


class AnswerDraft(BaseModel):
    answer: str = Field(min_length=1, max_length=2000)


class AgentTrace(BaseModel):
    node: str
    tool: str | None = None
    status: str
    duration_ms: float = Field(ge=0)
    retry_attempt: int = Field(ge=0)
    code: str | None = None
    route: str | None = None


class AgentMetadata(BaseModel):
    retry_count: int
    tool_call_count: int
    trace: list[AgentTrace]


class AgentMetrics(BaseModel):
    total_latency_ms: float = Field(ge=0)
    input_tokens: int | None = None
    output_tokens: int | None = None
    model_identifier: str | None = None
    provider_attempts: list[ProviderAttempt] = Field(default_factory=list)
    fallback_count: int = 0
    estimated_cost_usd: Decimal | None = None


class AgentResponse(BaseModel):
    request_id: str
    status: AgentStatus
    question: str
    intent: AgentIntent | None
    answer: str
    sql: str | None
    validation: ValidationResult | None
    result: QueryRows | None
    agent: AgentMetadata
    metrics: AgentMetrics
