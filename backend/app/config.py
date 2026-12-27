"""Settings come from the environment or a .env file, never from the code."""
from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="MARKET_", env_file=".env", extra="ignore")
    database_url: str


@lru_cache
def settings() -> Settings:
    return Settings()
