"""Phase 12 personal workspaces, persistence, revalidation, and isolation tests."""

from __future__ import annotations

from datetime import datetime, timezone
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.agent_schemas import AgentMetadata, AgentMetrics, AgentResponse
from app.analytics_context import ConnectionNotFoundError
from app.api import agent as agent_api
from app.api import workspace as workspace_api
from app.app_database import ApplicationDatabaseUnavailable
from app.auth import AuthUser, require_user
from app.main import app
from app.query_execution import GuardrailRejected
from app.security_schemas import PolicyViolation, QueryRows, ValidationResult
from app.workspace_store import (
    ChartConfig,
    DashboardDetail,
    DashboardItemRecord,
    DashboardRecord,
    QueryHistoryItem,
    QueryHistoryPage,
    SavedQueryRecord,
    VisualizationRecord,
    _safe_text,
)

ALICE = AuthUser(
    id=UUID("00000000-0000-0000-0000-00000000000a"), email="a@test.invalid"
)
BOB = AuthUser(id=UUID("00000000-0000-0000-0000-00000000000b"), email="b@test.invalid")


@pytest.mark.real_auth
def test_workspace_endpoints_require_auth():
    client = TestClient(app)
    uid = uuid4()
    assert client.get("/api/v1/workspace/history").status_code == 401
    assert client.delete("/api/v1/workspace/history").status_code == 401
    assert client.get("/api/v1/workspace/saved-queries").status_code == 401
    assert client.post("/api/v1/workspace/saved-queries", json={}).status_code == 401
    assert (
        client.post(f"/api/v1/workspace/saved-queries/{uid}/execute").status_code == 401
    )
    assert client.get("/api/v1/workspace/visualizations").status_code == 401
    assert client.get("/api/v1/workspace/dashboards").status_code == 401
    assert client.post(f"/api/v1/workspace/dashboards/{uid}/refresh").status_code == 401


def test_chart_config_blocks_arbitrary_keys_and_safe_text_redacts():
    cfg = ChartConfig(x_label="Month", y_label="Revenue", show_legend=True)
    assert cfg.x_label == "Month"
    with pytest.raises(ValidationError):
        ChartConfig.model_validate({"html": "<script>alert(1)</script>"})
    cleaned = _safe_text(
        "SELECT 1 -- postgresql://alice:SecretPw99@host:5432/db password=OtherPw", 500
    )
    assert "SecretPw99" not in cleaned
    assert "OtherPw" not in cleaned
    assert "[REDACTED]" in cleaned


def test_history_pagination_filter_and_delete(monkeypatch):
    seen = {}

    def fake_list(owner_id, **kwargs):
        seen["owner_id"] = owner_id
        seen.update(kwargs)
        now = datetime.now(timezone.utc)
        return QueryHistoryPage(
            items=[
                QueryHistoryItem(
                    id=str(uuid4()),
                    question="Count customers",
                    sql_text="SELECT COUNT(*) FROM Customer",
                    connection_id="demo",
                    connection_name="Chinook Demo",
                    status="completed",
                    duration_ms=12.5,
                    row_count=1,
                    error_category=None,
                    created_at=now,
                )
            ],
            total=1,
            limit=kwargs["limit"],
            offset=kwargs["offset"],
        )

    monkeypatch.setattr(workspace_api, "list_query_history", fake_list)
    monkeypatch.setattr(
        workspace_api, "delete_query_history_item", lambda owner, _id: owner == ALICE.id
    )
    monkeypatch.setattr(workspace_api, "clear_query_history", lambda _owner: 1)

    client = TestClient(app)
    app.dependency_overrides[require_user] = lambda: ALICE
    res = client.get(
        "/api/v1/workspace/history?limit=10&offset=5&q=customers&status=completed&connection_id=demo"
    )
    assert res.status_code == 200
    assert res.json()["total"] == 1
    assert seen["owner_id"] == ALICE.id
    assert seen["limit"] == 10 and seen["offset"] == 5 and seen["q"] == "customers"
    assert client.delete(f"/api/v1/workspace/history/{uuid4()}").status_code == 204
    assert client.delete("/api/v1/workspace/history").status_code == 204

    app.dependency_overrides[require_user] = lambda: BOB
    assert client.delete(f"/api/v1/workspace/history/{uuid4()}").status_code == 404
    app.dependency_overrides.pop(require_user, None)


