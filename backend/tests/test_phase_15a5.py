"""Regression tests for Phase 15A.5 observability, tracing, and log safety."""

from __future__ import annotations

import asyncio
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID

import pytest
from pydantic import SecretStr

import app.observability as obs
from app.agent_schemas import AgentAskRequest
from app.agent_service import AgentService
from app.analytics_context import demo_context
from app.core.config import settings
from app.database_schemas import (
    ColumnInfo,
    DatabaseMetadata,
    SchemaResponse,
    TableInfo,
)
from app.llm import GenerationFailure, GenerationPrompt
from app.llm_router import LLMRouter
from app.query_schemas import ModelDraft
from app.sql_policy import policy_for_schema
from app.sql_validator import SqlValidator

USER_A = UUID("00000000-0000-0000-0000-0000000000aa")


@pytest.fixture(autouse=True)
def _isolated_env(monkeypatch):
    monkeypatch.setattr(settings, "sql_allowed_tables", "Customer")
    monkeypatch.setattr(settings, "sql_denied_tables", None)
    monkeypatch.setattr(settings, "sql_allowed_columns", None)
    monkeypatch.setattr(settings, "sql_denied_columns", None)
    monkeypatch.setattr(settings, "agent_allow_external_results", False)
    monkeypatch.setattr(settings, "observability_enabled", True)


def _schema() -> SchemaResponse:
    return SchemaResponse(
        database=DatabaseMetadata(
            database_type="sqlite",
            database_name="Chinook",
            connection_status="connected",
            table_count=1,
        ),
        relationships=[],
        tables=[
            TableInfo(
                name="Customer",
                column_count=2,
                row_count=59,
                primary_key=["CustomerId"],
                foreign_keys=[],
                columns=[
                    ColumnInfo(
                        name="CustomerId",
                        data_type="INTEGER",
                        nullable=False,
                        is_primary_key=True,
                        default=None,
                        foreign_key=None,
                    ),
                    ColumnInfo(
                        name="Country",
                        data_type="TEXT",
                        nullable=True,
                        is_primary_key=False,
                        default=None,
                        foreign_key=None,
                    ),
                ],
            )
        ],
    )


class _NoOpMCP:
    discovered_names = (
        "list_tables",
        "get_database_schema",
        "get_table_details",
        "generate_sql",
        "validate_sql",
        "execute_safe_query",
    )

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return None

    async def call(self, _name: str, _args=None):
        raise AssertionError("MCP must not be called for intent-rejected writes")


def test_intent_rejection_and_sql_rejection_are_disjoint():
    intent_counter = obs.INTENT_REJECTIONS.labels("WRITE_REQUEST_BLOCKED")
    sql_before = sum(
        sample.value
        for metric in obs.SQL_REJECTIONS.collect()
        for sample in metric.samples
        if sample.name == "datapilot_sql_rejections_total"
    )
    intent_before = intent_counter._value.get()
    agent_rej_before = obs.AGENT_RESULTS.labels("rejected")._value.get()

    # 1. Write request blocked at intent classification increments intent counter only.
    svc = AgentService(
        client_factory=lambda: _NoOpMCP(),
        context=demo_context(),
        owner_id=USER_A,
        session_id="sess-rej-1",
    )
    res = asyncio.run(
        svc.ask(
            AgentAskRequest(question="Delete all customers", session_id="sess-rej-1")
        )
    )
    assert res.status == "rejected"
    assert intent_counter._value.get() - intent_before == 1
    assert obs.AGENT_RESULTS.labels("rejected")._value.get() - agent_rej_before == 1
    sql_after_intent = sum(
        sample.value
        for metric in obs.SQL_REJECTIONS.collect()
        for sample in metric.samples
        if sample.name == "datapilot_sql_rejections_total"
    )
    assert sql_after_intent == sql_before

    # 2. SQL validator rejection increments SQL counter only (no double counting).
    schema = _schema()
    validator = SqlValidator(schema, policy_for_schema(schema))
    validation = validator.validate("DELETE FROM Customer")
    assert validation.allowed is False
    sql_after_validator = sum(
        sample.value
        for metric in obs.SQL_REJECTIONS.collect()
        for sample in metric.samples
        if sample.name == "datapilot_sql_rejections_total"
    )
    assert sql_after_validator - sql_before == 1
    assert intent_counter._value.get() - intent_before == 1


def test_intent_rejection_bounds_labels_and_respects_disabled(monkeypatch):
    other_counter = obs.INTENT_REJECTIONS.labels("other")
    before = other_counter._value.get()
    obs.record_intent_rejection("secret-user-input")
    assert other_counter._value.get() - before == 1

    monkeypatch.setattr(settings, "observability_enabled", False)
    obs.record_intent_rejection("secret-user-input")
    assert other_counter._value.get() - before == 1


