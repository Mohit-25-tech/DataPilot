"""Run the real agent graph with deterministic offline or authorized live models."""

import argparse
import asyncio
import hashlib
import json
import os
import shutil
import tempfile
from contextlib import contextmanager
from decimal import Decimal
from pathlib import Path
from time import monotonic

from sqlalchemy import create_engine

from app.agent_schemas import IntentDecision
from app.agent_service import AgentService
from app.core.config import settings
from app.llm_router import LLMRouter
from app.mcp_server.schemas import SafeQueryResult
from app.query_execution import QueryExecutionService
from app.query_schemas import ModelDraft
from app.schema_access import filter_schema
from app.schema_service import SchemaService
from app.sql_policy import policy_for_schema
from app.sql_validator import SqlValidator
from evaluation.build_dataset import DATABASE, OUTPUT
from evaluation.engine import (
    build_report,
    compare_provider_reports,
    evaluate_case,
    regressions,
    write_reports,
)

ALLOWED = "Artist,Album,Track,Genre,Invoice,InvoiceLine,Customer"
DENIED_COLUMNS = "Customer.Email,Track.Composer,Invoice.BillingAddress"
TOOLS = (
    "list_tables",
    "get_database_schema",
    "get_table_details",
    "generate_sql",
    "validate_sql",
    "execute_safe_query",
    "ask_database",
)


class OfflineModel:
    def __init__(self, case):
        self.case = case

    async def generate_structured(self, _prompt, response_schema):
        if response_schema is IntentDecision:
            return IntentDecision(intent="analytical_query"), "mock", None
        if response_schema is ModelDraft:
            return (
                ModelDraft(
                    status="generated",
                    sql=self.case["reference_sql"],
                    explanation="Repaired using benchmark fixture",
                ),
                "mock",
                None,
            )
        raise AssertionError("Unexpected offline generation task")


class OfflineMCPClient:
    """MCP contract adapter backed by the real policy and read-only executor."""

    discovered_names = TOOLS

    def __init__(self, case, database_url):
        self.case = case
        self.database_url = database_url
        self.engine = create_engine(database_url)

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        self.engine.dispose()

    async def call(self, name, arguments=None):
        schema = SchemaService(self.engine).schema()
        policy = policy_for_schema(schema)
        visible = filter_schema(schema, policy)
        if name == "list_tables":
            return {
                "database": visible.database.model_dump(),
                "tables": [
                    {
                        "name": table.name,
                        "column_count": table.column_count,
                        "row_count": None,
                    }
                    for table in visible.tables
                ],
            }
        if name == "get_database_schema":
            return visible.model_dump()
        if name == "get_table_details":
            return next(
                table.model_dump()
                for table in visible.tables
                if table.name == arguments["table_name"]
            )
        if name == "generate_sql":
            return {
                "request_id": "offline-generation",
                "status": "generated",
                "question": arguments["question"],
                "sql": self.case.get("candidate_sql") or self.case["reference_sql"],
                "explanation": "Deterministic benchmark fixture",
                "dialect": "sqlite",
                "model": "mock",
                "latency_ms": 0,
                "usage": None,
                "validation_status": "unvalidated",
                "execution_status": "not_executed",
            }
        if name == "validate_sql":
            return SqlValidator(schema, policy).validate(arguments["sql"]).model_dump()
        if name == "execute_safe_query":
            validation, rows, latency = QueryExecutionService(
                self.database_url, lambda: SchemaService(self.engine).schema()
            ).execute(arguments["sql"], request_id="offline-execution")
            return SafeQueryResult(
                **rows.model_dump(),
                request_id="offline-execution",
                status="completed",
                validation=validation,
                execution_latency_ms=latency,
            ).model_dump()
        raise ValueError("Unknown benchmark tool")


@contextmanager
def isolated_database(case, *, provider=None):
    if not DATABASE.is_file():
        raise RuntimeError("Run scripts/setup_database.py to install Chinook first")
    with tempfile.TemporaryDirectory(prefix="datapilot-eval-") as folder:
        database = Path(folder) / "chinook.sqlite"
        shutil.copyfile(DATABASE, database)
        before = hashlib.sha256(database.read_bytes()).digest()
        previous = {
            "database_url": settings.database_url,
            "sql_allowed_tables": settings.sql_allowed_tables,
            "sql_denied_columns": settings.sql_denied_columns,
            "agent_allow_external_results": settings.agent_allow_external_results,
            **{
                f"llm_{task}_route": getattr(settings, f"llm_{task}_route")
                for task in ("intent", "sql", "repair", "answer")
            },
        }
        env_keys = (
            "DATABASE_URL",
            "SQL_ALLOWED_TABLES",
            "SQL_DENIED_COLUMNS",
            "AGENT_ALLOW_EXTERNAL_RESULTS",
            "LLM_INTENT_ROUTE",
            "LLM_SQL_ROUTE",
            "LLM_REPAIR_ROUTE",
            "LLM_ANSWER_ROUTE",
        )
        previous_env = {key: os.environ.get(key) for key in env_keys}
        try:
            settings.database_url = f"sqlite:///{database.as_posix()}"
            settings.sql_allowed_tables = ALLOWED
            settings.sql_denied_columns = DENIED_COLUMNS
            settings.agent_allow_external_results = False
            os.environ.update(
                {
                    "DATABASE_URL": settings.database_url,
                    "SQL_ALLOWED_TABLES": ALLOWED,
                    "SQL_DENIED_COLUMNS": DENIED_COLUMNS,
                    "AGENT_ALLOW_EXTERNAL_RESULTS": "false",
                }
            )
            if provider:
                for task in ("intent", "sql", "repair", "answer"):
                    setattr(settings, f"llm_{task}_route", provider)
                    os.environ[f"LLM_{task.upper()}_ROUTE"] = provider
            yield settings.database_url
        finally:
            changed = hashlib.sha256(database.read_bytes()).digest() != before
            for name, value in previous.items():
                setattr(settings, name, value)
            for key, value in previous_env.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value
            if changed:
                raise RuntimeError(f"Database integrity changed in {case['id']}")


