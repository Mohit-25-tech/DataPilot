import asyncio

from fastapi.testclient import TestClient

from app.analytics_service import AnalyticsService
from app.api import query as query_api
from app.main import app
from app.query_execution import GuardrailRejected
from app.query_schemas import QueryGenerationResponse
from app.security_schemas import PolicyViolation, QueryRows, ValidationResult


def generation(sql="SELECT 1", status="generated"):
    return QueryGenerationResponse(
        request_id="ask-test",
        status=status,
        question="Count rows?",
        sql=sql,
        explanation="Count rows",
        dialect="sqlite",
        model="mock-model",
        latency_ms=3,
        usage=None,
    )


def validation(allowed=True):
    return ValidationResult(
        request_id="ask-test",
        allowed=allowed,
        policy_version="test-v1",
        dialect="sqlite",
        violations=[]
        if allowed
        else [
            PolicyViolation(
                code="FORBIDDEN_OPERATION",
                message="Only SELECT is allowed",
                policy_id="test-v1",
            )
        ],
        validation_latency_ms=2,
    )


class FakeGenerator:
    def __init__(self, result):
        self.result = result

    async def generate(self, _request):
        return self.result


class FakeExecutor:
    def __init__(self, rejected=False):
        self.rejected = rejected
        self.calls = []

    def execute(self, sql, *, request_id):
        self.calls.append((sql, request_id))
        if self.rejected:
            raise GuardrailRejected(validation(False))
        return (
            validation(),
            QueryRows(
                columns=["count"], rows=[[1]], returned_row_count=1, truncated=False
            ),
            4.0,
        )


def test_ask_completed_response(monkeypatch):
    executor = FakeExecutor()
    service = AnalyticsService(FakeGenerator(generation()), executor, lambda: None)
    monkeypatch.setattr(query_api, "get_analytics_service", lambda: service)
    response = TestClient(app).post(
        "/api/v1/query/ask", json={"question": "Count rows?"}
    )
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "completed"
    assert body["result"]["rows"] == [[1]]
    assert body["validation"]["allowed"]
    assert body["generation_latency_ms"] == 3
    assert body["validation_latency_ms"] == 2
    assert body["execution_latency_ms"] == 4
    assert executor.calls == [("SELECT 1", "ask-test")]


def test_ask_rejection_has_no_results(monkeypatch):
    executor = FakeExecutor(rejected=True)
    service = AnalyticsService(
        FakeGenerator(generation("DELETE FROM metric")), executor, lambda: None
    )
    monkeypatch.setattr(query_api, "get_analytics_service", lambda: service)
    response = TestClient(app).post(
        "/api/v1/query/ask", json={"question": "Delete data"}
    )
    assert response.status_code == 422
    assert response.json()["status"] == "rejected"
    assert response.json()["result"] is None
    assert (
        response.json()["validation"]["violations"][0]["code"] == "FORBIDDEN_OPERATION"
    )


def test_cannot_answer_never_calls_executor():
    executor = FakeExecutor()
    service = AnalyticsService(
        FakeGenerator(generation(sql=None, status="cannot_answer")),
        executor,
        lambda: None,
    )
    from app.query_schemas import QueryGenerationRequest

    result = asyncio.run(
        service.ask(QueryGenerationRequest(question="Average salary?"))
    )
    assert result.status == "cannot_answer"
    assert result.result is None
    assert executor.calls == []


def test_validate_api_and_input_limits(monkeypatch):
    async def fake_validate(_sql):
        return validation(False)

    monkeypatch.setattr(query_api, "validate_sql", fake_validate)
    client = TestClient(app)
    response = client.post("/api/v1/query/validate", json={"sql": "DELETE FROM metric"})
    assert response.status_code == 200
    assert response.json()["allowed"] is False
    assert client.post("/api/v1/query/validate", json={"sql": " "}).status_code == 422
    assert (
        client.post("/api/v1/query/ask", json={"question": "bad\u0000"}).status_code
        == 422
    )
    assert (
        client.post("/api/v1/query/validate", content=b"x" * 100000).status_code == 413
    )


def test_question_controls_are_rejected_before_trimming():
    client = TestClient(app)
    for question in ("\x1cCount rows", "Count rows\x1c", "\tCount rows"):
        for endpoint in ("generate", "ask"):
            response = client.post(
                f"/api/v1/query/{endpoint}", json={"question": question}
            )
            assert response.status_code == 422
