"""Phase 13 adversarial SQL security, body-limit, metrics, and perf regression tests."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.database_schemas import ColumnInfo, DatabaseMetadata, SchemaResponse, TableInfo
from app.main import app
from app.sql_policy import postgres_policy_for_schema
from app.sql_validator import SqlValidator


def _pg_schema() -> SchemaResponse:
    return SchemaResponse(
        database=DatabaseMetadata(
            database_type="postgresql",
            database_name="analytics",
            connection_status="connected",
            table_count=1,
        ),
        tables=[
            TableInfo(
                name="orders",
                column_count=2,
                row_count=None,
                primary_key=["id"],
                foreign_keys=[],
                columns=[
                    ColumnInfo(
                        name="id",
                        data_type="INTEGER",
                        nullable=False,
                        is_primary_key=True,
                        default=None,
                        foreign_key=None,
                    ),
                    ColumnInfo(
                        name="amount",
                        data_type="NUMERIC",
                        nullable=False,
                        is_primary_key=False,
                        default=None,
                        foreign_key=None,
                    ),
                ],
            )
        ],
        relationships=[],
    )


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT/*x*/id FROM orders; DROP TABLE orders",
        "SELECT -- comment\n pg_sleep(5) FROM orders",
        'SELECT "pg_sleep"(5) FROM orders',
        "SELECT id FROM orders UNION ALL SELECT pg_sleep(5)",
        "SELECT coalesce(pg_sleep(5), 1) FROM orders",
        'SELECT * FROM "PG_CATALOG"."pg_tables"',
        "SELECT * FROM PG_CATALOG.pg_tables",
        "SELECT * FROM information_schema.columns",
        "SELECT * FROM auth.users",
        "SELECT * FROM storage.objects",
        "SELECT * FROM vault.secrets",
        "WITH d AS (DELETE FROM orders RETURNING id) SELECT id FROM d",
        "WITH u AS (UPDATE orders SET amount = 0 RETURNING id) SELECT id FROM u",
        "WITH i AS (INSERT INTO orders VALUES (9, 9) RETURNING id) SELECT id FROM i",
        "SELECT id FROM orders FOR SHARE",
        "SELECT id FROM orders FOR UPDATE",
        "SELECT id INTO leaked FROM orders",
        "TRUNCATE TABLE orders",
        "COPY orders TO '/tmp/out.csv'",
        "SELECT dblink('host=evil', 'SELECT 1')",
        "SELECT lo_import('/etc/passwd')",
        "SELECT query_to_xml('SELECT 1', true, true, '')",
        "SELECT current_setting('config_file')",
    ],
)
def test_adversarial_postgres_sql_rejected(sql: str):
    schema = _pg_schema()
    policy = postgres_policy_for_schema(schema, allowed_schemas=("public",))
    result = SqlValidator(schema, policy).validate(sql)
    assert not result.allowed, f"Adversarial SQL was unexpectedly allowed: {sql}"


def test_direct_fastapi_rejects_oversized_connection_and_workspace_bodies():
    client = TestClient(app)
    huge = "x" * (max(settings.sql_max_length, settings.question_max_length) * 8 + 2048)
    for path in ("/api/v1/connections", "/api/v1/workspace/saved-queries"):
        res = client.post(
            path, content=huge, headers={"Content-Type": "application/json"}
        )
        assert res.status_code == 413, f"Expected 413 for {path}, got {res.status_code}"


def test_metrics_endpoint_respects_bearer_token_and_avoids_secrets(monkeypatch):
    from pydantic import SecretStr

    monkeypatch.setattr(settings, "observability_enabled", True)
    monkeypatch.setattr(settings, "metrics_bearer_token", SecretStr("test-metrics-tok"))
    client = TestClient(app)
    assert client.get("/metrics").status_code == 403
    assert (
        client.get("/metrics", headers={"Authorization": "Bearer wrong"}).status_code
        == 403
    )
    ok = client.get("/metrics", headers={"Authorization": "Bearer test-metrics-tok"})
    assert ok.status_code == 200
    body = ok.text
    for family in (
        "datapilot_api_requests_total",
        "datapilot_sql_rejections_total",
        "datapilot_connection_tests_total",
    ):
        assert family in body
    assert "test-metrics-tok" not in body
