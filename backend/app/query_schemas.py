"""Validated request, model draft, and API response shapes for SQL generation."""

from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.core.config import settings

GenerationStatus = Literal["generated", "cannot_answer"]


class QueryGenerationRequest(BaseModel):
    question: str = Field(min_length=1, max_length=settings.question_max_length)

    @field_validator("question", mode="before")
    @classmethod
    def strip_question(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("question")
    @classmethod
    def reject_controls(cls, value: str) -> str:
        if any(ord(char) < 32 or ord(char) == 127 for char in value):
            raise ValueError("Question contains an invalid control character")
        return value


class ModelDraft(BaseModel):
    status: GenerationStatus
    sql: str | None = None
    explanation: str = Field(min_length=1, max_length=1000)

    @field_validator("sql", "explanation", mode="before")
    @classmethod
    def strip_text(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def check_status_and_sql(self) -> "ModelDraft":
        if self.status == "generated" and not self.sql:
            raise ValueError("Generated status requires SQL")
        if self.status == "cannot_answer" and self.sql is not None:
            raise ValueError("Cannot-answer status must not include SQL")
        return self


class TokenUsage(BaseModel):
    input_tokens: int | None = Field(default=None, ge=0)
    output_tokens: int | None = Field(default=None, ge=0)
    total_tokens: int | None = Field(default=None, ge=0)


class ProviderResult(BaseModel):
    draft: ModelDraft
    model: str
    usage: TokenUsage | None = None


class QueryGenerationResponse(BaseModel):
    request_id: str
    status: GenerationStatus
    question: str
    sql: str | None
    explanation: str
    dialect: str
    model: str
    latency_ms: float = Field(ge=0)
    usage: TokenUsage | None
