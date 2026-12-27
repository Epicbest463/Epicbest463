"""Makes the monthly parts of market_candles."""
from datetime import UTC, datetime

from sqlalchemy import text
from sqlalchemy.orm import Session


def ensure_month(session: Session, when: datetime) -> str:
    """Makes the part that holds this time, if it isn't there yet."""
    if when.tzinfo is None:
        raise ValueError("A time without a time zone")
    a = when.astimezone(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    z = a.replace(year=a.year + a.month // 12, month=a.month % 12 + 1)
    name = f"market_candles_{a:%Y_%m}"
    session.execute(text("SELECT pg_advisory_xact_lock(hashtext('market_candles_parts'))"))  # two jobs may want the same month
    session.execute(text(f"CREATE TABLE IF NOT EXISTS {name} PARTITION OF market_candles FOR VALUES FROM ('{a.isoformat()}') TO ('{z.isoformat()}')"))
    return name
