"""Coordinate generation, security validation, and bounded execution."""

import asyncio
import logging
from collections.abc import Callable
from time import perf_counter

from sqlalchemy.exc import SQLAlchemyError

from app.analytics_context import AnalyticsContext
from app.core.config import settings
from app.database import DatabaseConfigurationError, get_engine
from app.database_schemas import SchemaResponse
from app.query_execution import GuardrailRejected, QueryExecutionService
from app.query_schemas import QueryGenerationRequest
from app.schema_service import SchemaService
from app.security_schemas import AnalyticsResponse, ValidationResult
from app.sql_policy import SqlPolicy, policy_for_schema
from app.sql_validator import SqlValidator
from app.text_to_sql_service import TextToSqlService, get_text_to_sql_service

logger = logging.getLogger(__name__)


class SchemaUnavailable(Exception):
    pass


async def validate_sql_with_loader(
    sql: str,
    schema_loader: Callable[[], SchemaResponse],
    policy_factory: Callable[[SchemaResponse], SqlPolicy] = policy_for_schema,
) -> ValidationResult:
    try:
        schema = await asyncio.to_thread(schema_loader)
    except (DatabaseConfigurationError, SQLAlchemyError, OSError, ImportError) as exc:
        raise SchemaUnavailable("Database schema is unavailable") from exc
    return SqlValidator(schema, policy_factory(schema)).validate(sql)


async def validate_sql(
    sql: str, context: AnalyticsContext | None = None
) -> ValidationResult:
    if context is not None and not context.is_demo:
        return await validate_sql_with_loader(sql, context.load_schema, context.policy)
    return await validate_sql_with_loader(
        sql, lambda: SchemaService(get_engine()).schema()
    )


class AnalyticsService:
    def __init__(
        self,
        generator: TextToSqlService,
        executor: QueryExecutionService,
        schema_loader: Callable[[], SchemaResponse],
    ) -> None:
        self.generator = generator
        self.executor = executor
        self.schema_loader = schema_loader

    async def validate_sql(self, sql: str) -> ValidationResult:
        return await validate_sql_with_loader(sql, self.schema_loader)

    async def ask(self, request: QueryGenerationRequest) -> AnalyticsResponse:
        started = perf_counter()
        generated = await self.generator.generate(request)
        if generated.status == "cannot_answer":
            return AnalyticsResponse(
                request_id=generated.request_id,
                status="cannot_answer",
                generation_status=generated.status,
                sql=None,
                explanation=generated.explanation,
                model=generated.model,
                validation=None,
                result=None,
                generation_latency_ms=generated.latency_ms,
                validation_latency_ms=None,
                execution_latency_ms=None,
                total_latency_ms=round((perf_counter() - started) * 1000, 2),
                usage=generated.usage,
            )
        try:
            validation, rows, execution_ms = await asyncio.to_thread(
                self.executor.execute, generated.sql, request_id=generated.request_id
            )
        except GuardrailRejected as exc:
            logger.warning(
                "analytics_rejected request_id=%s code=%s",
                generated.request_id,
                exc.validation.violations[0].code,
            )
            return AnalyticsResponse(
                request_id=generated.request_id,
                status="rejected",
                generation_status=generated.status,
                sql=generated.sql,
                explanation=generated.explanation,
                model=generated.model,
                validation=exc.validation,
                result=None,
                generation_latency_ms=generated.latency_ms,
                validation_latency_ms=exc.validation.validation_latency_ms,
                execution_latency_ms=None,
                total_latency_ms=round((perf_counter() - started) * 1000, 2),
                usage=generated.usage,
            )
        response = AnalyticsResponse(
            request_id=generated.request_id,
            status="completed",
            generation_status=generated.status,
            sql=generated.sql,
            explanation=generated.explanation,
            model=generated.model,
            validation=validation,
            result=rows,
            generation_latency_ms=generated.latency_ms,
            validation_latency_ms=validation.validation_latency_ms,
            execution_latency_ms=execution_ms,
            total_latency_ms=round((perf_counter() - started) * 1000, 2),
            usage=generated.usage,
        )
        logger.info(
            "analytics_completed request_id=%s rows=%s truncated=%s total_ms=%s",
            response.request_id,
            rows.returned_row_count,
            rows.truncated,
            response.total_latency_ms,
        )
        return response


def get_analytics_service(
    context: AnalyticsContext | None = None,
) -> AnalyticsService:
    if context is not None and not context.is_demo:
        return AnalyticsService(
            generator=get_text_to_sql_service(context),
            executor=QueryExecutionService(
                database_url=None,
                schema_loader=context.load_schema,
                policy_factory=context.policy,
                engine_factory=context.engine_factory,
            ),
            schema_loader=context.load_schema,
        )

    def loader() -> SchemaResponse:
        return SchemaService(get_engine()).schema()

    return AnalyticsService(
        generator=get_text_to_sql_service(),
        executor=QueryExecutionService(settings.database_url, loader),
        schema_loader=loader,
    )
