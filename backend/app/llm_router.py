"""Task-based structured generation with bounded provider fallback."""

import asyncio
import json
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation
from time import perf_counter
from typing import TypeVar

import groq
import openai
from pydantic import BaseModel, ValidationError

from app.core.config import Settings, settings
from app.gemini_provider import GeminiProvider
from app.llm import GenerationFailure, GenerationPrompt
from app.observability import record_fallback, record_llm, span
from app.query_schemas import ModelDraft, ProviderResult, TokenUsage

Response = TypeVar("Response", bound=BaseModel)
RETRYABLE = frozenset(
    {"rate_limit", "timeout", "provider_error", "invalid_model", "malformed_output"}
)
TASKS = frozenset({"intent", "sql", "repair", "answer"})

# Verified official pay-as-you-go rates (USD per 1M tokens) as of 2026-12-27.
# LLM_PRICING_USD_PER_MILLION always takes precedence when configured.
# Sources:
# - Groq openai/gpt-oss-120b: https://console.groq.com/docs/model/openai/gpt-oss-120b
# - Google gemini-2.5-flash: https://ai.google.dev/gemini-api/docs/pricing
_DEFAULT_PRICING_USD_PER_MILLION: dict[str, tuple[Decimal, Decimal]] = {
    "groq/openai/gpt-oss-120b": (Decimal("0.33"), Decimal("0.71")),
    "gemini/gemini-2.5-flash": (Decimal("0.30"), Decimal("2.50")),
}


@dataclass(frozen=True)
class ModelAttempt:
    task: str
    provider: str
    model: str
    status: str
    latency_ms: float
    input_tokens: int | None
    output_tokens: int | None
    estimated_cost_usd: Decimal | None
    reason: str | None = None


def _category(error: Exception) -> str:
    if isinstance(error, GenerationFailure):
        return error.category
    if isinstance(
        error, (asyncio.TimeoutError, openai.APITimeoutError, groq.APITimeoutError)
    ):
        return "timeout"
    if isinstance(
        error, (ValidationError, ValueError, TypeError, json.JSONDecodeError)
    ):
        return "malformed_output"
    status = getattr(error, "status_code", None)
    if status in (401, 403):
        return "provider_auth"
    if status == 404:
        return "invalid_model"
    if status == 429:
        return "rate_limit"
    if status in (408, 504):
        return "timeout"
    return "provider_error"


