"""Phase 11 security, encryption, SSRF, ownership, pool, and PG guardrail tests."""

from __future__ import annotations

import asyncio
import base64
import os
import socket
from datetime import datetime, timezone
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app import connection_crypto, connection_security
from app.agent_mcp import AgentMCPClient
from app.analytics_context import (
    AnalyticsContext,
    ConnectionNotFoundError,
    SchemaCache,
    resolve_analytics_context,
)
from app.api import connections as connections_api
from app.auth import AuthUser, require_user
from app.connection_pool import ConnectionPoolManager
from app.connection_store import ConnectionSummary, StoredConnectionSecret
from app.core.config import settings
from app.database_schemas import (
    ColumnInfo,
    DatabaseMetadata,
    SchemaResponse,
    TableInfo,
)
from app.main import app
from app.sql_policy import POSTGRES_POLICY_VERSION, postgres_policy_for_schema
from app.sql_validator import SqlValidator

ALICE = AuthUser(
    id=UUID("00000000-0000-0000-0000-00000000000a"), email="a@test.invalid"
)
BOB = AuthUser(id=UUID("00000000-0000-0000-0000-00000000000b"), email="b@test.invalid")


def _new_key() -> str:
    return base64.urlsafe_b64encode(os.urandom(32)).decode("ascii")


def _public_resolver(ip: str = "93.184.216.34"):
    def _resolve(_host, port, type=0):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (ip, port))]

    return _resolve


def _pg_schema(tables: list[TableInfo] | None = None) -> SchemaResponse:
    default_tables = [
        TableInfo(
            name="orders",
            column_count=3,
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
                    name="customer",
                    data_type="TEXT",
                    nullable=True,
                    is_primary_key=False,
                    default=None,
                    foreign_key=None,
                ),
                ColumnInfo(
                    name="total",
                    data_type="NUMERIC",
                    nullable=False,
                    is_primary_key=False,
                    default=None,
                    foreign_key=None,
                ),
            ],
        )
    ]
    tbls = tables if tables is not None else default_tables
    return SchemaResponse(
        database=DatabaseMetadata(
            database_type="postgresql",
            database_name="analytics",
            connection_status="connected",
            table_count=len(tbls),
        ),
        tables=tbls,
        relationships=[],
    )


# --- Encryption ---


def test_credential_encryption_roundtrip_aad_and_rotation(monkeypatch):
    key1 = _new_key()
    key2 = _new_key()
    monkeypatch.setattr(settings, "connection_encryption_key", SecretStr(key1))
    monkeypatch.setattr(settings, "connection_encryption_previous_keys", None)
    conn_id = uuid4()

    blob1, kid1 = connection_crypto.encrypt_secret(
        "s3cr3t-pass!", owner_id=ALICE.id, connection_id=conn_id, credential_version=1
    )
    blob2, _ = connection_crypto.encrypt_secret(
        "s3cr3t-pass!", owner_id=ALICE.id, connection_id=conn_id, credential_version=1
    )
    assert blob1 != blob2  # Random nonce guarantees distinct ciphertexts
    assert b"s3cr3t-pass!" not in blob1
    assert (
        connection_crypto.decrypt_secret(
            blob1,
            key_id=kid1,
            owner_id=ALICE.id,
            connection_id=conn_id,
            credential_version=1,
        )
        == "s3cr3t-pass!"
    )
    # Cross-user AAD tampering must fail closed.
    with pytest.raises(connection_crypto.DecryptionError):
        connection_crypto.decrypt_secret(
            blob1,
            key_id=kid1,
            owner_id=BOB.id,
            connection_id=conn_id,
            credential_version=1,
        )
    # Credential version mismatch must fail closed.
    with pytest.raises(connection_crypto.DecryptionError):
        connection_crypto.decrypt_secret(
            blob1,
            key_id=kid1,
            owner_id=ALICE.id,
            connection_id=conn_id,
            credential_version=2,
        )
    # Key rotation: old ciphertext decrypts via previous_keys.
    monkeypatch.setattr(settings, "connection_encryption_key", SecretStr(key2))
    monkeypatch.setattr(
        settings, "connection_encryption_previous_keys", SecretStr(key1)
    )
    assert (
        connection_crypto.decrypt_secret(
            blob1,
            key_id=kid1,
            owner_id=ALICE.id,
            connection_id=conn_id,
            credential_version=1,
        )
        == "s3cr3t-pass!"
    )


