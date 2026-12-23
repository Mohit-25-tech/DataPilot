"""Mocked provider routing, fallback, accounting and SQL safety tests."""

import asyncio
from decimal import Decimal
from types import SimpleNamespace

import groq
import openai
import pytest
from sqlalchemy import create_engine, text
from sqlalchemy.pool import StaticPool

from app.core.config import Settings
from app.llm import GenerationFailure, GenerationPrompt
from app.llm_router import LLMRouter
from app.query_schemas import ModelDraft, QueryGenerationRequest, TokenUsage
from app.schema_service import SchemaService
from app.sql_policy import SqlPolicy
from app.sql_validator import SqlValidator
from app.text_to_sql_service import TextToSqlService

PROMPT = GenerationPrompt("Return a structured draft", "Count rows")


def config(**values):
    defaults = {
        "LLM_PROVIDER": "gemini",
        "GEMINI_API_KEY": "gemini-key",
        "LLM_MODEL": "gemini-test",
        "OPENAI_API_KEY": "openai-key",
        "OPENAI_MODEL": "openai-test",
        "GROQ_API_KEY": "groq-key",
        "GROQ_MODEL": "groq-test",
        "LLM_SQL_ROUTE": "gemini,openai,groq",
        "LLM_INTENT_ROUTE": "openai,gemini",
        "LLM_REPAIR_ROUTE": "groq,gemini",
        "LLM_ANSWER_ROUTE": "openai,groq",
    }
    defaults.update(values)
    return Settings(_env_file=None, **defaults)


def draft(sql="SELECT 1"):
    return ModelDraft(status="generated", sql=sql, explanation="Count")


def test_task_routing_and_primary_success():
    calls = []

    async def fake(provider, key, model, prompt, schema):
        calls.append((provider, key, model, schema))
        return draft(), model, TokenUsage(input_tokens=10, output_tokens=5)

    router = LLMRouter("sql", config(), fake)
    assert asyncio.run(router.generate(PROMPT)).model == "gemini-test"
    assert calls[0][:3] == ("gemini", "gemini-key", "gemini-test")
    assert router.attempts[0].status == "completed"
    assert router.for_task("repair")._chain() == ["groq", "gemini"]
    assert router.for_task("intent")._chain() == ["openai", "gemini"]
    assert router.for_task("answer")._chain() == ["openai", "groq"]


@pytest.mark.parametrize(
    "category",
    ["rate_limit", "timeout", "provider_error", "invalid_model", "malformed_output"],
)
def test_fallback_for_eligible_failure(category):
    async def fake(provider, key, model, prompt, schema):
        if provider == "gemini":
            raise GenerationFailure(category, "sanitized")
        return draft(), model, TokenUsage(input_tokens=12, output_tokens=4)

    settings = config(LLM_PRICING_USD_PER_MILLION="openai/openai-test:2:8")
    router = LLMRouter("sql", settings, fake)
    result = asyncio.run(router.generate(PROMPT))
    assert result.model == "openai-test"
    assert [item.status for item in router.attempts] == ["failed", "completed"]
    assert router.attempts[0].reason == category
    assert router.attempts[1].estimated_cost_usd == Decimal("0.000056")


def test_no_fallback_for_auth_failure_or_security_decision():
    called = []

    async def fake(provider, *_args):
        called.append(provider)
        raise GenerationFailure("provider_auth", "sanitized")

    router = LLMRouter("sql", config(), fake)
    with pytest.raises(GenerationFailure) as raised:
        asyncio.run(router.generate(PROMPT))
    assert raised.value.category == "provider_auth"
    assert called == ["gemini"]


def test_missing_credentials_and_all_unavailable():
    async def fake(*_args):
        raise GenerationFailure("provider_error", "sanitized")

    absent = config(GEMINI_API_KEY="", OPENAI_API_KEY="", GROQ_API_KEY="")
    with pytest.raises(GenerationFailure) as raised:
        asyncio.run(LLMRouter("sql", absent, fake).generate(PROMPT))
    assert raised.value.category == "missing_credentials"
    router = LLMRouter("sql", config(LLM_MAX_ATTEMPTS=2), fake)
    with pytest.raises(GenerationFailure):
        asyncio.run(router.generate(PROMPT))
    assert len(router.attempts) == 2