class LLMRouter:
    """One request-scoped router; no global attempt history or credential logging."""

    def __init__(
        self, task: str, config: Settings = settings, provider_factory=None
    ) -> None:
        if task not in TASKS:
            raise ValueError("Unknown LLM task")
        self.task = task
        self.config = config
        self.provider_factory = provider_factory
        self.attempts: list[ModelAttempt] = []
        self.model = self._chain()[0] if self._chain() else ""

    def for_task(self, task: str) -> "LLMRouter":
        child = LLMRouter(task, self.config, self.provider_factory)
        child.attempts = self.attempts
        return child

    def _chain(self) -> list[str]:
        value = {
            "intent": self.config.llm_intent_route,
            "sql": self.config.llm_sql_route,
            "repair": self.config.llm_repair_route,
            "answer": self.config.llm_answer_route,
        }[self.task] or self.config.llm_provider
        return list(
            dict.fromkeys(
                item.strip().lower() for item in value.split(",") if item.strip()
            )
        )

    def _credentials(self, name: str) -> tuple[str | None, str | None]:
        key = {
            "gemini": self.config.gemini_api_key,
            "openai": self.config.openai_api_key,
            "groq": self.config.groq_api_key,
        }.get(name)
        model = {
            "gemini": self.config.llm_model,
            "openai": self.config.openai_model,
            "groq": self.config.groq_model,
        }.get(name)
        return (key.get_secret_value().strip() if key else None), model

    def _rate_pair(self, provider: str, model: str) -> tuple[Decimal, Decimal] | None:
        key = f"{provider}/{model}"
        configured = (self.config.llm_pricing_usd_per_million or "").strip()
        if configured:
            for part in configured.split(","):
                entry = part.strip()
                if not entry:
                    continue
                try:
                    identifier, input_rate, output_rate = entry.rsplit(":", 2)
                except ValueError:
                    continue
                if identifier.strip() != key:
                    continue
                try:
                    rates = (Decimal(input_rate.strip()), Decimal(output_rate.strip()))
                except InvalidOperation:
                    # Explicit invalid override must fail safe to unavailable.
                    return None
                if any(rate < 0 or not rate.is_finite() for rate in rates):
                    return None
                return rates
        return _DEFAULT_PRICING_USD_PER_MILLION.get(key)

    def _price_breakdown(
        self,
        provider: str,
        model: str,
        usage: TokenUsage | None,
        *,
        fallback_model: str | None = None,
    ) -> tuple[Decimal, Decimal, Decimal] | None:
        if not usage or usage.input_tokens is None or usage.output_tokens is None:
            return None
        rates = self._rate_pair(provider, model)
        if rates is None and fallback_model and fallback_model != model:
            rates = self._rate_pair(provider, fallback_model)
        if rates is None:
            return None
        input_cost = (Decimal(usage.input_tokens) * rates[0]) / Decimal(1_000_000)
        output_cost = (Decimal(usage.output_tokens) * rates[1]) / Decimal(1_000_000)
        return input_cost, output_cost, input_cost + output_cost

    def _price(
        self, provider: str, model: str, usage: TokenUsage | None
    ) -> Decimal | None:
        breakdown = self._price_breakdown(provider, model, usage)
        return breakdown[2] if breakdown is not None else None

    async def _request(
        self,
        provider: str,
        key: str,
        model: str,
        prompt: GenerationPrompt,
        response_schema: type[Response],
    ) -> tuple[Response, str, TokenUsage | None]:
        if self.provider_factory:
            return await self.provider_factory(
                provider, key, model, prompt, response_schema
            )
        if provider == "gemini":
            return await GeminiProvider(
                api_key=self.config.gemini_api_key,
                model=model,
                timeout_seconds=self.config.llm_timeout_seconds,
                temperature=self.config.llm_temperature,
                max_output_tokens=self.config.llm_max_output_tokens,
            ).generate_structured(prompt, response_schema)
        if provider == "openai":
            async with openai.AsyncOpenAI(
                api_key=key, timeout=self.config.llm_timeout_seconds, max_retries=0
            ) as client:
                result = await client.chat.completions.parse(
                    model=model,
                    messages=[
                        {"role": "system", "content": prompt.system_instruction},
                        {"role": "user", "content": prompt.user_content},
                    ],
                    response_format=response_schema,
                    temperature=self.config.llm_temperature,
                )
            parsed = result.choices[0].message.parsed
            if parsed is None:
                raise GenerationFailure(
                    "malformed_output", "Provider returned no structured response"
                )
            usage = result.usage
            return (
                response_schema.model_validate(parsed),
                result.model or model,
                (
                    TokenUsage(
                        input_tokens=usage.prompt_tokens,
                        output_tokens=usage.completion_tokens,
                        total_tokens=usage.total_tokens,
                    )
                    if usage
                    else None
                ),
            )
        if provider == "groq":
            schema_json = json.dumps(
                response_schema.model_json_schema(), separators=(",", ":")
            )
            async with groq.AsyncGroq(
                api_key=key, timeout=self.config.llm_timeout_seconds, max_retries=0
            ) as client:
                result = await client.chat.completions.create(
                    model=model,
                    messages=[
                        {
                            "role": "system",
                            "content": (
                                "Return ONLY a valid JSON object matching this exact "
                                f"JSON schema: {schema_json}. "
                                + prompt.system_instruction
                            ),
                        },
                        {"role": "user", "content": prompt.user_content},
                    ],
                    response_format={"type": "json_object"},
                    temperature=self.config.llm_temperature,
                    max_tokens=self.config.llm_max_output_tokens,
                )
            content = result.choices[0].message.content
            if not content:
                raise GenerationFailure(
                    "malformed_output", "Provider returned no structured response"
                )
            usage = result.usage
            return (
                response_schema.model_validate_json(content),
                result.model or model,
                (
                    TokenUsage(
                        input_tokens=usage.prompt_tokens,
                        output_tokens=usage.completion_tokens,
                        total_tokens=usage.total_tokens,
                    )
                    if usage
                    else None
                ),
            )
        raise GenerationFailure("unsupported_provider", "Provider is unsupported")

    async def generate_structured(
        self, prompt: GenerationPrompt, response_schema: type[Response]
    ) -> tuple[Response, str, TokenUsage | None]:
        last: GenerationFailure | None = None
        configured = 0
        fallback_reason: str | None = None
        for provider in self._chain():
            if provider not in {"gemini", "openai", "groq"}:
                raise GenerationFailure(
                    "unsupported_provider", "Provider is unsupported"
                )
            key, model = self._credentials(provider)
            if not key or not model:
                continue
            configured += 1
            if configured > self.config.llm_max_attempts:
                break
            if fallback_reason:
                record_fallback(self.task, fallback_reason)
            started = perf_counter()
            error: Exception | None = None
            with span("llm." + self.task, generation=True, model=model) as observation:
                try:
                    parsed, actual_model, usage = await asyncio.wait_for(
                        self._request(provider, key, model, prompt, response_schema),
                        timeout=self.config.llm_timeout_seconds,
                    )
                except Exception as failure:
                    error = failure
                    if observation is not None:
                        try:
                            category_preview = _category(failure)
                            if hasattr(observation, "update"):
                                observation.update(
                                    level="ERROR",
                                    status_message=category_preview,
                                    metadata={
                                        "provider": provider,
                                        "task": self.task,
                                        "attempt": configured,
                                        "is_fallback": bool(fallback_reason),
                                        "error_category": category_preview,
                                    },
                                )
                            elif hasattr(observation, "set_attribute"):
                                observation.set_attribute("llm.provider", provider)
                                observation.set_attribute("llm.task", self.task)
                                observation.set_attribute(
                                    "llm.error_category", category_preview
                                )
                        except Exception:
                            pass
                else:
                    price_breakdown = self._price_breakdown(
                        provider, actual_model, usage, fallback_model=model
                    )
                    price = price_breakdown[2] if price_breakdown is not None else None
                    if observation is not None:
                        try:
                            if hasattr(observation, "update"):
                                usage_details: dict[str, int] = {}
                                if usage is not None:
                                    if usage.input_tokens is not None:
                                        usage_details["input"] = usage.input_tokens
                                    if usage.output_tokens is not None:
                                        usage_details["output"] = usage.output_tokens
                                    if (
                                        usage.input_tokens is not None
                                        and usage.output_tokens is not None
                                    ):
                                        usage_details["total"] = (
                                            usage.input_tokens + usage.output_tokens
                                        )
                                update_kwargs: dict[str, object] = {
                                    "metadata": {
                                        "provider": provider,
                                        "task": self.task,
                                        "attempt": configured,
                                        "is_fallback": bool(fallback_reason),
                                    }
                                }
                                if actual_model and actual_model != model:
                                    update_kwargs["model"] = actual_model
                                if usage_details:
                                    update_kwargs["usage_details"] = usage_details
                                if price_breakdown is not None:
                                    update_kwargs["cost_details"] = {
                                        "input": float(price_breakdown[0]),
                                        "output": float(price_breakdown[1]),
                                        "total": float(price_breakdown[2]),
                                    }
                                observation.update(**update_kwargs)
                            else:
                                observation.set_attribute("llm.provider", provider)
                                observation.set_attribute("llm.task", self.task)
                                observation.set_attribute("llm.attempt", configured)
                                observation.set_attribute(
                                    "llm.is_fallback", bool(fallback_reason)
                                )
                        except Exception:
                            pass
            if error is not None:
                category = _category(error)
                attempt = ModelAttempt(
                    self.task,
                    provider,
                    model,
                    "failed",
                    round((perf_counter() - started) * 1000, 2),
                    None,
                    None,
                    None,
                    category,
                )
                self.attempts.append(attempt)
                record_llm(attempt)
                last = GenerationFailure(category, "Provider request failed")
                if category not in RETRYABLE:
                    raise last from None
                fallback_reason = category
                continue
            attempt = ModelAttempt(
                self.task,
                provider,
                actual_model,
                "completed",
                round((perf_counter() - started) * 1000, 2),
                usage.input_tokens if usage else None,
                usage.output_tokens if usage else None,
                price,
            )
            self.attempts.append(attempt)
            record_llm(attempt)
            return parsed, actual_model, usage
        raise last or GenerationFailure(
            "missing_credentials", "No configured provider is available"
        )

    async def generate(self, prompt: GenerationPrompt) -> ProviderResult:
        draft, model, usage = await self.generate_structured(prompt, ModelDraft)
        return ProviderResult(draft=draft, model=model, usage=usage)
