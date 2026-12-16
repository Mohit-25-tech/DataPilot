from sqlalchemy import create_engine, text

from app.llm import GenerationFailure
from app.schema_context import build_schema_context
from app.schema_service import SchemaService


def test_dynamic_schema_context_is_deterministic_and_minimal():
    engine = create_engine("sqlite:///:memory:")
    with engine.begin() as connection:
        connection.execute(
            text("CREATE TABLE parent (id INTEGER PRIMARY KEY, name TEXT NOT NULL)")
        )
        connection.execute(
            text(
                "CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER, "
                "FOREIGN KEY(parent_id) REFERENCES parent(id))"
            )
        )
        connection.execute(text("INSERT INTO parent (name) VALUES ('private row')"))

    schema = SchemaService(engine).schema()
    first = build_schema_context(schema)
    second = build_schema_context(schema)
    assert first == second
    assert first.dialect == "sqlite"
    assert 'Table "parent"' in first.text
    assert 'Table "child"' in first.text
    assert '"id" "INTEGER" PRIMARY KEY' in first.text
    assert '"name" "TEXT" NOT NULL' in first.text
    assert '"child"."parent_id" -> "parent"."id"' in first.text
    assert "private row" not in first.text
    assert "sqlite://" not in first.text


def test_empty_schema_is_reported():
    schema = SchemaService(create_engine("sqlite:///:memory:")).schema()
    try:
        build_schema_context(schema)
    except GenerationFailure as exc:
        assert exc.category == "empty_schema"
    else:
        raise AssertionError("Expected an empty-schema error")
