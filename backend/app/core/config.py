"""Backend settings loaded from environment variables."""

from pathlib import Path

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    app_name: str = "DataPilot API"
    database_url: str = Field(
        default="sqlite:///./data/chinook.sqlite", validation_alias="DATABASE_URL"
    )

    model_config = SettingsConfigDict(
        env_prefix="DATAPILOT_", env_file=BACKEND_DIR / ".env"
    )


settings = Settings()
