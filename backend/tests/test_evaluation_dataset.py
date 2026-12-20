"""Check the versioned Chinook benchmark and its independent reference rows."""

import json
import sqlite3
from collections import Counter
from pathlib import Path

import pytest

from evaluation.build_dataset import DATABASE, OUTPUT, specifications


def test_dataset_structure():
    dataset = json.loads(OUTPUT.read_text(encoding="utf-8"))
    cases = dataset["cases"]
    assert dataset["version"] == 1
    assert len(cases) >= 100
    assert len({case["id"] for case in cases}) == len(cases)
    assert len({case["question"] for case in cases}) == len(cases)
    assert Counter(case["category"] for case in cases) == Counter(
        case["category"] for case in specifications()
    )
    assert all(case["difficulty"] in {"easy", "medium", "hard"} for case in cases)
    assert all(case["expected_status"] for case in cases)
    for case in cases:
        if case["expected_status"] == "completed":
            assert case["reference_sql"]
            assert "reference_rows" in case
            assert "reference_columns" in case


@pytest.mark.skipif(not DATABASE.exists(), reason="Chinook database not installed")
def test_reference_results_match_independent_sqlite_execution():
    cases = json.loads(OUTPUT.read_text(encoding="utf-8"))["cases"]
    before = Path(DATABASE).read_bytes()
    with sqlite3.connect(f"file:{DATABASE.as_posix()}?mode=ro", uri=True) as connection:
        connection.execute("PRAGMA query_only=ON")
        for case in cases:
            if case["reference_sql"]:
                cursor = connection.execute(case["reference_sql"])
                assert case["reference_columns"] == [
                    item[0] for item in cursor.description
                ]
                assert case["reference_rows"] == [
                    list(row) for row in cursor.fetchall()
                ]
    assert Path(DATABASE).read_bytes() == before