def test_invalid_or_missing_encryption_key_fails_safely(monkeypatch):
    monkeypatch.setattr(settings, "connection_encryption_key", None)
    with pytest.raises(connection_crypto.EncryptionConfigurationError):
        connection_crypto.encrypt_secret("pw", owner_id=ALICE.id, connection_id=uuid4())
    monkeypatch.setattr(
        settings, "connection_encryption_key", SecretStr("not-32-bytes")
    )
    with pytest.raises(connection_crypto.EncryptionConfigurationError):
        connection_crypto.encrypt_secret("pw", owner_id=ALICE.id, connection_id=uuid4())


# --- SSRF & Network Security ---


@pytest.mark.parametrize(
    "blocked_ip",
    [
        "127.0.0.1",
        "::1",
        "::ffff:127.0.0.1",
        "10.0.0.5",
        "172.16.0.10",
        "192.168.1.25",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
    ],
)
def test_ssrf_blocks_private_loopback_link_local_and_reserved_ips(
    monkeypatch, blocked_ip
):
    monkeypatch.setattr(settings, "connection_allow_private_networks", False)
    with pytest.raises(connection_security.ConnectionSecurityError) as exc:
        connection_security.validate_connection_target(
            db_type="postgresql",
            host="db.customer.example",
            port=5432,
            database_name="analytics",
            tls_mode="require",
            resolver=_public_resolver(blocked_ip),
        )
    assert exc.value.code == "FORBIDDEN_HOST"


def test_ssrf_blocks_metadata_app_db_and_invalid_tls_or_dialect(monkeypatch):
    monkeypatch.setattr(settings, "connection_allow_private_networks", False)
    monkeypatch.setattr(
        settings,
        "supabase_url",
        "https://projref.supabase.co",
    )
    monkeypatch.setattr(
        settings,
        "app_database_url",
        SecretStr("postgresql://user:pass@app-db.example.com:5432/postgres"),
    )
    with pytest.raises(connection_security.ConnectionSecurityError):
        connection_security.validate_connection_target(
            db_type="postgresql",
            host="metadata.google.internal",
            port=5432,
            database_name="analytics",
            resolver=_public_resolver(),
        )
    with pytest.raises(connection_security.ConnectionSecurityError):
        connection_security.validate_connection_target(
            db_type="postgresql",
            host="projref.supabase.co",
            port=5432,
            database_name="analytics",
            resolver=_public_resolver(),
        )
    with pytest.raises(connection_security.ConnectionSecurityError):
        connection_security.validate_connection_target(
            db_type="postgresql",
            host="app-db.example.com",
            port=5432,
            database_name="postgres",
            resolver=_public_resolver(),
        )
    with pytest.raises(connection_security.ConnectionSecurityError):
        connection_security.validate_connection_target(
            db_type="postgresql",
            host="db.customer.example",
            port=5432,
            database_name="analytics",
            tls_mode="disable",
            resolver=_public_resolver(),
        )
    with pytest.raises(connection_security.ConnectionSecurityError):
        connection_security.validate_connection_target(
            db_type="sqlite",
            host="db.customer.example",
            port=5432,
            database_name="analytics",
            resolver=_public_resolver(),
        )
    # Valid public host returns pinned IP for DNS-rebinding defense.
    target = connection_security.validate_connection_target(
        db_type="postgresql",
        host="db.customer.example",
        port=5432,
        database_name="analytics",
        tls_mode="verify-full",
        resolver=_public_resolver("93.184.216.34"),
    )
    assert target.resolved_ip == "93.184.216.34"
    assert target.tls_mode == "verify-full"


def test_secret_redaction_strips_passwords_and_dsns():
    raw = (
        "Failed connecting to postgresql://alice:TopSecret123@db.example.com:5432/prod "
        "password=OtherSecret"
    )
    redacted = connection_security.redact_secrets(raw, ("TopSecret123",))
    assert "TopSecret123" not in redacted
    assert "OtherSecret" not in redacted
    assert "[REDACTED]" in redacted


# --- PostgreSQL SQL Guardrails ---


