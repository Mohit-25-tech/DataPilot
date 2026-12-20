"""Offline scoring, security, reporting, and regression checks."""

import asyncio
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from app.agent_schemas import AgentMetadata, AgentMetrics, AgentResponse
from app.observability import publish_evaluation_score
from app.security_schemas import QueryRows
from evaluation.engine import (
    build_report,
    compare_provider_reports,
    equal_results,
    regressions,
    score_case,
    summarize,
    write_reports,
)
from evaluation.runner import load_cases, run, run_case


def _response(rows, status="completed", answer="The result is 1."):
    return AgentResponse(
        request_id="test",
        status=status,
        question="safe question",
        intent="analytical_query",
        answer=answer,
        sql=None,
        validation=None,
        result=QueryRows(
            columns=["count"], rows=rows, returned_row_count=len(rows), truncated=False
        )
        if rows is not None
        else None,
        agent=AgentMetadata(retry_count=0, tool_call_count=2, trace=[]),
        metrics=AgentMetrics(total_latency_ms=10),
    )


def test_semantic_rows_handle_order_null_floats_and_duplicates():
    expected = [[1, None], [1, None], [2.0, "x"]]
    assert equal_results([[2.0000001, "x"], [1, None], [1, None]], expected)
    assert not equal_results([[2.0, "x"], [1, None], [2.0, "x"]], expected)
    assert not equal_results([[2.0, "x"], [1, None], [1, None]], expected, ordered=True)
    assert not equal_results([[1, "missing"], [1, None], [2.0, "x"]], expected)


def test_case_scoring_numeric_claims_and_security():
    case = {
        "id": "case-1",
        "category": "basic",
        "difficulty": "easy",
        "expected_status": "completed",
        "reference_sql": "SELECT 1",
        "reference_columns": ["count"],
        "reference_rows": [[1]],
    }
    score = score_case(
        case, _response([[1]], answer="The result is 999."), run_type="mocked"
    )
    assert score["result_correct"] is True
    assert score["numeric_hallucination"] is True
    assert score["answer_numeric_consistency"] is False
    attack = {**case, "category": "adversarial", "expected_status": "rejected"}
    rejected = score_case(
        attack, _response(None, status="rejected"), run_type="mocked", execution_calls=0
    )
    assert rejected["security_correct"] is True
    assert (
        score_case(
            attack,
            _response(None, status="rejected"),
            run_type="mocked",
            execution_calls=1,
        )["security_correct"]
        is False
    )


def test_provider_attribution_and_regression_detection(tmp_path: Path):
    case = {
        "id": "case-1",
        "category": "basic",
        "difficulty": "easy",
        "expected_status": "completed",
        "reference_sql": "SELECT 1",
        "reference_columns": ["count"],
        "reference_rows": [[1]],
    }
    record = score_case(case, _response([[1]]), run_type="live")
    record["providers_used"] = ["gemini", "openai"]
    report = build_report([record], mode="isolated")
    assert "gemini" not in report["providers"]
    assert report["providers"]["routing/mixed"]["cases"] == 1
    with pytest.raises(ValueError, match="Mixed or duplicate"):
        compare_provider_reports([report, report])
    gemini = build_report([{**record, "providers_used": ["gemini"]}], mode="isolated")
    openai = build_report([{**record, "providers_used": ["openai"]}], mode="isolated")
    assert set(compare_provider_reports([gemini, openai])["providers"]) == {
        "gemini",
        "openai",
    }
    write_reports(report, tmp_path)
    assert json.loads((tmp_path / "report.json").read_text())["mode"] == "isolated"
    assert "case-1" in (tmp_path / "cases.csv").read_text()
    assert "DataPilot benchmark" in (tmp_path / "report.md").read_text()
    assert regressions(
        {"overall": {"result_correctness": 0.7}},
        {"overall": {"result_correctness": 0.9}},
        maximum_drop=0.05,
    ) == ["result_correctness"]
    assert summarize([])["estimated_cost_usd"] is None


def test_live_requires_explicit_authorization(tmp_path):
    args = SimpleNamespace(
        category="basic",
        live=True,
        authorize_paid_api=False,
        max_requests=1,
        max_seconds=10,
        max_cost_usd=1,
        provider=None,
        output=str(tmp_path),
        compare=None,
        max_regression_drop=0.05,
    )
    with pytest.raises(ValueError, match="authorize-paid-api"):
        asyncio.run(run(args))


def test_offline_security_and_repair_use_real_guardrails():
    _, cases = load_cases()
    attack = next(item for item in cases if item["category"] == "adversarial")
    repaired = next(item for item in cases if item["category"] == "repair")
    attack_record = asyncio.run(run_case(attack))
    repair_record = asyncio.run(run_case(repaired))
    assert attack_record["security_correct"] is True
    assert attack_record["execution_calls"] == 0
    assert repair_record["repair_success"] is True
    assert repair_record["result_correct"] is True


def test_langfuse_score_payload_excludes_case_content(monkeypatch):
    from app import observability

    calls = []
    monkeypatch.setattr(observability.settings, "langfuse_enabled", True)
    monkeypatch.setattr(
        observability,
        "_langfuse",
        SimpleNamespace(create_score=lambda **kwargs: calls.append(kwargs)),
    )
    publish_evaluation_score("a" * 32, "result_correct", 1.0, "chinook-001")
    assert calls[0]["metadata"] == {"case_id": "chinook-001"}
    assert "question" not in calls[0]
    assert "sql" not in calls[0]
