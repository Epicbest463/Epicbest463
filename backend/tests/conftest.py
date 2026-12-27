"""Tests need a PostgreSQL of their own: run scripts/dev_db.sh and set MARKET_TEST_DATABASE_URL to what it prints."""
import os
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import text
from sqlalchemy.orm import Session

from app.chains.registry import sync_registry
from app.db import make_engine
from app.models import Base

URL = os.environ.get("MARKET_TEST_DATABASE_URL", "")


def alembic_config() -> Config:
    c = Config(str(Path(__file__).parent.parent / "alembic.ini"))
    c.attributes["url"] = URL
    return c


@pytest.fixture(scope="session")
def engine():
    if not URL.endswith("_test"):  # the tests empty it, so never point them at real data
        pytest.fail("MARKET_TEST_DATABASE_URL must name a database that ends in _test")
    e = make_engine(URL)
    with e.begin() as c:
        c.execute(text("DROP SCHEMA public CASCADE"))
        c.execute(text("CREATE SCHEMA public"))
    command.upgrade(alembic_config(), "head")
    yield e
    e.dispose()


@pytest.fixture
def session(engine):
    with engine.begin() as c:
        c.execute(text("TRUNCATE " + ", ".join(t.name for t in Base.metadata.sorted_tables) + " CASCADE"))
    with Session(engine, expire_on_commit=False) as s:
        sync_registry(s)
        s.commit()
        yield s
