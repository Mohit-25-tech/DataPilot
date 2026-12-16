"""Backend settings loaded from environment variables."""

from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    app_name: str = "DataPilot API"
    database_url: str = Field(
        default="sqlite:///./data/chinook.sqlite", validation_alias="DATABASE_URL"
    )
    llm_provider: str = Field(default="gemini", validation_alias="LLM_PROVIDER")
    llm_model: str | None = Field(default=None, validation_alias="LLM_MODEL")
    gemini_api_key: SecretStr | None = Field(
        default=None, validation_alias="GEMINI_API_KEY"
    )
    llm_timeout_seconds: float = Field(
        default=30, gt=0, le=120, validation_alias="LLM_TIMEOUT_SECONDS"
    )
    llm_temperature: float = Field(
        default=0, ge=0, le=2, validation_alias="LLM_TEMPERATURE"
    )
    llm_max_output_tokens: int = Field(
        default=2048, gt=0, le=8192, validation_alias="LLM_MAX_OUTPUT_TOKENS"
    )

    model_config = SettingsConfigDict(
        env_prefix="DATAPILOT_", env_file=BACKEND_DIR / ".env"
    )


settings = Settings()
