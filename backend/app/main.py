"""FastAPI application entry point."""

from fastapi import FastAPI

from app.api.database import router as database_router
from app.api.query import router as query_router
from app.core.config import settings

app = FastAPI(title=settings.app_name)
app.include_router(database_router)
app.include_router(query_router)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}