def test_saved_query_crud_cross_user_isolation_and_revalidation(monkeypatch):
    store: dict[tuple[UUID, UUID], SavedQueryRecord] = {}
    now = datetime.now(timezone.utc)

    def _create(owner_id, req):
        if req.connection_id not in {"demo", "alice-conn"}:
            raise LookupError("Referenced connection not found")
        if req.connection_id == "alice-conn" and owner_id != ALICE.id:
            raise LookupError("Referenced connection not found")
        rec = SavedQueryRecord(
            id=str(uuid4()),
            title=req.title,
            description=req.description,
            question=req.question,
            sql_text=req.sql_text,
            connection_id=req.connection_id,
            created_at=now,
            updated_at=now,
        )
        store[(owner_id, UUID(rec.id))] = rec
        return rec

    monkeypatch.setattr(workspace_api, "create_saved_query", _create)
    monkeypatch.setattr(
        workspace_api,
        "list_saved_queries",
        lambda owner: [r for (o, _), r in store.items() if o == owner],
    )
    monkeypatch.setattr(
        workspace_api,
        "get_saved_query",
        lambda owner, qid: store.get((owner, qid)),
    )
    monkeypatch.setattr(
        workspace_api,
        "update_saved_query",
        lambda owner, qid, req: (
            store.get((owner, qid)).model_copy(update={"title": req.title})
            if (owner, qid) in store
            else None
        ),
    )
    monkeypatch.setattr(
        workspace_api,
        "delete_saved_query",
        lambda owner, qid: bool(store.pop((owner, qid), None)),
    )
    monkeypatch.setattr(workspace_api, "record_query_history", lambda **_kw: None)

    def fake_exec(owner_id, *, connection_id, sql_text, request_id):
        if "DELETE" in sql_text.upper():
            raise GuardrailRejected(
                ValidationResult(
                    request_id=request_id,
                    allowed=False,
                    policy_version="sqlite-analytics-v1",
                    dialect="sqlite",
                    violations=[
                        PolicyViolation(
                            code="FORBIDDEN_OPERATION",
                            message="Blocked",
                            policy_id="sqlite-analytics-v1",
                        )
                    ],
                    validation_latency_ms=1.0,
                )
            )
        if connection_id == "alice-conn":
            raise ConnectionNotFoundError("Connection deleted")
        return (
            ValidationResult(
                request_id=request_id,
                allowed=True,
                policy_version="sqlite-analytics-v1",
                dialect="sqlite",
                violations=[],
                validation_latency_ms=1.0,
            ),
            QueryRows(
                columns=["cnt"], rows=[[59]], returned_row_count=1, truncated=False
            ),
            3.2,
            "Chinook Demo",
        )

    monkeypatch.setattr(workspace_api, "_execute_guarded_sql", fake_exec)

    client = TestClient(app)
    app.dependency_overrides[require_user] = lambda: ALICE
    created = client.post(
        "/api/v1/workspace/saved-queries",
        json={
            "title": "Customer Count",
            "question": "How many customers?",
            "sql_text": "SELECT COUNT(*) AS cnt FROM Customer",
            "connection_id": "demo",
        },
    )
    assert created.status_code == 201
    qid = created.json()["id"]

    # Bob cannot read, update, execute, or delete Alice's saved query.
    app.dependency_overrides[require_user] = lambda: BOB
    assert client.get(f"/api/v1/workspace/saved-queries/{qid}").status_code == 404
    assert (
        client.patch(
            f"/api/v1/workspace/saved-queries/{qid}", json={"title": "Stolen"}
        ).status_code
        == 404
    )
    assert (
        client.post(f"/api/v1/workspace/saved-queries/{qid}/execute").status_code == 404
    )
    assert client.delete(f"/api/v1/workspace/saved-queries/{qid}").status_code == 404
    # Bob cannot reference Alice's connection.
    assert (
        client.post(
            "/api/v1/workspace/saved-queries",
            json={
                "title": "Sneaky",
                "question": "Test",
                "connection_id": "alice-conn",
            },
        ).status_code
        == 404
    )

    # Alice executes safely -> completed.
    app.dependency_overrides[require_user] = lambda: ALICE
    exec_ok = client.post(f"/api/v1/workspace/saved-queries/{qid}/execute")
    assert exec_ok.status_code == 200
    assert exec_ok.json()["status"] == "completed"
    assert exec_ok.json()["result"]["rows"] == [[59]]

    # Saved query with unsafe SQL MUST be re-validated and rejected.
    bad = client.post(
        "/api/v1/workspace/saved-queries",
        json={
            "title": "Unsafe",
            "question": "Delete",
            "sql_text": "DELETE FROM Customer",
            "connection_id": "demo",
        },
    ).json()["id"]
    exec_bad = client.post(f"/api/v1/workspace/saved-queries/{bad}/execute")
    assert exec_bad.status_code == 200
    assert exec_bad.json()["status"] == "rejected"
    assert exec_bad.json()["error_code"] == "FORBIDDEN_OPERATION"

    # Deleted/missing connection handled gracefully.
    stale = client.post(
        "/api/v1/workspace/saved-queries",
        json={
            "title": "Stale",
            "question": "Old PG",
            "sql_text": "SELECT 1",
            "connection_id": "alice-conn",
        },
    ).json()["id"]
    exec_stale = client.post(f"/api/v1/workspace/saved-queries/{stale}/execute")
    assert exec_stale.status_code == 200
    assert exec_stale.json()["status"] == "connection_unavailable"
    assert client.delete(f"/api/v1/workspace/saved-queries/{qid}").status_code == 204
    app.dependency_overrides.pop(require_user, None)


