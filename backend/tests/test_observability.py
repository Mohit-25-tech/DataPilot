"""Deterministic observability checks without external exporters."""

import json
import logging
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient
from opentelemetry import context, trace
from pydantic import SecretStr

from app.core.config import settings
from app.main import app
from app.observability import (
    LLM_COST,
    LLM_TOKENS,
    JsonLogFormatter,
    current_trace_id,
    extracted_context,
    inject_environment,
    metrics_payload,
    record_agent,
    record_execution,
    record_fallback,
    record_llm,
    record_mcp,
    record_sql_rejection,
    request_id_var,
    span,
)


def test_request_trace_and_context_propagation():
    with span("test.request"):
        identifier = current_trace_id()
        assert identifier and len(identifier) == 32
        token = request_id_var.set("request-123")
        try:
            environment = {}
            inject_environment(environment)
            assert environment["DATAPILOT_REQUEST_ID"] == "request-123"
            assert environment["DATAPILOT_TRACEPARENT"].startswith("00-")
            attachment = context.attach(
                extracted_context(environment["DATAPILOT_TRACEPARENT"])
            )
            try:
                assert trace.get_current_span().get_span_context().trace_id == int(
                    identifier, 16
                )
            finally:
                context.detach(attachment)
        finally:
            request_id_var.reset(token)


def test_unexpected_exception_is_not_captured_in_trace():
    observation = None
    with pytest.raises(ValueError, match="sensitive-sql-text"):
        with span("test.failure") as observation:
            raise ValueError("sensitive-sql-text")
    assert observation is not None
    assert observation.events == ()


def test_metrics_access_and_request_correlation(monkeypatch):
    monkeypatch.setattr(settings, "metrics_bearer_token", SecretStr("test-token"))
    with TestClient(app) as client:
        response = client.get("/health")
        assert response.status_code == 200
        assert response.headers["x-request-id"]
        assert len(response.headers["x-trace-id"]) == 32
        assert client.get("/metrics").status_code == 403
        metrics = client.get("/metrics", headers={"Authorization": "Bearer test-token"})
        assert metrics.status_code == 200
        assert "datapilot_api_requests_total" in metrics.text
        assert "request-123" not in metrics.text


def test_bounded_labels_and_phase_six_usage():
    input_counter = LLM_TOKENS.labels("openai", "other", "sql", "input")
    output_counter = LLM_TOKENS.labels("openai", "other", "sql", "output")
    cost_counter = LLM_COST.labels("openai", "other", "sql")
    before = (
        input_counter._value.get(),
        output_counter._value.get(),
        cost_counter._value.get(),
    )
    attempt = SimpleNamespace(
        provider="openai",
        model="unconfigured-sensitive-model",
        task="sql",
        status="failed",
        reason="timeout",
        latency_ms=125,
        input_tokens=17,
        output_tokens=3,
        estimated_cost_usd=0.004,
    )
    record_llm(attempt)
    record_fallback("sql", "timeout")
    record_mcp("execute_safe_query", "failed", 0.2)
    record_sql_rejection("FORBIDDEN_OPERATION")
    record_execution("timeout", 0.3)
    record_agent("failed", 2)
    payload = metrics_payload()[0].decode()
    assert 'model="other",provider="openai",status="failed",task="sql"' in payload
    assert input_counter._value.get() - before[0] == 17
    assert output_counter._value.get() - before[1] == 3
    assert round(cost_counter._value.get() - before[2], 6) == 0.004
    assert 'reason="timeout",task="sql"' in payload
    assert 'code="FORBIDDEN_OPERATION"' in payload
    assert "datapilot_sql_timeouts_total" in payload
    assert "unconfigured-sensitive-model" not in payload


def test_disabled_observability_and_sanitized_logging(monkeypatch):
    monkeypatch.setattr(settings, "observability_enabled", False)
    with span("disabled") as observation:
        assert observation is None

    def _datapilot_samples(payload: bytes) -> list[str]:
        return [
            line
            for line in payload.decode().splitlines()
            if line.startswith("datapilot_")
        ]

    before = _datapilot_samples(metrics_payload()[0])
    record_sql_rejection("FORBIDDEN_FUNCTION")
    assert _datapilot_samples(metrics_payload()[0]) == before
    with TestClient(app) as client:
        assert client.get("/metrics").status_code == 403
    record = logging.LogRecord("app.test", logging.INFO, __file__, 1, "safe", (), None)
    log = json.loads(JsonLogFormatter().format(record))
    assert log["message"] == "safe"
    assert set(log) == {"level", "logger", "message", "request_id", "trace_id"}
