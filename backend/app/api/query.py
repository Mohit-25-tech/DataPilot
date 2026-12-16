"""SQL drafting, policy validation, and guarded analytics endpoints."""

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse

from app.analytics_service import SchemaUnavailable, get_analytics_service
from app.llm import GenerationFailure
from app.query_execution import ExecutionFailure
from app.query_schemas import QueryGenerationRequest, QueryGenerationResponse
from app.security_schemas import (
    AnalyticsResponse,
    SqlValidationRequest,
    ValidationResult,
)
from app.text_to_sql_service import get_text_to_sql_service

router = APIRouter(prefix="/api/v1/query", tags=["query"])

_ERROR_STATUS = {
    "database_unavailable": 503,
    "empty_schema": 503,
    "missing_credentials": 503,
    "invalid_model": 503,
    "unsupported_provider": 503,
    "provider_auth": 502,
    "rate_limit": 429,
    "timeout": 504,
    "malformed_output": 502,
    "provider_error": 502,
}


def _generation_error(exc: GenerationFailure) -> HTTPException:
    return HTTPException(
        status_code=_ERROR_STATUS[exc.category],
        detail={"code": exc.category, "message": str(exc)},
    )


@router.post("/generate", response_model=QueryGenerationResponse)
async def generate_query(request: QueryGenerationRequest) -> QueryGenerationResponse:
    try:
        return await get_text_to_sql_service().generate(request)
    except GenerationFailure as exc:
        raise _generation_error(exc) from exc


@router.post("/validate", response_model=ValidationResult)
async def validate_query(request: SqlValidationRequest) -> ValidationResult:
    try:
        return await get_analytics_service().validate_sql(request.sql)
    except GenerationFailure as exc:
        raise _generation_error(exc) from exc
    except SchemaUnavailable as exc:
        raise HTTPException(
            status_code=503,
            detail={"code": "DATABASE_UNAVAILABLE", "message": str(exc)},
        ) from exc


@router.post("/ask", response_model=AnalyticsResponse)
async def ask_query(
    request: QueryGenerationRequest,
) -> AnalyticsResponse | JSONResponse:
    try:
        response = await get_analytics_service().ask(request)
    except GenerationFailure as exc:
        raise _generation_error(exc) from exc
    except ExecutionFailure as exc:
        status = {
            "QUERY_TIMEOUT": 504,
            "RESULT_LIMIT_EXCEEDED": 413,
            "DATABASE_UNAVAILABLE": 503,
        }.get(exc.code, 502)
        raise HTTPException(
            status_code=status,
            detail={"code": exc.code, "message": str(exc)},
        ) from exc
    if response.status == "rejected":
        return JSONResponse(status_code=422, content=response.model_dump(mode="json"))
    return response