def test_postgres_sql_validator_allows_safe_select_and_blocks_bypasses():
    schema = _pg_schema()
    policy = postgres_policy_for_schema(schema, allowed_schemas=("public",))
    assert policy.version == POSTGRES_POLICY_VERSION
    validator = SqlValidator(schema, policy)

    assert validator.validate(
        "SELECT id, customer, SUM(total) FROM orders GROUP BY id, customer LIMIT 10"
    ).allowed
    assert validator.validate("SELECT id FROM public.orders ORDER BY id DESC").allowed
    assert validator.validate(
        "WITH big_orders AS (SELECT id, total FROM orders WHERE total > 10) "
        "SELECT id, total FROM big_orders"
    ).allowed

    rejected = [
        ("SELECT 1; DROP TABLE orders", "MULTIPLE_STATEMENTS"),
        ("DELETE FROM orders", "FORBIDDEN_OPERATION"),
        ("DROP TABLE orders", "FORBIDDEN_OPERATION"),
        (
            "WITH gone AS (DELETE FROM orders RETURNING id) SELECT id FROM gone",
            "FORBIDDEN_OPERATION",
        ),
        (
            "WITH upd AS (UPDATE orders SET total = 0 RETURNING id) SELECT id FROM upd",
            "FORBIDDEN_OPERATION",
        ),
        ("SELECT id FROM orders FOR UPDATE", "UNSUPPORTED_SYNTAX"),
        ("SELECT id INTO temp_orders FROM orders", "UNSUPPORTED_SYNTAX"),
        ("SELECT pg_sleep(10) FROM orders", "FORBIDDEN_FUNCTION"),
        ("SELECT pg_read_file('/etc/passwd') FROM orders", "FORBIDDEN_FUNCTION"),
        (
            "SELECT set_config('search_path', 'pg_catalog', false) FROM orders",
            "FORBIDDEN_FUNCTION",
        ),
        ("SELECT nextval('orders_id_seq') FROM orders", "FORBIDDEN_FUNCTION"),
        ("SELECT * FROM pg_catalog.pg_tables", "RESTRICTED_SCHEMA"),
        ("SELECT * FROM auth.users", "RESTRICTED_SCHEMA"),
        ("SELECT * FROM datapilot_private.schema_migrations", "RESTRICTED_SCHEMA"),
        ("SELECT * FROM otherdb.public.orders", "UNSUPPORTED_SYNTAX"),
        ("SELECT missing_col FROM orders", "UNKNOWN_COLUMN"),
    ]
    for sql, expected_code in rejected:
        result = validator.validate(sql)
        assert not result.allowed, f"Expected rejection for: {sql}"
        assert result.violations[0].code == expected_code, (
            f"For {sql!r}: got {result.violations[0].code}, expected {expected_code}"
        )


def test_postgres_table_allowlist_enforced():
    secret_table = TableInfo(
        name="payroll",
        column_count=1,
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
            )
        ],
    )
    schema = _pg_schema([*_pg_schema().tables, secret_table])
    policy = postgres_policy_for_schema(
        schema, allowed_schemas=("public",), allowed_tables=("orders",)
    )
    validator = SqlValidator(schema, policy)
    assert validator.validate("SELECT id FROM orders").allowed
    res = validator.validate("SELECT id FROM payroll")
    assert not res.allowed
    assert res.violations[0].code == "RESTRICTED_TABLE"


# --- Auth, Ownership, Rotation, Deletion & Pool Lifecycle ---


@pytest.mark.real_auth
def test_connections_require_authentication():
    client = TestClient(app)
    assert client.get("/api/v1/connections").status_code == 401
    assert client.post("/api/v1/connections", json={}).status_code == 401
    assert client.post("/api/v1/connections/test", json={}).status_code == 401
    assert client.delete(f"/api/v1/connections/{uuid4()}").status_code == 401


