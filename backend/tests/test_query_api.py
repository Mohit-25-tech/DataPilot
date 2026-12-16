from fastapi.testclient import TestClient

from app.api import query as query_api
from app.llm import GenerationFailure
from app.main import app
from app.query_schemas import QueryGenerationResponse


class FakeService:
    def __init__(self, error=None):
        self.error = error

    async def generate(self, request):
        if self.error:
            raise self.error
        return QueryGenerationResponse(
            request_id="test-id",
            status="generated",
            question=request.question,
            sql="SELECT 1",
            explanation="One row",
            dialect="sqlite",
            model="mock-model",
            latency_ms=1.5,
            usage=None,
        )


def test_generation_success(monkeypatch):
    monkeypatch.setattr(query_api, "get_text_to_sql_service", lambda: FakeService())
    response = TestClient(app).post(
        "/api/v1/query/generate", json={"question": "  Count rows?  "}
    )
    assert response.status_code == 200
    assert response.json()["question"] == "Count rows?"
    assert response.json()["sql"] == "SELECT 1"


def test_invalid_questions_rejected():
    client = TestClient(app)
    for body in ({"question": "   "}, {"question": "x" * 2001}, {}):
        assert client.post("/api/v1/query/generate", json=body).status_code == 422


def test_provider_failure_is_sanitized(monkeypatch):
    service = FakeService(GenerationFailure("rate_limit", "Gemini rate limit reached"))
    monkeypatch.setattr(query_api, "get_text_to_sql_service", lambda: service)
    response = TestClient(app).post(
        "/api/v1/query/generate", json={"question": "Count rows?"}
    )
    assert response.status_code == 429
    assert response.json()["detail"]["code"] == "rate_limit"


def test_existing_database_endpoints_remain_available():
    client = TestClient(app)
    assert client.get("/health").status_code == 200
    assert client.get("/api/v1/database/health").status_code == 200
    assert client.get("/api/v1/database/schema").status_code == 200