def test_dashboard_crud_reorder_cross_user_and_refresh(monkeypatch):
    now = datetime.now(timezone.utc)
    dash_id = str(uuid4())
    viz_id = str(uuid4())
    item_1 = DashboardItemRecord(
        id=str(uuid4()),
        dashboard_id=dash_id,
        visualization_id=viz_id,
        position=0,
        width="half",
        visualization_title="Customers KPI",
        chart_type="kpi",
        config=ChartConfig(),
        saved_query_id=str(uuid4()),
        question="Count customers",
        sql_text="SELECT COUNT(*) FROM Customer",
        connection_id="demo",
    )
    item_2 = item_1.model_copy(
        update={
            "id": str(uuid4()),
            "position": 1,
            "visualization_title": "Blocked SQL",
            "sql_text": "DELETE FROM Customer",
        }
    )
    detail = DashboardDetail(
        id=dash_id,
        title="Executive Overview",
        description="Private",
        item_count=2,
        created_at=now,
        updated_at=now,
        items=[item_1, item_2],
    )
    monkeypatch.setattr(
        workspace_api,
        "list_dashboards",
        lambda owner: (
            [
                DashboardRecord(
                    id=dash_id,
                    title=detail.title,
                    description=detail.description,
                    item_count=2,
                    created_at=now,
                    updated_at=now,
                )
            ]
            if owner == ALICE.id
            else []
        ),
    )
    monkeypatch.setattr(
        workspace_api,
        "get_dashboard_detail",
        lambda owner, did: (
            detail if owner == ALICE.id and str(did) == dash_id else None
        ),
    )
    monkeypatch.setattr(
        workspace_api,
        "create_visualization",
        lambda owner, req: (
            VisualizationRecord(
                id=viz_id,
                saved_query_id=req.saved_query_id,
                title=req.title,
                chart_type=req.chart_type,
                config=req.config,
                created_at=now,
                updated_at=now,
            )
            if owner == ALICE.id
            else (_ for _ in ()).throw(LookupError("Referenced saved query not found"))
        ),
    )
    monkeypatch.setattr(
        workspace_api,
        "reorder_dashboard_items",
        lambda owner, did, ids: (
            detail.model_copy(update={"items": list(reversed(detail.items))})
            if owner == ALICE.id
            else None
        ),
    )

    def fake_exec(owner_id, *, connection_id, sql_text, request_id):
        if "DELETE" in sql_text:
            raise GuardrailRejected(
                ValidationResult(
                    request_id=request_id,
                    allowed=False,
                    policy_version="sqlite-analytics-v1",
                    dialect="sqlite",
                    violations=[
                        PolicyViolation(
                            code="FORBIDDEN_OPERATION",
                            message="Blocked",
                            policy_id="sqlite-analytics-v1",
                        )
                    ],
                    validation_latency_ms=1.0,
                )
            )
        return (
            ValidationResult(
                request_id=request_id,
                allowed=True,
                policy_version="sqlite-analytics-v1",
                dialect="sqlite",
                violations=[],
                validation_latency_ms=1.0,
            ),
            QueryRows(
                columns=["cnt"], rows=[[59]], returned_row_count=1, truncated=False
            ),
            2.0,
            "Chinook Demo",
        )

    monkeypatch.setattr(workspace_api, "_execute_guarded_sql", fake_exec)

    client = TestClient(app)
    app.dependency_overrides[require_user] = lambda: BOB
    assert client.get(f"/api/v1/workspace/dashboards/{dash_id}").status_code == 404
    assert (
        client.post(
            "/api/v1/workspace/visualizations",
            json={
                "saved_query_id": str(uuid4()),
                "title": "Hijack",
                "chart_type": "bar",
            },
        ).status_code
        == 404
    )

    app.dependency_overrides[require_user] = lambda: ALICE
    reordered = client.patch(
        f"/api/v1/workspace/dashboards/{dash_id}/items/reorder",
        json={"item_ids": [item_2.id, item_1.id]},
    )
    assert reordered.status_code == 200
    assert reordered.json()["items"][0]["id"] == item_2.id

    refreshed = client.post(f"/api/v1/workspace/dashboards/{dash_id}/refresh")
    assert refreshed.status_code == 200
    statuses = [it["status"] for it in refreshed.json()["items"]]
    assert statuses == ["completed", "rejected"]
    app.dependency_overrides.pop(require_user, None)