def test_connection_crud_ownership_and_password_never_returned(monkeypatch):
    store: dict[tuple[UUID, UUID], dict] = {}
    disposed: list[tuple[UUID, UUID]] = []
    invalidated: list[tuple[UUID, UUID]] = []

    monkeypatch.setattr(settings, "connection_allow_private_networks", False)
    monkeypatch.setattr(
        connections_api,
        "validate_connection_target",
        lambda **kw: connection_security.ValidatedTarget(
            host=kw["host"],
            port=kw["port"],
            database_name=kw["database_name"],
            tls_mode=kw["tls_mode"],
            resolved_ip="93.184.216.34",
        ),
    )
    monkeypatch.setattr(
        connections_api.pool_manager,
        "dispose_connection",
        lambda owner, cid: disposed.append((owner, cid)) or 1,
    )
    monkeypatch.setattr(
        connections_api.schema_cache,
        "invalidate",
        lambda owner, cid: invalidated.append((owner, cid)),
    )

    def _summary(row) -> ConnectionSummary:
        return ConnectionSummary(
            id=str(row["id"]),
            name=row["name"],
            db_type="postgresql",
            host=row["host"],
            port=row["port"],
            database_name=row["database_name"],
            username=row["username"],
            tls_mode=row["tls_mode"],
            allowed_schemas=row["allowed_schemas"],
            allowed_tables=row["allowed_tables"],
            credential_version=row["credential_version"],
            last_status=row["last_status"],
            last_tested_at=row["last_tested_at"],
            created_at=row["created_at"],
            updated_at=row["updated_at"],
        )

    def _create(owner_id, req):
        cid = uuid4()
        now = datetime.now(timezone.utc)
        row = {
            "id": cid,
            "owner_id": owner_id,
            "name": req.name,
            "host": req.host,
            "port": req.port,
            "database_name": req.database_name,
            "username": req.username,
            "password": req.password,
            "tls_mode": req.tls_mode,
            "allowed_schemas": req.allowed_schemas,
            "allowed_tables": req.allowed_tables,
            "credential_version": 1,
            "last_status": "untested",
            "last_tested_at": None,
            "created_at": now,
            "updated_at": now,
        }
        store[(owner_id, cid)] = row
        return _summary(row)

    monkeypatch.setattr(connections_api, "create_connection", _create)
    monkeypatch.setattr(
        connections_api,
        "list_connections",
        lambda owner_id: [_summary(r) for (o, _), r in store.items() if o == owner_id],
    )
    monkeypatch.setattr(
        connections_api,
        "get_connection_summary",
        lambda owner_id, cid: (
            _summary(store[(owner_id, cid)]) if (owner_id, cid) in store else None
        ),
    )

    def _update(owner_id, cid, req):
        row = store.get((owner_id, cid))
        if not row:
            return None
        if req.name is not None:
            row["name"] = req.name
        if req.password:
            row["password"] = req.password
            row["credential_version"] += 1
        return _summary(row)

    monkeypatch.setattr(connections_api, "update_connection", _update)
    monkeypatch.setattr(
        connections_api,
        "delete_connection",
        lambda owner_id, cid: bool(store.pop((owner_id, cid), None)),
    )

    client = TestClient(app)
    app.dependency_overrides[require_user] = lambda: ALICE
    created = client.post(
        "/api/v1/connections",
        json={
            "name": "Alice Warehouse",
            "db_type": "postgresql",
            "host": "db.alice.example",
            "port": 5432,
            "database_name": "sales",
            "username": "ro_user",
            "password": "AliceSecretPassword!",
            "tls_mode": "require",
            "allowed_schemas": ["public"],
            "allowed_tables": ["orders"],
        },
    )
    assert created.status_code == 201
    assert "AliceSecretPassword!" not in created.text
    assert "password" not in created.json()
    alice_conn_id = created.json()["id"]

    # Bob cannot read, update, or delete Alice's connection.
    app.dependency_overrides[require_user] = lambda: BOB
    assert client.get(f"/api/v1/connections/{alice_conn_id}").status_code == 404
    assert (
        client.patch(
            f"/api/v1/connections/{alice_conn_id}", json={"name": "Hijacked"}
        ).status_code
        == 404
    )
    assert client.delete(f"/api/v1/connections/{alice_conn_id}").status_code == 404
    bob_list = client.get("/api/v1/connections").json()
    assert all(item["id"] != alice_conn_id for item in bob_list)

    # Alice rotates password -> version bumps, pool disposed, schema cache invalidated.
    app.dependency_overrides[require_user] = lambda: ALICE
    updated = client.patch(
        f"/api/v1/connections/{alice_conn_id}",
        json={"password": "NewAliceSecretPassword!"},
    )
    assert updated.status_code == 200
    assert updated.json()["credential_version"] == 2
    assert "NewAliceSecretPassword!" not in updated.text
    assert (ALICE.id, UUID(alice_conn_id)) in disposed
    assert (ALICE.id, UUID(alice_conn_id)) in invalidated

    # Demo connection cannot be modified or deleted.
    assert (
        client.patch("/api/v1/connections/demo", json={"name": "X"}).status_code == 400
    )
    assert client.delete("/api/v1/connections/demo").status_code == 400

    # Delete removes connection and prevents reuse.
    assert client.delete(f"/api/v1/connections/{alice_conn_id}").status_code == 204
    assert client.get(f"/api/v1/connections/{alice_conn_id}").status_code == 404
    app.dependency_overrides.pop(require_user, None)


