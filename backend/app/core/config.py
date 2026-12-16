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
    sql_max_length: int = Field(
        default=10000, ge=100, le=100000, validation_alias="SQL_MAX_LENGTH"
    )
    sql_max_ast_nodes: int = Field(
        default=1000, ge=100, le=10000, validation_alias="SQL_MAX_AST_NODES"
    )
    query_max_rows: int = Field(
        default=1000, ge=1, le=10000, validation_alias="QUERY_MAX_ROWS"
    )
    query_timeout_seconds: float = Field(
        default=5, gt=0, le=60, validation_alias="QUERY_TIMEOUT_SECONDS"
    )
    query_max_result_bytes: int = Field(
        default=1048576, ge=1024, le=10485760, validation_alias="QUERY_MAX_RESULT_BYTES"
    )
    question_max_length: int = Field(
        default=2000, ge=1, le=10000, validation_alias="QUESTION_MAX_LENGTH"
    )
    sql_allowed_tables: str | None = Field(
        default=None, validation_alias="SQL_ALLOWED_TABLES"
    )
    sql_denied_tables: str | None = Field(
        default=None, validation_alias="SQL_DENIED_TABLES"
    )
    sql_allowed_columns: str | None = Field(
        default=None, validation_alias="SQL_ALLOWED_COLUMNS"
    )
    sql_denied_columns: str | None = Field(
        default=None, validation_alias="SQL_DENIED_COLUMNS"
    )

    model_config = SettingsConfigDict(
        env_prefix="DATAPILOT_", env_file=BACKEND_DIR / ".env"
    )


settings = Settings()
