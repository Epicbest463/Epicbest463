import re

from alembic import context

from app.config import settings
from app.db import make_engine
from app.models import Base


def ours(obj, name, kind, reflected, compare_to) -> bool:
    """The monthly parts of market_candles are made while running, so migrations leave them alone."""
    table = name if kind == "table" else getattr(getattr(obj, "table", None), "name", "") or ""
    return not re.fullmatch(r"market_candles_\d{4}_\d{2}", table)


def run() -> None:
    url = context.config.attributes.get("url") or settings().database_url
    with make_engine(url).connect() as connection:
        context.configure(connection=connection, target_metadata=Base.metadata, include_object=ours, compare_type=True)
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    raise SystemExit("Offline mode is not supported")
run()