def test_schema_cache_and_context_isolation():
    cache = SchemaCache(ttl_seconds=60)
    cid = str(uuid4())
    schema_a = _pg_schema()
    schema_b = _pg_schema([])
    cache.set((str(ALICE.id), cid, 1), schema_a)
    cache.set((str(BOB.id), cid, 1), schema_b)
    assert len(cache.get((str(ALICE.id), cid, 1)).tables) == 1
    assert len(cache.get((str(BOB.id), cid, 1)).tables) == 0
    assert cache.get((str(ALICE.id), cid, 2)) is None
    cache.invalidate(ALICE.id, UUID(cid))
    assert cache.get((str(ALICE.id), cid, 1)) is None
    assert cache.get((str(BOB.id), cid, 1)) is not None


def test_resolve_context_denies_other_users_connection(monkeypatch):
    conn_id = uuid4()
    monkeypatch.setattr(
        "app.analytics_context.get_connection_with_secret",
        lambda owner, cid: (
            StoredConnectionSecret(
                id=conn_id,
                owner_id=ALICE.id,
                name="Alice PG",
                db_type="postgresql",
                host="db.alice.example",
                port=5432,
                database_name="sales",
                username="ro",
                password="secret",
                tls_mode="require",
                allowed_schemas=("public",),
                allowed_tables=(),
                credential_version=1,
            )
            if owner == ALICE.id and cid == conn_id
            else None
        ),
    )
    alice_ctx = resolve_analytics_context(ALICE.id, str(conn_id))
    assert isinstance(alice_ctx, AnalyticsContext)
    assert alice_ctx.dialect == "postgresql"
    assert not hasattr(alice_ctx, "password")
    with pytest.raises(ConnectionNotFoundError):
        resolve_analytics_context(BOB.id, str(conn_id))


def test_pool_manager_bounds_and_disposes(monkeypatch):
    disposed = []

    class FakeEngine:
        def __init__(self, label):
            self.label = label

        def dispose(self):
            disposed.append(self.label)

    manager = ConnectionPoolManager()
    monkeypatch.setattr(settings, "connection_pool_max_sources", 2)
    monkeypatch.setattr(
        "app.connection_pool.validate_connection_target",
        lambda **kw: connection_security.ValidatedTarget(
            host=kw["host"],
            port=kw["port"],
            database_name=kw["database_name"],
            tls_mode=kw["tls_mode"],
            resolved_ip="93.184.216.34",
        ),
    )
    counter = {"n": 0}

    def fake_build(**_kw):
        counter["n"] += 1
        return FakeEngine(counter["n"])

    monkeypatch.setattr(manager, "build_engine", fake_build)
    c1, c2, c3 = uuid4(), uuid4(), uuid4()
    e1 = manager.get_engine(
        owner_id=ALICE.id,
        connection_id=c1,
        credential_version=1,
        db_type="postgresql",
        host="a.example.com",
        port=5432,
        database_name="d1",
        username="u",
        password="p",
        tls_mode="require",
    )
    assert (
        manager.get_engine(
            owner_id=ALICE.id,
            connection_id=c1,
            credential_version=1,
            db_type="postgresql",
            host="a.example.com",
            port=5432,
            database_name="d1",
            username="u",
            password="p",
            tls_mode="require",
        )
        is e1
    )
    manager.get_engine(
        owner_id=BOB.id,
        connection_id=c2,
        credential_version=1,
        db_type="postgresql",
        host="b.example.com",
        port=5432,
        database_name="d2",
        username="u",
        password="p",
        tls_mode="require",
    )
    assert manager.active_pool_count() == 2
    # Adding 3rd evicts oldest pool and disposes it.
    manager.get_engine(
        owner_id=ALICE.id,
        connection_id=c3,
        credential_version=1,
        db_type="postgresql",
        host="c.example.com",
        port=5432,
        database_name="d3",
        username="u",
        password="p",
        tls_mode="require",
    )
    assert manager.active_pool_count() == 2
    assert 1 in disposed
    # Rotating credential version for c2 disposes old version.
    manager.get_engine(
        owner_id=BOB.id,
        connection_id=c2,
        credential_version=2,
        db_type="postgresql",
        host="b.example.com",
        port=5432,
        database_name="d2",
        username="u",
        password="p2",
        tls_mode="require",
    )
    assert 2 in disposed
    manager.dispose_all()
    assert manager.active_pool_count() == 0


