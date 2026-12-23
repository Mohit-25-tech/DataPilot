"""SQL drafting, policy validation, and guarded analytics endpoints."""

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse

from app.analytics_context import (
    AnalyticsContext,
    ConnectionNotFoundError,
    resolve_analytics_context,
)
from app.analytics_service import SchemaUnavailable, get_analytics_service, validate_sql
from app.app_database import ApplicationDatabaseUnavailable
from app.auth import AuthUser, require_user
from app.connection_crypto import DecryptionError, EncryptionConfigurationError
from app.connection_security import ConnectionSecurityError
from app.database import DatabaseConfigurationError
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


def _resolve_context(user: AuthUser, connection_id: str | None) -> AnalyticsContext:
    if not connection_id or connection_id == "demo":
        return resolve_analytics_context(user.id, None)
    try:
        return resolve_analytics_context(user.id, connection_id)
    except ConnectionNotFoundError as exc:
        raise HTTPException(status_code=404, detail="Connection not found") from exc
    except ConnectionSecurityError as exc:
        raise HTTPException(
            status_code=400, detail={"code": exc.code, "message": str(exc)}
        ) from exc
    except (
        ApplicationDatabaseUnavailable,
        DecryptionError,
        EncryptionConfigurationError,
        DatabaseConfigurationError,
    ) as exc:
        raise HTTPException(
            status_code=503,
            detail={"code": "DATABASE_UNAVAILABLE", "message": "Database unavailable"},
        ) from exc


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
async def generate_query(
    request: QueryGenerationRequest, user: AuthUser = Depends(require_user)
) -> QueryGenerationResponse:
    context = _resolve_context(user, request.connection_id)
    try:
        service = (
            get_text_to_sql_service()
            if context.is_demo
            else get_text_to_sql_service(context)
        )
        return await service.generate(request)
    except GenerationFailure as exc:
        raise _generation_error(exc) from exc


@router.post("/validate", response_model=ValidationResult)
async def validate_query(
    request: SqlValidationRequest, user: AuthUser = Depends(require_user)
) -> ValidationResult:
    context = _resolve_context(user, request.connection_id)
    try:
        return await (
            validate_sql(request.sql)
            if context.is_demo
            else validate_sql(request.sql, context)
        )
    except GenerationFailure as exc:
        raise _generation_error(exc) from exc
    except SchemaUnavailable as exc:
        raise HTTPException(
            status_code=503,
            detail={"code": "DATABASE_UNAVAILABLE", "message": str(exc)},
        ) from exc


@router.post("/ask", response_model=AnalyticsResponse)
async def ask_query(
    request: QueryGenerationRequest, user: AuthUser = Depends(require_user)
) -> AnalyticsResponse | JSONResponse:
    context = _resolve_context(user, request.connection_id)
    try:
        service = (
            get_analytics_service()
            if context.is_demo
            else get_analytics_service(context)
        )
        response = await service.ask(request)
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