def test_dashboard_item_attach_enforces_owner_isolation(monkeypatch):
    alice_dash_id = str(uuid4())
    alice_viz_id = str(uuid4())
    bob_viz_id = str(uuid4())
    now = datetime.now(timezone.utc)

    def fake_add(owner_id, dashboard_id, data):
        if owner_id != ALICE.id or str(dashboard_id) != alice_dash_id:
            raise LookupError("Dashboard not found")
        if data.visualization_id != alice_viz_id:
            raise LookupError("Referenced visualization not found")
        return DashboardDetail(
            id=alice_dash_id,
            title="Alice Dash",
            description=None,
            item_count=1,
            created_at=now,
            updated_at=now,
            items=[],
        )

    monkeypatch.setattr(workspace_api, "add_dashboard_item", fake_add)
    client = TestClient(app)

    # Bob cannot attach his visualization to Alice's dashboard.
    app.dependency_overrides[require_user] = lambda: BOB
    cross_dash = client.post(
        f"/api/v1/workspace/dashboards/{alice_dash_id}/items",
        json={"visualization_id": bob_viz_id, "width": "half"},
    )
    assert cross_dash.status_code == 404

    # Alice cannot attach Bob's visualization to her dashboard.
    app.dependency_overrides[require_user] = lambda: ALICE
    cross_viz = client.post(
        f"/api/v1/workspace/dashboards/{alice_dash_id}/items",
        json={"visualization_id": bob_viz_id, "width": "half"},
    )
    assert cross_viz.status_code == 404

    # Alice can attach her own visualization to her own dashboard.
    ok = client.post(
        f"/api/v1/workspace/dashboards/{alice_dash_id}/items",
        json={"visualization_id": alice_viz_id, "width": "half"},
    )
    assert ok.status_code == 200
    app.dependency_overrides.pop(require_user, None)


def test_agent_ask_reports_history_saved_header_explicitly(monkeypatch):
    class FakeAgent:
        async def ask(self, request):
            return AgentResponse(
                request_id="req-1",
                status="completed",
                question=request.question,
                intent="analytical_query",
                answer="59 customers",
                sql="SELECT COUNT(*) FROM Customer",
                validation=None,
                result=QueryRows(
                    columns=["cnt"], rows=[[59]], returned_row_count=1, truncated=False
                ),
                agent=AgentMetadata(retry_count=0, tool_call_count=1, trace=[]),
                metrics=AgentMetrics(total_latency_ms=10.0),
            )

    monkeypatch.setattr(agent_api, "get_agent_service", lambda: FakeAgent())
    recorded = []
    monkeypatch.setattr(
        agent_api, "record_query_history", lambda **kw: recorded.append(kw)
    )
    client = TestClient(app)
    app.dependency_overrides[require_user] = lambda: ALICE
    ok = client.post("/api/v1/agent/ask", json={"question": "How many customers?"})
    assert ok.status_code == 200
    assert ok.headers["x-history-saved"] == "true"
    assert len(recorded) == 1

    def fail_history(**_kw):
        raise ApplicationDatabaseUnavailable

    monkeypatch.setattr(agent_api, "record_query_history", fail_history)
    degraded = client.post("/api/v1/agent/ask", json={"question": "How many?"})
    assert degraded.status_code == 200
    assert degraded.headers["x-history-saved"] == "false"
    app.dependency_overrides.pop(require_user, None)