def test_langfuse_observation_typing_privacy_and_llm_error_metadata(monkeypatch):
    events: list[dict] = []

    class _FakeObservation:
        def __init__(self, name: str, as_type: str, model: str | None) -> None:
            self.name = name
            self.as_type = as_type
            self.model = model
            self.updates: list[dict] = []
            events.append({"kind": "start", "obs": self})

        def update(self, **kwargs):
            self.updates.append(kwargs)

    class _FakeLangfuse:
        @contextmanager
        def start_as_current_observation(
            self, *, name: str, as_type: str = "span", model: str | None = None
        ):
            yield _FakeObservation(name, as_type, model)

    monkeypatch.setattr(obs, "_configured", True)
    monkeypatch.setattr(obs, "_langfuse", _FakeLangfuse())
    monkeypatch.setattr(settings, "llm_pricing_usd_per_million", None)

    # Langfuse observations lack set_attribute(); helper falls back to update().
    with obs.span("agent.request", as_type="agent") as agent_obs:
        obs.set_observation_attributes(agent_obs, {"datapilot.request_id": "req-1"})
    with obs.span("mcp.tool", as_type="tool") as tool_obs:
        obs.set_observation_attributes(tool_obs, {"mcp.tool.name": "list_tables"})
    with obs.span("sql.validate", as_type="guardrail") as guard_obs:
        obs.set_observation_attributes(guard_obs, {"sql.validation.allowed": True})

    assert [e["obs"].as_type for e in events] == ["agent", "tool", "guardrail"]
    assert events[0]["obs"].updates == [{"metadata": {"datapilot.request_id": "req-1"}}]
    assert events[1]["obs"].updates == [{"metadata": {"mcp.tool.name": "list_tables"}}]
    assert events[2]["obs"].updates == [{"metadata": {"sql.validation.allowed": True}}]

    # Safe metadata allowlist strips any accidental sensitive fields.
    sanitized = obs._sanitize_trace_metadata(
        {
            "request_id": "req-9",
            "dialect": "postgresql",
            "question": "show secret salaries",
            "sql": "SELECT secret FROM users",
            "password": "hunter2",
            "email": "alice@example.com",
        }
    )
    assert sanitized == {"request_id": "req-9", "dialect": "postgresql"}

    # Failed LLM attempt logs sanitized category only, then fallback records metadata.
    events.clear()
    cfg = settings.model_copy(
        update={
            "llm_sql_route": "groq,openai",
            "groq_api_key": SecretStr("fake-groq"),
            "groq_model": "groq-test",
            "openai_api_key": SecretStr("fake-openai"),
            "openai_model": "openai-test",
            "llm_max_attempts": 2,
        }
    )

    async def fake_factory(provider, _key, model, _prompt, _schema):
        if provider == "groq":
            raise GenerationFailure("rate_limit", "secret upstream payload")
        return (
            ModelDraft(status="generated", sql="SELECT 1", explanation="ok"),
            model,
            SimpleNamespace(input_tokens=10, output_tokens=5, total_tokens=15),
        )

    router = LLMRouter("sql", config=cfg, provider_factory=fake_factory)
    draft, actual_model, _usage = asyncio.run(
        router.generate_structured(
            GenerationPrompt(system_instruction="sys", user_content="usr"), ModelDraft
        )
    )
    assert draft.sql == "SELECT 1"
    assert actual_model == "openai-test"
    assert len(events) == 2
    failed_obs = events[0]["obs"]
    ok_obs = events[1]["obs"]
    assert failed_obs.updates[0]["level"] == "ERROR"
    assert failed_obs.updates[0]["status_message"] == "rate_limit"
    assert "secret upstream payload" not in str(failed_obs.updates)
    assert ok_obs.updates[0]["metadata"]["is_fallback"] is True
    assert ok_obs.updates[0]["metadata"]["provider"] == "openai"


def test_telemetry_failures_never_break_execution_or_swallow_app_errors(monkeypatch):
    class _BrokenLangfuse:
        @contextmanager
        def start_as_current_observation(self, **_kwargs):
            raise RuntimeError("langfuse unavailable")
            yield  # pragma: no cover

    monkeypatch.setattr(obs, "_configured", True)
    monkeypatch.setattr(obs, "_langfuse", _BrokenLangfuse())

    # Entering a broken telemetry span degrades to observation=None safely.
    with obs.span("agent.request", as_type="agent") as observation:
        assert observation is None
        result = "ok"
    assert result == "ok"

    # Real application exceptions propagate untouched.
    with pytest.raises(ValueError, match="app-error"):
        with obs.span("agent.request", as_type="agent"):
            raise ValueError("app-error")


def test_concurrent_requests_keep_isolated_trace_and_request_ids():
    async def run_one(label: str, delay: float) -> tuple[str, str]:
        token = obs.request_id_var.set(label)
        try:
            with obs.span("agent.request"):
                await asyncio.sleep(delay)
                tid = obs.current_trace_id()
                rid = obs.request_id_var.get()
                assert tid is not None and len(tid) == 32
                assert rid == label
                return rid, tid
        finally:
            obs.request_id_var.reset(token)

    async def run_pair():
        return await asyncio.gather(
            run_one("req-alpha", 0.02),
            run_one("req-beta", 0.01),
        )

    (rid_a, tid_a), (rid_b, tid_b) = asyncio.run(run_pair())
    assert rid_a == "req-alpha"
    assert rid_b == "req-beta"
    assert tid_a != tid_b


def test_caddyfile_sanitizes_query_strings_and_sensitive_headers():
    caddyfile = (
        Path(__file__).resolve().parents[2] / "infrastructure" / "aws" / "Caddyfile"
    )
    text = caddyfile.read_text(encoding="utf-8")
    assert "format filter" in text
    assert "fields {" in text
    assert "wrap json" in text
    assert 'request>uri regexp "\\?.*$" ""' in text
    for header in (
        "request>headers>Authorization delete",
        "request>headers>Cookie delete",
        "request>headers>Proxy-Authorization delete",
        "request>headers>X-Api-Key delete",
        "request>headers>Referer delete",
        "resp_headers>Set-Cookie delete",
    ):
        assert header in text, header
