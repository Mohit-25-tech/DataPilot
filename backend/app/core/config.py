"""Backend settings loaded from environment variables."""

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "DataPilot API"

    model_config = SettingsConfigDict(env_prefix="DATAPILOT_", env_file=".env")


settings = Settings()
