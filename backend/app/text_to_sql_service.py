"""Orchestrate schema discovery and SQL drafting without executing generated SQL."""

import asyncio
import logging
from collections.abc import Callable
from dataclasses import asdict
from time import perf_counter
from uuid import uuid4

from sqlalchemy.exc import SQLAlchemyError

from app.analytics_context import AnalyticsContext, demo_context
from app.database import DatabaseConfigurationError, get_engine
from app.database_schemas import SchemaResponse
from app.llm import GenerationFailure, LLMProvider
from app.llm_router import LLMRouter
from app.query_schemas import QueryGenerationRequest, QueryGenerationResponse
from app.schema_access import filter_schema
from app.schema_context import build_schema_context
from app.sql_policy import SqlPolicy, policy_for_schema
from app.text_to_sql_prompt import make_prompt

logger = logging.getLogger(__name__)


class TextToSqlService:
    def __init__(
        self,
        schema_loader: Callable[[], SchemaResponse],
        provider: LLMProvider,
        policy_factory: Callable[[SchemaResponse], SqlPolicy] = policy_for_schema,
    ) -> None:
        self.schema_loader = schema_loader
        self.provider = provider
        self.policy_factory = policy_factory

    async def generate(
        self, request: QueryGenerationRequest
    ) -> QueryGenerationResponse:
        request_id = str(uuid4())
        started = perf_counter()
        try:
            try:
                schema = await asyncio.to_thread(self.schema_loader)
            except (
                DatabaseConfigurationError,
                SQLAlchemyError,
                OSError,
                ImportError,
            ) as exc:
                raise GenerationFailure(
                    "database_unavailable", "Database schema is unavailable"
                ) from exc
            visible_schema = filter_schema(schema, self.policy_factory(schema))
            context = build_schema_context(visible_schema)
            result = await self.provider.generate(
                make_prompt(
                    request.question,
                    context,
                    prior_sql=request.prior_sql,
                )
            )
            response = QueryGenerationResponse(
                request_id=request_id,
                status=result.draft.status,
                question=request.question,
                sql=result.draft.sql,
                explanation=result.draft.explanation,
                dialect=context.dialect,
                model=result.model,
                latency_ms=round((perf_counter() - started) * 1000, 2),
                usage=result.usage,
                provider_attempts=[
                    asdict(attempt)
                    for attempt in getattr(self.provider, "attempts", [])
                ],
            )
        except GenerationFailure as exc:
            logger.warning(
                "query_generation_failed request_id=%s category=%s "
                "model=%s latency_ms=%s",
                request_id,
                exc.category,
                self.provider.model,
                round((perf_counter() - started) * 1000, 2),
            )
            raise
        logger.info(
            "query_generation_completed request_id=%s status=%s model=%s latency_ms=%s "
            "input_tokens=%s output_tokens=%s total_tokens=%s",
            request_id,
            response.status,
            response.model,
            response.latency_ms,
            response.usage.input_tokens if response.usage else None,
            response.usage.output_tokens if response.usage else None,
            response.usage.total_tokens if response.usage else None,
        )
        return response


def get_text_to_sql_service(
    context: AnalyticsContext | None = None,
) -> TextToSqlService:
    if context is not None and not context.is_demo:
        return TextToSqlService(
            schema_loader=context.load_schema,
            provider=LLMRouter("sql"),
            policy_factory=context.policy,
        )
    return TextToSqlService(
        schema_loader=demo_context(engine_factory=get_engine).load_schema,
        provider=LLMRouter("sql"),
    )
