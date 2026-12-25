"""Backend settings loaded from environment variables."""

from pathlib import Path
from typing import Literal

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    app_name: str = "DataPilot API"
    database_url: str = Field(
        default="sqlite:///./data/chinook.sqlite", validation_alias="DATABASE_URL"
    )
    app_database_url: SecretStr | None = Field(
        default=None, validation_alias="APP_DATABASE_URL"
    )
    supabase_url: str | None = Field(default=None, validation_alias="SUPABASE_URL")
    supabase_publishable_key: SecretStr | None = Field(
        default=None, validation_alias="SUPABASE_PUBLISHABLE_KEY"
    )
    # Phase 11: Dynamic analytics connections and credential encryption.
    connection_encryption_key: SecretStr | None = Field(
        default=None, validation_alias="CONNECTION_ENCRYPTION_KEY"
    )
    connection_encryption_previous_keys: SecretStr | None = Field(
        default=None, validation_alias="CONNECTION_ENCRYPTION_PREVIOUS_KEYS"
    )
    connection_pool_max_sources: int = Field(
        default=20, ge=1, le=200, validation_alias="CONNECTION_POOL_MAX_SOURCES"
    )
    connection_pool_size: int = Field(
        default=2, ge=1, le=10, validation_alias="CONNECTION_POOL_SIZE"
    )
    connection_pool_idle_seconds: int = Field(
        default=300, ge=30, le=3600, validation_alias="CONNECTION_POOL_IDLE_SECONDS"
    )
    connection_connect_timeout_seconds: int = Field(
        default=5, ge=1, le=30, validation_alias="CONNECTION_CONNECT_TIMEOUT_SECONDS"
    )
    # Keep false in production; enable only for controlled local integration tests.
    connection_allow_private_networks: bool = Field(
        default=False, validation_alias="CONNECTION_ALLOW_PRIVATE_NETWORKS"
    )
    llm_provider: str = Field(default="gemini", validation_alias="LLM_PROVIDER")
    llm_model: str | None = Field(default=None, validation_alias="LLM_MODEL")
    gemini_api_key: SecretStr | None = Field(
        default=None, validation_alias="GEMINI_API_KEY"
    )
    openai_api_key: SecretStr | None = Field(
        default=None, validation_alias="OPENAI_API_KEY"
    )
    groq_api_key: SecretStr | None = Field(
        default=None, validation_alias="GROQ_API_KEY"
    )
    openai_model: str | None = Field(default=None, validation_alias="OPENAI_MODEL")
    groq_model: str | None = Field(default=None, validation_alias="GROQ_MODEL")
    llm_intent_route: str | None = Field(
        default=None, validation_alias="LLM_INTENT_ROUTE"
    )
    llm_sql_route: str | None = Field(default=None, validation_alias="LLM_SQL_ROUTE")
    llm_repair_route: str | None = Field(
        default=None, validation_alias="LLM_REPAIR_ROUTE"
    )
    llm_answer_route: str | None = Field(
        default=None, validation_alias="LLM_ANSWER_ROUTE"
    )
    llm_max_attempts: int = Field(
        default=3, ge=1, le=6, validation_alias="LLM_MAX_ATTEMPTS"
    )
    llm_pricing_usd_per_million: str | None = Field(
        default=None, validation_alias="LLM_PRICING_USD_PER_MILLION"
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
    agent_max_sql_retries: int = Field(
        default=2, ge=0, le=5, validation_alias="AGENT_MAX_SQL_RETRIES"
    )
    agent_max_tool_calls: int = Field(
        default=12, ge=1, le=50, validation_alias="AGENT_MAX_TOOL_CALLS"
    )
    agent_max_graph_steps: int = Field(
        default=25, ge=5, le=100, validation_alias="AGENT_MAX_GRAPH_STEPS"
    )
    agent_timeout_seconds: float = Field(
        default=90, gt=0, le=300, validation_alias="AGENT_TIMEOUT_SECONDS"
    )
    agent_max_context_chars: int = Field(
        default=50000, ge=1000, le=100000, validation_alias="AGENT_MAX_CONTEXT_CHARS"
    )
    agent_allow_external_results: bool = Field(
        default=False, validation_alias="AGENT_ALLOW_EXTERNAL_RESULTS"
    )
    agent_mcp_transport: Literal["inprocess", "stdio"] = Field(
        default="inprocess", validation_alias="AGENT_MCP_TRANSPORT"
    )
    # Phase 13F.1: Bounded, owner-isolated schema and query-plan caches.
    schema_cache_ttl_seconds: float = Field(
        default=300.0, gt=0, le=3600, validation_alias="SCHEMA_CACHE_TTL_SECONDS"
    )
    schema_cache_max_entries: int = Field(
        default=64, ge=4, le=512, validation_alias="SCHEMA_CACHE_MAX_ENTRIES"
    )
    query_plan_cache_enabled: bool = Field(
        default=True, validation_alias="QUERY_PLAN_CACHE_ENABLED"
    )
    query_plan_cache_ttl_seconds: float = Field(
        default=900.0, gt=0, le=86400, validation_alias="QUERY_PLAN_CACHE_TTL_SECONDS"
    )
    query_plan_cache_max_entries: int = Field(
        default=256, ge=16, le=4096, validation_alias="QUERY_PLAN_CACHE_MAX_ENTRIES"
    )
    # Phase 13F.3: Bounded session-aware conversational context (metadata only).
    conversation_context_ttl_seconds: float = Field(
        default=1800.0,
        gt=0,
        le=86400,
        validation_alias="CONVERSATION_CONTEXT_TTL_SECONDS",
    )
    conversation_context_max_sessions: int = Field(
        default=256, ge=8, le=2048, validation_alias="CONVERSATION_CONTEXT_MAX_SESSIONS"
    )
    conversation_context_max_turns: int = Field(
        default=5, ge=1, le=20, validation_alias="CONVERSATION_CONTEXT_MAX_TURNS"
    )
    observability_enabled: bool = Field(
        default=True, validation_alias="OBSERVABILITY_ENABLED"
    )
    langfuse_enabled: bool = Field(default=False, validation_alias="LANGFUSE_ENABLED")
    langfuse_public_key: SecretStr | None = Field(
        default=None, validation_alias="LANGFUSE_PUBLIC_KEY"
    )
    langfuse_secret_key: SecretStr | None = Field(
        default=None, validation_alias="LANGFUSE_SECRET_KEY"
    )
    langfuse_base_url: str | None = Field(
        default=None, validation_alias="LANGFUSE_BASE_URL"
    )
    otlp_endpoint: str | None = Field(
        default=None, validation_alias="OTEL_EXPORTER_OTLP_TRACES_ENDPOINT"
    )
    metrics_bearer_token: SecretStr | None = Field(
        default=None, validation_alias="METRICS_BEARER_TOKEN"
    )

    model_config = SettingsConfigDict(
        env_prefix="DATAPILOT_", env_file=BACKEND_DIR / ".env"
    )


settings = Settings()