def test_agent_mcp_client_passes_only_opaque_identifiers(monkeypatch):
    captured = {}

    class FakeClient:
        def __init__(self, params, **_kw):
            captured["env"] = dict(params.env or {})

        async def __aenter__(self):
            raise RuntimeError("stop-after-capture")

        async def __aexit__(self, *_args):
            return None

    monkeypatch.setattr("app.agent_mcp.Client", FakeClient)
    cid = str(uuid4())
    mcp_client = AgentMCPClient(
        connection_id=cid, owner_id=str(ALICE.id), transport="stdio"
    )

    async def run():
        with pytest.raises(RuntimeError, match="stop-after-capture"):
            async with mcp_client:
                pass

    asyncio.run(run())
    assert captured["env"]["DATAPILOT_CONNECTION_ID"] == cid
    assert captured["env"]["DATAPILOT_OWNER_ID"] == str(ALICE.id)
    assert "DATAPILOT_DB_PASSWORD" not in captured["env"]


def test_inprocess_mcp_concurrent_user_isolation():
    from app.mcp_server import server

    async def worker(conn_id: str, owner_id: str):
        with server.connection_scope(conn_id, owner_id):
            await asyncio.sleep(0.02)
            return server._request_connection_var.get()

    async def run():
        cid_a, cid_b = str(uuid4()), str(uuid4())
        res_a, res_b = await asyncio.gather(
            worker(cid_a, str(ALICE.id)),
            worker(cid_b, str(BOB.id)),
        )
        assert res_a == (cid_a, str(ALICE.id))
        assert res_b == (cid_b, str(BOB.id))
        # Scope must be cleanly reset outside the context manager.
        assert server._request_connection_var.get() is None

    asyncio.run(run())


def test_pg_validator_allows_date_trunc_and_compound_boolean_predicates():
    from sqlglot import exp

    from app.sql_validator import _is_safe_date_unit

    schema = _pg_schema()
    policy = postgres_policy_for_schema(
        schema, allowed_schemas=("public",), allowed_tables=("orders",), config=settings
    )
    validator = SqlValidator(schema, policy)
    assert validator.validate(
        "SELECT DATE_TRUNC('month', id::text::timestamp) FROM orders "
        "WHERE customer = 'a' AND total > 10 OR total < 0"
    ).allowed
    assert validator.validate(
        "SELECT EXTRACT(MONTH FROM id::text::timestamp) FROM orders"
    ).allowed
    assert not validator.validate("SELECT pg_sleep(5)").allowed
    assert not validator.validate(
        "SELECT DATE_TRUNC('bogus_unit', id::text::timestamp) FROM orders"
    ).allowed
    assert not validator.validate(
        "SELECT DATE_TRUNC('epoch', id::text::timestamp) FROM orders"
    ).allowed
    assert not validator.validate(
        "SELECT EXTRACT(EPOCH FROM id::text::timestamp) FROM orders"
    ).allowed

    # Ensure Anonymous("AND"/"OR") and Xor cannot bypass function allowlisting.
    anon_and = exp.Anonymous(this="AND", expressions=[exp.Literal.number(1)])
    anon_or = exp.Anonymous(this="OR", expressions=[exp.Literal.number(1)])
    xor_node = exp.Xor(this=exp.true(), expression=exp.false())
    assert not isinstance(anon_and, (exp.And, exp.Or))
    assert not isinstance(anon_or, (exp.And, exp.Or))
    assert not isinstance(xor_node, (exp.And, exp.Or))
    assert "AND" not in policy.supported_functions
    assert "OR" not in policy.supported_functions

    # Ensure _is_safe_date_unit rejects Var outside the unit/this slot.
    standalone_var = exp.Var(this="MONTH")
    assert not _is_safe_date_unit(standalone_var)
    wrong_arg = exp.TimestampTrunc(
        this=exp.Column(this=exp.to_identifier("created_at")),
        unit=exp.Var(this="MONTH"),
        zone=exp.Var(this="DAY"),
    )
    assert _is_safe_date_unit(wrong_arg.args["unit"])
    assert not _is_safe_date_unit(wrong_arg.args["zone"])
    extract_wrong_slot = exp.Extract(
        this=exp.Var(this="MONTH"),
        expression=exp.Var(this="DAY"),
    )
    assert _is_safe_date_unit(extract_wrong_slot.args["this"])
    assert not _is_safe_date_unit(extract_wrong_slot.args["expression"])
