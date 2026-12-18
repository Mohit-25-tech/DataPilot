"""FastAPI application entry point."""

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.api.agent import router as agent_router
from app.api.database import router as database_router
from app.api.query import router as query_router
from app.core.config import settings

app = FastAPI(title=settings.app_name)
app.include_router(database_router)
app.include_router(query_router)
app.include_router(agent_router)


@app.middleware("http")
async def limit_query_request_size(request: Request, call_next):
    if request.url.path.startswith(("/api/v1/query/", "/api/v1/agent/")):
        limit = max(settings.sql_max_length, settings.question_max_length) * 8 + 1024
        content_length = request.headers.get("content-length")
        if content_length and (
            not content_length.isdecimal() or int(content_length) > limit
        ):
            return JSONResponse(
                status_code=413,
                content={
                    "detail": {
                        "code": "REQUEST_TOO_LARGE",
                        "message": "Request body is too large",
                    }
                },
            )
        chunks = []
        size = 0
        async for chunk in request.stream():
            size += len(chunk)
            if size > limit:
                return JSONResponse(
                    status_code=413,
                    content={
                        "detail": {
                            "code": "REQUEST_TOO_LARGE",
                            "message": "Request body is too large",
                        }
                    },
                )
            chunks.append(chunk)
        request._body = b"".join(chunks)
    return await call_next(request)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
