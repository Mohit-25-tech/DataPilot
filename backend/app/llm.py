"""Provider-neutral generation contract and sanitized error categories."""

from dataclasses import dataclass
from typing import Literal, Protocol

from app.query_schemas import ProviderResult

ErrorCategory = Literal[
    "database_unavailable",
    "empty_schema",
    "missing_credentials",
    "invalid_model",
    "unsupported_provider",
    "provider_auth",
    "rate_limit",
    "timeout",
    "malformed_output",
    "provider_error",
]


@dataclass(frozen=True)
class GenerationPrompt:
    system_instruction: str
    user_content: str


class GenerationFailure(Exception):
    def __init__(self, category: ErrorCategory, message: str) -> None:
        super().__init__(message)
        self.category = category


class LLMProvider(Protocol):
    model: str

    async def generate(self, prompt: GenerationPrompt) -> ProviderResult: ...
