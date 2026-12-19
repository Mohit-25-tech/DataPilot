"""Gemini implementation of the provider-neutral SQL drafting contract."""

import asyncio
from collections.abc import Callable
from typing import Any, TypeVar

from google import genai
from google.genai import errors, types
from pydantic import BaseModel, SecretStr, ValidationError

from app.llm import GenerationFailure, GenerationPrompt
from app.query_schemas import ModelDraft, ProviderResult, TokenUsage

StructuredResponse = TypeVar("StructuredResponse", bound=BaseModel)


class GeminiProvider:
    def __init__(
        self,
        *,
        api_key: SecretStr | None,
        model: str | None,
        timeout_seconds: float,
        temperature: float,
        max_output_tokens: int,
        client_factory: Callable[..., Any] = genai.Client,
    ) -> None:
        self.api_key = api_key
        self.model = model.strip() if model else ""
        self.timeout_seconds = timeout_seconds
        self.temperature = temperature
        self.max_output_tokens = max_output_tokens
        self.client_factory = client_factory

    def _credentials(self) -> str:
        key = self.api_key.get_secret_value().strip() if self.api_key else ""
        if not key:
            raise GenerationFailure(
                "missing_credentials", "Gemini API key is not configured"
            )
        if not self.model:
            raise GenerationFailure("invalid_model", "Gemini model is not configured")
        return key

    @staticmethod
    def _draft(response: Any) -> ModelDraft:
        try:
            if response.parsed is not None:
                return ModelDraft.model_validate(response.parsed)
            if response.text:
                return ModelDraft.model_validate_json(response.text)
        except (ValidationError, ValueError, TypeError) as exc:
            raise GenerationFailure(
                "malformed_output", "Gemini returned an invalid structured response"
            ) from exc
        raise GenerationFailure(
            "malformed_output", "Gemini returned no structured response"
        )

    @staticmethod
    def _usage(response: Any) -> TokenUsage | None:
        metadata = getattr(response, "usage_metadata", None)
        if metadata is None:
            return None
        counts = (
            getattr(metadata, "prompt_token_count", None),
            getattr(metadata, "candidates_token_count", None),
            getattr(metadata, "total_token_count", None),
        )
        if all(count is None for count in counts):
            return None
        return TokenUsage(
            input_tokens=counts[0], output_tokens=counts[1], total_tokens=counts[2]
        )

    async def generate(self, prompt: GenerationPrompt) -> ProviderResult:
        draft, model, usage = await self.generate_structured(prompt, ModelDraft)
        return ProviderResult(draft=draft, model=model, usage=usage)

    async def generate_structured(
        self, prompt: GenerationPrompt, response_schema: type[StructuredResponse]
    ) -> tuple[StructuredResponse, str, TokenUsage | None]:
        """Request one typed response using the existing Gemini configuration."""

        key = self._credentials()
        config = types.GenerateContentConfig(
            system_instruction=prompt.system_instruction,
            response_mime_type="application/json",
            response_schema=response_schema,
            temperature=self.temperature,
            max_output_tokens=self.max_output_tokens,
        )
        try:
            client = self.client_factory(
                api_key=key,
                http_options=types.HttpOptions(
                    timeout=round(self.timeout_seconds * 1000)
                ),
            )
            async with client.aio as async_client:
                response = await asyncio.wait_for(
                    async_client.models.generate_content(
                        model=self.model,
                        contents=prompt.user_content,
                        config=config,
                    ),
                    timeout=self.timeout_seconds,
                )
        except TimeoutError as exc:
            raise GenerationFailure("timeout", "Gemini request timed out") from exc
        except errors.APIError as exc:
            category, message = self._api_error(exc.code)
            raise GenerationFailure(category, message) from exc
        except Exception as exc:
            raise GenerationFailure("provider_error", "Gemini request failed") from exc

        try:
            if response.parsed is not None:
                parsed = response_schema.model_validate(response.parsed)
            elif response.text:
                parsed = response_schema.model_validate_json(response.text)
            else:
                raise ValueError("Empty structured response")
        except (ValidationError, ValueError, TypeError) as exc:
            raise GenerationFailure(
                "malformed_output", "Gemini returned an invalid structured response"
            ) from exc
        return (
            parsed,
            getattr(response, "model_version", None) or self.model,
            self._usage(response),
        )

    @staticmethod
    def _api_error(code: int) -> tuple[str, str]:
        if code in (401, 403):
            return "provider_auth", "Gemini authentication failed"
        if code == 429:
            return "rate_limit", "Gemini rate limit reached"
        if code == 404:
            return "invalid_model", "Configured Gemini model is unavailable"
        if code in (408, 504):
            return "timeout", "Gemini request timed out"
        return "provider_error", "Gemini request failed"