def test_deadline_and_missing_usage_cost():
    async def slow(*_args):
        await asyncio.sleep(0.05)
        return draft(), "model", None

    router = LLMRouter(
        "sql", config(LLM_TIMEOUT_SECONDS=0.001, LLM_MAX_ATTEMPTS=1), slow
    )
    with pytest.raises(GenerationFailure) as raised:
        asyncio.run(router.generate(PROMPT))
    assert raised.value.category == "timeout"
    assert router.attempts[0].estimated_cost_usd is None


def test_official_openai_sdk_adapter_is_structured(monkeypatch):
    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        def __init__(self):
            self.chat = SimpleNamespace(completions=SimpleNamespace(parse=self.parse))

        async def parse(self, **kwargs):
            assert kwargs["response_format"] is ModelDraft
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(parsed=draft()))],
                model="openai-test",
                usage=SimpleNamespace(
                    prompt_tokens=11, completion_tokens=7, total_tokens=18
                ),
            )

    monkeypatch.setattr(openai, "AsyncOpenAI", lambda **_kwargs: FakeClient())
    router = LLMRouter("sql", config(LLM_SQL_ROUTE="openai"))
    result = asyncio.run(router.generate(PROMPT))
    assert result.usage.total_tokens == 18
    assert result.draft.sql == "SELECT 1"


def test_official_groq_sdk_adapter_validates_json(monkeypatch):
    class FakeClient:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        def __init__(self):
            self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.create))

        async def create(self, **kwargs):
            assert kwargs["response_format"] == {"type": "json_object"}
            return SimpleNamespace(
                choices=[
                    SimpleNamespace(
                        message=SimpleNamespace(content=draft().model_dump_json())
                    )
                ],
                model="groq-test",
                usage=SimpleNamespace(
                    prompt_tokens=8, completion_tokens=4, total_tokens=12
                ),
            )

    monkeypatch.setattr(groq, "AsyncGroq", lambda **_kwargs: FakeClient())
    router = LLMRouter("sql", config(LLM_SQL_ROUTE="groq"))
    assert asyncio.run(router.generate(PROMPT)).usage.input_tokens == 8


def test_sql_generation_fallback_still_requires_guardrail_validation():
    engine = create_engine(
        "sqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    with engine.begin() as connection:
        connection.execute(text("CREATE TABLE Customer (id INTEGER PRIMARY KEY)"))

    async def fake(provider, *_args):
        if provider == "gemini":
            raise GenerationFailure("rate_limit", "sanitized")
        return draft("DELETE FROM Customer"), "openai-test", None

    router = LLMRouter("sql", config(), fake)

    def policy(_schema):
        return SqlPolicy(allowed_tables=frozenset({"customer"}))

    service = TextToSqlService(lambda: SchemaService(engine).schema(), router, policy)
    result = asyncio.run(
        service.generate(QueryGenerationRequest(question="Count customers"))
    )
    assert len(result.provider_attempts) == 2
    schema = SchemaService(engine).schema()
    assert not SqlValidator(schema, policy(schema)).validate(result.sql).allowed
    with engine.connect() as connection:
        assert (
            connection.execute(text("SELECT COUNT(*) FROM Customer")).scalar_one() == 0
        )
    engine.dispose()


def test_groq_embeds_json_schema_and_rejects_mismatched_keys(monkeypatch):
    from app.agent_schemas import IntentDecision

    captured = {}

    class FakeClient:
        def __init__(self):
            self.chat = SimpleNamespace(completions=self)

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

        async def create(self, **kwargs):
            captured.update(kwargs)
            content = '{"classification":"analytical_query"}'
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content=content))],
                model="openai/gpt-oss-120b",
                usage=SimpleNamespace(
                    prompt_tokens=160, completion_tokens=139, total_tokens=299
                ),
            )

    monkeypatch.setattr(groq, "AsyncGroq", lambda **_kwargs: FakeClient())
    router = LLMRouter("intent", config(LLM_INTENT_ROUTE="groq"))
    with pytest.raises(GenerationFailure) as raised:
        asyncio.run(router.generate_structured(PROMPT, IntentDecision))
    assert raised.value.category == "malformed_output"
    assert '"intent"' in captured["messages"][0]["content"]
    assert captured["max_tokens"] == 2048
