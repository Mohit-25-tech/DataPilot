"""Public validation and guarded analytics response shapes."""

from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

from app.core.config import settings
from app.query_schemas import TokenUsage


class SqlValidationRequest(BaseModel):
    sql: str = Field(min_length=1, max_length=settings.sql_max_length)
    connection_id: str | None = Field(default=None, max_length=64)

    @field_validator("sql")
    @classmethod
    def reject_controls(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("SQL must not be empty")
        if any(ord(char) < 32 and char not in "\t\n\r" for char in value):
            raise ValueError("SQL contains an invalid control character")
        return value


class PolicyViolation(BaseModel):
    code: str
    message: str
    policy_id: str


class ValidationResult(BaseModel):
    request_id: str
    allowed: bool
    policy_version: str
    dialect: str
    violations: list[PolicyViolation]
    validation_latency_ms: float = Field(ge=0)


class QueryRows(BaseModel):
    columns: list[str]
    rows: list[list[Any]]
    returned_row_count: int
    truncated: bool


class AnalyticsResponse(BaseModel):
    request_id: str
    status: Literal["completed", "cannot_answer", "rejected"]
    generation_status: Literal["generated", "cannot_answer"]
    sql: str | None
    explanation: str
    model: str
    validation: ValidationResult | None
    result: QueryRows | None
    generation_latency_ms: float
    validation_latency_ms: float | None
    execution_latency_ms: float | None
    total_latency_ms: float
    usage: TokenUsage | None
