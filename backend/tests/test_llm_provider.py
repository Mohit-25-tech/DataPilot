import asyncio
from types import SimpleNamespace

import pytest
from google.genai import errors
from pydantic import SecretStr

from app.gemini_provider import GeminiProvider
from app.llm import GenerationFailure, GenerationPrompt


class FakeAsyncClient:
    def __init__(self, response=None, error=None, delay=0):
        self.response = response
        self.error = error
        self.delay = delay
        self.models = self
        self.arguments = None

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    async def generate_content(self, **kwargs):
        self.arguments = kwargs
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.error:
            raise self.error
        return self.response


def provider(client, *, key="test-key", timeout=1):
    return GeminiProvider(
        api_key=SecretStr(key) if key else None,
        model="test-model",
        timeout_seconds=timeout,
        temperature=0,
        max_output_tokens=512,
        client_factory=lambda **_: SimpleNamespace(aio=client),
    )


PROMPT = GenerationPrompt("system instruction", "user content")


def test_successful_structured_response_and_usage():
    client = FakeAsyncClient(
        response=SimpleNamespace(
            parsed={"status": "generated", "sql": "SELECT 1", "explanation": "One"},
            text=None,
            model_version="test-model-v2",
            usage_metadata=SimpleNamespace(
                prompt_token_count=10, candidates_token_count=3, total_token_count=13
            ),
        )
    )
    result = asyncio.run(provider(client).generate(PROMPT))
    assert result.draft.sql == "SELECT 1"
    assert result.model == "test-model-v2"
    assert result.usage.total_tokens == 13
    assert client.arguments["contents"] == "user content"
    assert client.arguments["config"].system_instruction == "system instruction"


def test_missing_credentials_fails_before_client_creation():
    with pytest.raises(GenerationFailure, match="key") as caught:
        asyncio.run(provider(FakeAsyncClient(), key="").generate(PROMPT))
    assert caught.value.category == "missing_credentials"


def test_timeout_is_sanitized():
    with pytest.raises(GenerationFailure) as caught:
        asyncio.run(
            provider(FakeAsyncClient(delay=0.05), timeout=0.001).generate(PROMPT)
        )
    assert caught.value.category == "timeout"


def test_rate_limit_is_sanitized():
    client = FakeAsyncClient(error=errors.APIError(429, {"message": "private detail"}))
    with pytest.raises(GenerationFailure) as caught:
        asyncio.run(provider(client).generate(PROMPT))
    assert caught.value.category == "rate_limit"
    assert "private detail" not in str(caught.value)


def test_malformed_output_is_rejected():
    client = FakeAsyncClient(
        response=SimpleNamespace(
            parsed={"status": "generated", "sql": None, "explanation": "bad"},
            text=None,
        )
    )
    with pytest.raises(GenerationFailure) as caught:
        asyncio.run(provider(client).generate(PROMPT))
    assert caught.value.category == "malformed_output"


def test_missing_usage_is_not_fabricated():
    client = FakeAsyncClient(
        response=SimpleNamespace(
            parsed={"status": "cannot_answer", "sql": None, "explanation": "No data"},
            text=None,
            model_version=None,
            usage_metadata=None,
        )
    )
    result = asyncio.run(provider(client).generate(PROMPT))
    assert result.usage is None
    assert result.draft.sql is None
