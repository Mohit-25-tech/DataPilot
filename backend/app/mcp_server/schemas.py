"""MCP-specific extensions to the existing public response models."""

from typing import Literal

from pydantic import Field

from app.query_schemas import QueryGenerationResponse
from app.security_schemas import QueryRows, ValidationResult


class GeneratedSQLResult(QueryGenerationResponse):
    validation_status: Literal["unvalidated"] = "unvalidated"
    execution_status: Literal["not_executed"] = "not_executed"


class SafeQueryResult(QueryRows):
    request_id: str
    status: Literal["completed"] = "completed"
    validation: ValidationResult
    execution_latency_ms: float = Field(ge=0)
    db_acquire_ms: float | None = Field(default=None, ge=0)
