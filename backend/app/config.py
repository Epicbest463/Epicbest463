"""Settings come from the environment or a .env file, never from the code."""
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="MARKET_", env_file=".env", extra="ignore")
    database_url: str
    data_dir: Path = Path(__file__).parents[2] / "data"  # the history files
    site_file: Path = Path(__file__).parents[2] / "botarena" / "index.html"  # shown at / when it is there


@lru_cache
def settings() -> Settings:
    return Settings()
