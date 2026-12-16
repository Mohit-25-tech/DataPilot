"""Natural language to SQL drafting endpoint; no query execution."""

from fastapi import APIRouter, HTTPException

from app.llm import GenerationFailure
from app.query_schemas import QueryGenerationRequest, QueryGenerationResponse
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


@router.post("/generate", response_model=QueryGenerationResponse)
async def generate_query(request: QueryGenerationRequest) -> QueryGenerationResponse:
    try:
        return await get_text_to_sql_service().generate(request)
    except GenerationFailure as exc:
        raise HTTPException(
            status_code=_ERROR_STATUS[exc.category],
            detail={"code": exc.category, "message": str(exc)},
        ) from exc