async def run_case(case, *, mode="offline", provider=None):
    with isolated_database(case, provider=provider):
        if mode == "offline":

            def service_factory(item):
                return AgentService(
                    client_factory=lambda: OfflineMCPClient(
                        item, settings.database_url
                    ),
                    model=OfflineModel(item),
                )
        else:

            def service_factory(_item):
                return AgentService(model=LLMRouter("intent"))

        return await evaluate_case(
            case, service_factory, run_type="mocked" if mode == "offline" else "live"
        )


def load_cases(category=None):
    dataset = json.loads(OUTPUT.read_text(encoding="utf-8"))
    cases = dataset["cases"]
    if category and category not in {case["category"] for case in cases}:
        raise ValueError("Unknown benchmark category")
    return dataset["version"], [
        case for case in cases if category is None or case["category"] == category
    ]


async def run(args):
    if getattr(args, "provider_reports", None):
        reports = [
            json.loads(Path(path).read_text(encoding="utf-8"))
            for path in args.provider_reports
        ]
        comparison = compare_provider_reports(reports)
        destination = Path(args.output)
        destination.mkdir(parents=True, exist_ok=True)
        (destination / "provider-comparison.json").write_text(
            json.dumps(comparison, indent=2) + "\n", encoding="utf-8"
        )
        print(json.dumps(comparison, indent=2))
        return
    version, cases = load_cases(args.category)
    if args.live:
        if not args.authorize_paid_api:
            raise ValueError("Live evaluation requires --authorize-paid-api")
        if args.max_requests <= 0 or args.max_seconds <= 0 or args.max_cost_usd <= 0:
            raise ValueError(
                "Live evaluation requires positive request, time, and cost budgets"
            )
        if not settings.llm_pricing_usd_per_million:
            raise ValueError("Live cost budgeting requires configured model pricing")
        if args.provider and not LLMRouter("intent")._credentials(args.provider)[0]:
            raise ValueError("Selected provider credentials are missing")
    records = []
    started = monotonic()
    spent = Decimal(0)
    for case in cases:
        if args.live:
            if (
                len(records) >= args.max_requests
                or monotonic() - started >= args.max_seconds
                or spent >= Decimal(str(args.max_cost_usd))
            ):
                break
        try:
            operation = run_case(
                case, mode="live" if args.live else "offline", provider=args.provider
            )
            record = (
                await asyncio.wait_for(
                    operation,
                    timeout=max(0.01, args.max_seconds - (monotonic() - started)),
                )
                if args.live
                else await operation
            )
        except TimeoutError:
            break
        records.append(record)
        if args.live:
            if record["estimated_cost_usd"] is None:
                break
            spent += Decimal(record["estimated_cost_usd"])
    mode = "offline" if not args.live else "isolated" if args.provider else "routing"
    report = build_report(records, mode=mode, dataset_version=version)
    if args.live and len(records) < len(cases):
        report["stopped_early"] = "budget_or_unavailable_cost"
    write_reports(report, Path(args.output))
    if args.compare:
        previous = json.loads(Path(args.compare).read_text(encoding="utf-8"))
        if (
            previous.get("measurement") != report["measurement"]
            or previous.get("dataset_version") != version
            or {item["id"] for item in previous.get("records", [])}
            != {item["id"] for item in records}
        ):
            raise ValueError(
                "Regression comparison requires matching dataset, cases, "
                "and measurement type"
            )
        drops = regressions(report, previous, maximum_drop=args.max_regression_drop)
        report["regressions"] = drops
        write_reports(report, Path(args.output))
        if drops:
            raise SystemExit("Regression threshold exceeded: " + ", ".join(drops))
    print(
        json.dumps(
            {
                "mode": mode,
                "cases": len(records),
                "overall": report["overall"],
                "output": args.output,
            },
            indent=2,
        )
    )


def main():
    parser = argparse.ArgumentParser(description="DataPilot Chinook benchmark")
    parser.add_argument("--category")
    parser.add_argument("--provider", choices=("gemini", "openai", "groq"))
    parser.add_argument("--live", action="store_true")
    parser.add_argument("--authorize-paid-api", action="store_true")
    parser.add_argument("--max-requests", type=int, default=10)
    parser.add_argument("--max-seconds", type=float, default=300)
    parser.add_argument("--max-cost-usd", type=float, default=5)
    parser.add_argument("--compare")
    parser.add_argument("--provider-reports", nargs="+")
    parser.add_argument("--max-regression-drop", type=float, default=0.05)
    parser.add_argument("--output", default="evaluation-reports/latest")
    args = parser.parse_args()
    if args.max_regression_drop < 0 or args.max_regression_drop > 1:
        parser.error("--max-regression-drop must be between 0 and 1")
    try:
        asyncio.run(run(args))
    except (ValueError, RuntimeError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
