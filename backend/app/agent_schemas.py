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
InsightType = Literal[
    "scalar",
    "ranking",
    "distribution",
    "trend",
    "comparison",
    "summary",
    "tie",
    "completeness",
]
RecommendedChartType = Literal[
    "kpi",
    "bar",
    "horizontal_bar",
    "line",
    "pie",
    "scatter",
    "table",
]
ResultPattern = Literal[
    "empty",
    "scalar",
    "ranked",
    "grouped",
    "time_series",
    "detail_table",
    "ambiguous",
]


class AnalyticalInsight(BaseModel):
    type: InsightType
    label: str = Field(max_length=80)
    description: str = Field(max_length=500)


class AnalyticalKpi(BaseModel):
    label: str = Field(max_length=80)
    value: int | float | str
    unit: str | None = Field(default=None, max_length=24)
    detail: str | None = Field(default=None, max_length=160)


class ChartRecommendation(BaseModel):
    type: RecommendedChartType
    x_key: str | None = None
    y_key: str | None = None
    reason: str | None = Field(default=None, max_length=240)
    compatible_types: list[RecommendedChartType] = Field(default_factory=list)


class AnalyticalSummary(BaseModel):
    pattern: ResultPattern
    answer: str = Field(min_length=1, max_length=2000)
    insights: list[AnalyticalInsight] = Field(default_factory=list, max_length=8)
    kpis: list[AnalyticalKpi] = Field(default_factory=list, max_length=4)
    recommended_chart: ChartRecommendation
    warnings: list[str] = Field(default_factory=list, max_length=6)
    synthesis_latency_ms: float = Field(ge=0)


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
    cache_status: Literal["miss", "plan_hit", "coalesced", "not_applicable"] = "miss"
    cache_type: Literal["query_plan"] | None = None
    skipped_llm_calls: int = Field(default=0, ge=0)
    db_acquire_ms: float | None = Field(default=None, ge=0)
    schema_cache_hit: bool | None = None


class ConversationMetadata(BaseModel):
    session_id: str | None = None
    turn_type: Literal[
        "independent",
        "followup",
        "clarification_response",
        "presentation_only",
        "reset",
    ] = "independent"
    context_used: bool = False
    resolved_question: str | None = None
    pending_clarification: bool = False
    context_turn_count: int = Field(default=0, ge=0)
    requested_chart_type: RecommendedChartType | None = None


class AgentResponse(BaseModel):
    request_id: str
    status: AgentStatus
    question: str
    intent: AgentIntent | None
    answer: str
    sql: str | None
    validation: ValidationResult | None
    result: QueryRows | None
    analysis: AnalyticalSummary | None = None
    context: ConversationMetadata | None = None
    agent: AgentMetadata
    metrics: AgentMetrics
