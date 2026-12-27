"""A dataset is a fixed selection of saved data with a checksum, so a test can say exactly what it was run on.

The rows stay in their own tables. Those are only added to, and a dataset uses only what had been seen when it was made,
so asking again gives the same rows. If it doesn't, validate() says so.
"""
import hashlib
import json
import re
from collections.abc import Iterator
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Asset, Chain, Dataset, IngestionRun, MarketCandle, MarketSnapshot, Pool, Provider

LIMITS = ("Only pools that were trending when we found them, so it leans towards coins that were already popular. "
          "Pools are followed for 7 days, also after they die. Hours without a round are missing, not filled in.")


class Busy(ValueError):
    """The data is still being written, so a dataset made now could change afterwards."""


def rows(session: Session, d: dict[str, Any]) -> Iterator[tuple]:
    """The dataset's rows in a fixed order. Every column of the result is named in COLUMNS."""
    since, until, seen = (datetime.fromisoformat(d[k]) for k in ("since", "until", "seen_until"))
    t = MarketSnapshot if d["kind"] == "snapshots" else MarketCandle
    at = t.seen_at if d["kind"] == "snapshots" else t.open_time
    q = (select(Chain.slug, Pool.address, Provider.slug, Asset.address, at, *(getattr(t, c) for c in COLUMNS[d["kind"]]))
         .join(Pool, Pool.id == t.pool_id).join(Chain, Chain.id == Pool.chain_id).join(Provider, Provider.id == t.provider_id)
         .join(Asset, Asset.id == (t.asset_id if d["kind"] == "snapshots" else Pool.base_asset_id))
         .where(Chain.slug.in_(d["chains"]), at >= since, at < until, t.seen_at <= seen))
    if d["kind"] == "candles":
        q = q.where(MarketCandle.timeframe == d["timeframe"])
    yield from session.execute(q.order_by(Chain.id, Pool.id, Provider.id, at).execution_options(yield_per=5000))


COLUMNS = {"snapshots": ("price_usd", "liquidity_usd", "volume_24h_usd", "fdv_usd", "market_cap_usd", "trades_24h", "change_1h_pct", "change_24h_pct"),
           "candles": ("open", "high", "low", "close", "volume_usd", "seen_at")}


def _line(row: tuple) -> str:
    return "|".join("" if v is None else format(v, "f") if isinstance(v, Decimal) else v.astimezone(UTC).isoformat() if isinstance(v, datetime) else str(v) for v in row)


def checksum(session: Session, definition: dict[str, Any]) -> tuple[str, int]:
    """Independent of the order and of our own ids, so a rebuilt database gives the same answer."""
    lines = sorted(_line(r) for r in rows(session, definition))
    return hashlib.sha256("\n".join(lines).encode()).hexdigest(), len(lines)


def create(session: Session, name: str, kind: str, chains: list[str], since: datetime, until: datetime, timeframe: str | None = None) -> Dataset:
    now = datetime.now(UTC)
    if until > now:
        raise ValueError("A dataset can't end in the future")
    if since >= until:
        raise ValueError("It has to start before it ends")
    if (kind == "candles") != (timeframe is not None):
        raise ValueError("Candles need a timeframe, snapshots don't have one")
    definition = {"kind": kind, "chains": sorted(set(chains)), "timeframe": timeframe, "since": since.astimezone(UTC).isoformat(), "until": until.astimezone(UTC).isoformat(), "seen_until": now.isoformat()}
    if session.scalars(select(IngestionRun.id).join(Chain).where(IngestionRun.status == "RUNNING", Chain.slug.in_(chains))).first():
        raise Busy("Data is still being saved for one of these chains. Try again when that job is done")
    digest, n = checksum(session, definition)
    if not n:
        raise ValueError("There is no data for this selection")
    session.execute(select(func.pg_advisory_xact_lock(func.hashtext("dataset:" + name))))
    last = session.scalars(select(Dataset).filter_by(name=name).order_by(Dataset.version.desc())).first()
    same = last and last.checksum == digest and {k: v for k, v in last.definition.items() if k != "seen_until"} == {k: v for k, v in definition.items() if k != "seen_until"}
    if same:
        return last  # nothing changed, so there is no new version
    new = Dataset(name=name, version=last.version + 1 if last else 1, definition=definition, checksum=digest, row_count=n, known_limits=LIMITS)
    session.add(new)
    session.flush()
    session.refresh(new)
    return new


def write_file(dataset: Dataset, folder: Path) -> Path:
    """Keeps the description of a dataset next to the history files, because the database may be temporary."""
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{re.sub(r'[^a-z0-9]+', '-', dataset.name.lower()).strip('-')}-{hashlib.sha256(dataset.name.encode()).hexdigest()[:6]}-v{dataset.version}.json"
    path.write_text(json.dumps({"id": str(dataset.id), "name": dataset.name, "version": dataset.version, "definition": dataset.definition, "checksum": dataset.checksum,
                                "row_count": dataset.row_count, "known_limits": dataset.known_limits, "created_at": dataset.created_at.isoformat()}, indent=1) + "\n")
    return path


def restore_files(session: Session, folder: Path) -> int:
    n = 0
    for f in sorted(folder.glob("*.json")):
        d = json.loads(f.read_text())
        if not session.get(Dataset, UUID(d["id"])):
            session.add(Dataset(**{**d, "id": UUID(d["id"]), "created_at": datetime.fromisoformat(d["created_at"])}))
            n += 1
    session.commit()
    return n


def validate(session: Session, dataset: Dataset) -> dict[str, Any]:
    digest, n = checksum(session, dataset.definition)
    return {"valid": digest == dataset.checksum, "expected_checksum": dataset.checksum, "checksum": digest, "expected_rows": dataset.row_count, "rows": n}
