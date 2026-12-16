from pathlib import Path

import pytest
from sqlalchemy import Engine, text

from app.core.config import Settings
from app.database import create_database_engine
from app.schema_service import SchemaService
from app.sql_policy import SqlPolicy, policy_for_schema
from app.sql_validator import SqlValidator


@pytest.fixture
def schema(tmp_path: Path):
    path = tmp_path / "guardrails.sqlite"
    path.touch()
    engine: Engine = create_database_engine(f"sqlite:///{path.as_posix()}")
    with engine.begin() as connection:
        connection.execute(
            text('CREATE TABLE "parent" (id INTEGER, name TEXT, secret TEXT)')
        )
        connection.execute(text('CREATE TABLE "child" (id INTEGER, parent_id INTEGER)'))
        connection.execute(text('CREATE TABLE "hidden" (id INTEGER)'))
    result = SchemaService(engine).schema()
    engine.dispose()
    return result


def code(validator: SqlValidator, sql: str) -> str | None:
    result = validator.validate(sql)
    return None if result.allowed else result.violations[0].code


def approved_policy(schema) -> SqlPolicy:
    return SqlPolicy(
        allowed_tables=frozenset(table.name.casefold() for table in schema.tables)
    )


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT name FROM parent",
        "SeLeCt name FROM parent -- comment",
        'SELECT "name" FROM "parent" WHERE name = \'DELETE\'',
        "SELECT COUNT(*) FROM parent",
        "SELECT p.name, COUNT(c.id) FROM parent p JOIN child c "
        "ON p.id = c.parent_id GROUP BY p.name HAVING COUNT(c.id)>0 ORDER BY p.name",
        "SELECT name FROM parent WHERE id IN (SELECT parent_id FROM child)",
        "WITH c AS (SELECT name FROM parent) SELECT name FROM c",
        "SELECT name FROM parent UNION ALL SELECT name FROM parent",
        "SELECT name FROM parent WHERE EXISTS "
        "(SELECT 1 FROM child WHERE child.parent_id = parent.id)",
    ],
)
def test_supported_analytics(schema, sql):
    assert code(SqlValidator(schema, approved_policy(schema)), sql) is None


@pytest.mark.parametrize(
    ("sql", "expected"),
    [
        ("", "INVALID_SQL"),
        ("SELECT FROM parent", "INVALID_SQL"),
        ("SELECT name FROM parent; DROP TABLE parent", "MULTIPLE_STATEMENTS"),
        ("INSERT INTO parent (id) VALUES (3)", "FORBIDDEN_OPERATION"),
        ("UPDATE parent SET name='x'", "FORBIDDEN_OPERATION"),
        ("DELETE FROM parent", "FORBIDDEN_OPERATION"),
        ("DROP TABLE parent", "FORBIDDEN_OPERATION"),
        ("ALTER TABLE parent ADD COLUMN x INT", "FORBIDDEN_OPERATION"),
        ("CREATE TABLE new_table (id INT)", "FORBIDDEN_OPERATION"),
        ("PRAGMA user_version", "FORBIDDEN_OPERATION"),
        ("ATTACH DATABASE 'x' AS other", "FORBIDDEN_OPERATION"),
        ("DETACH DATABASE other", "FORBIDDEN_OPERATION"),
        ("SELECT load_extension('x')", "FORBIDDEN_FUNCTION"),
        ("SELECT random()", "FORBIDDEN_FUNCTION"),
        ("SELECT name FROM nonexistent", "UNKNOWN_TABLE"),
        ("SELECT missing FROM parent", "UNKNOWN_COLUMN"),
        (
            "SELECT id FROM parent JOIN child ON parent.id=child.parent_id",
            "AMBIGUOUS_COLUMN",
        ),
        ("SELECT name FROM main.parent", "UNSUPPORTED_SYNTAX"),
    ],
)
def test_rejected_sql(schema, sql, expected):
    assert code(SqlValidator(schema, approved_policy(schema)), sql) == expected


def test_default_policy_denies_unapproved_tables(schema):
    config = Settings(_env_file=None, SQL_ALLOWED_TABLES="")
    policy = policy_for_schema(schema, config)
    assert (
        code(SqlValidator(schema, policy), "SELECT name FROM parent")
        == "RESTRICTED_TABLE"
    )


def test_ast_complexity_budget(schema):
    policy = SqlPolicy(allowed_tables=frozenset({"parent"}), max_ast_nodes=10)
    sql = "SELECT id FROM parent WHERE id IN (1,2,3,4,5,6,7,8,9,10)"
    assert code(SqlValidator(schema, policy), sql) == "QUERY_TOO_COMPLEX"


def test_access_policy_applies_in_nested_scopes_and_wildcards(schema):
    policy = SqlPolicy(
        allowed_tables=frozenset({"parent", "child"}),
        denied_tables=frozenset({"hidden"}),
        denied_columns=frozenset({"parent.secret"}),
    )
    validator = SqlValidator(schema, policy)
    assert code(validator, "SELECT id FROM hidden") == "RESTRICTED_TABLE"
    assert code(validator, "SELECT * FROM parent") == "RESTRICTED_COLUMN"
    assert (
        code(validator, "SELECT name FROM parent WHERE secret='x'")
        == "RESTRICTED_COLUMN"
    )
    assert (
        code(
            validator,
            "SELECT name FROM parent WHERE EXISTS "
            "(SELECT 1 FROM child WHERE child.parent_id=parent.secret)",
        )
        == "RESTRICTED_COLUMN"
    )
    assert (
        code(validator, "WITH c AS (SELECT secret FROM parent) SELECT secret FROM c")
        == "RESTRICTED_COLUMN"
    )
    assert code(validator, "SELECT id FROM parent") is None


@pytest.mark.parametrize(
    "sql",
    [
        "SELECT p.name FROM parent p JOIN child c ON p.secret=c.parent_id",
        "SELECT COUNT(*) FROM parent GROUP BY secret",
        "SELECT id FROM parent ORDER BY secret",
        "SELECT COUNT(*) FROM parent GROUP BY id HAVING MAX(secret)='x'",
        "SELECT p.* FROM parent p",
        "SELECT name FROM parent WHERE id IN (SELECT id FROM hidden)",
    ],
)
def test_restrictions_cover_query_clauses(schema, sql):
    policy = SqlPolicy(
        allowed_tables=frozenset({"parent", "child"}),
        denied_columns=frozenset({"parent.secret"}),
    )
    assert code(SqlValidator(schema, policy), sql) in {
        "RESTRICTED_COLUMN",
        "RESTRICTED_TABLE",
    }


def test_sqlite_internal_tables_are_not_approved(schema):
    policy = SqlPolicy(allowed_tables=frozenset({"parent", "sqlite_master"}))
    assert (
        code(SqlValidator(schema, policy), "SELECT name FROM sqlite_master")
        == "UNKNOWN_TABLE"
    )


def test_allowed_column_list_is_enforced(schema):
    policy = SqlPolicy(
        allowed_tables=frozenset({"parent"}),
        allowed_columns=frozenset({"parent.name"}),
    )
    validator = SqlValidator(schema, policy)
    assert code(validator, "SELECT name FROM parent") is None
    assert code(validator, "SELECT id FROM parent") == "RESTRICTED_COLUMN"
