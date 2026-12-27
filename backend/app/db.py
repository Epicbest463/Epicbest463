"""The database connection. Every session works in UTC."""
from collections.abc import Iterator
from functools import lru_cache

from sqlalchemy import Engine, create_engine
from sqlalchemy.orm import Session

from app.config import settings


def make_engine(url: str) -> Engine:
    return create_engine(url, pool_pre_ping=True, connect_args={"options": "-c timezone=utc", "connect_timeout": 5})


@lru_cache
def engine() -> Engine:
    return make_engine(settings().database_url)


def get_session() -> Iterator[Session]:
    with Session(engine()) as session:
        yield session
