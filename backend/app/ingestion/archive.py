"""Keeps the history in small files, one per round, so it outlives any one computer.

The database can always be rebuilt from them. A pool or run is written once per file and rows point to it by number.
Every file lists all pools being followed, so a new computer only needs the newest files to carry on collecting.
"""
import gzip
import json
import os
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.assets.service import upsert_asset
from app.ingestion import store
from app.models import Asset, Chain, DataQualityCheck, IngestionRun, MarketCandle, MarketSnapshot, Pool, Provider, Venue
from app.partitions import ensure_month
from app.providers.base import Coin, Observation

FORMAT = 1
RUN = ("kind", "status", "processed", "saved", "rejected", "missing", "errors", "note", "params")
CANDLE = ("open", "high", "low", "close", "volume_usd")


def write(session: Session, runs: list[IngestionRun], folder: Path) -> Path:
    run_ids = [r.id for r in runs]
    chains, providers = ({i: s for i, s in session.execute(select(m.id, m.slug))} for m in (Chain, Provider))
    snaps = list(session.scalars(select(MarketSnapshot).where(MarketSnapshot.run_id.in_(run_ids)).order_by(MarketSnapshot.pool_id, MarketSnapshot.seen_at)))
    checks = list(session.scalars(select(DataQualityCheck).where(DataQualityCheck.run_id.in_(run_ids))))
    candles = list(session.scalars(select(MarketCandle).where(MarketCandle.run_id.in_(run_ids)).order_by(MarketCandle.pool_id, MarketCandle.open_time)))
    at = min(r.started_at for r in runs)
    pools = list(session.scalars(select(Pool).where(Pool.id.in_({s.pool_id for s in snaps} | {c.pool_id for c in candles} | {c.pool_id for c in checks if c.pool_id})
                                                    | ((Pool.first_seen_at <= at) & (Pool.followed_until > at))).order_by(Pool.first_seen_at, Pool.address)))
    assets = {a.id: a for a in session.scalars(select(Asset).where(Asset.id.in_({i for p in pools for i in (p.base_asset_id, p.quote_asset_id)} | {s.asset_id for s in snaps})))}
    venues = {v.id: v.slug for v in session.scalars(select(Venue))}
    a_no, p_no, r_no = ({k: i for i, k in enumerate(q)} for q in (assets, [p.id for p in pools], run_ids))
    body = {
        "format": FORMAT,
        "runs": [{"id": r.id, "chain": chains[r.chain_id], "provider": providers[r.provider_id], "started_at": r.started_at, "finished_at": r.finished_at,
                  **{k: getattr(r, k) for k in RUN}} for r in runs],
        "assets": [[chains[a.chain_id], a.address, a.symbol, a.name, a.decimals] for a in assets.values()],
        "pools": [[p.address, venues.get(p.venue_id), a_no[p.base_asset_id], a_no[p.quote_asset_id], p.pool_created_at, p.first_seen_at, p.followed_until, p.found_by] for p in pools],
        "columns": ["run", "pool", "asset", "seen_at", *store.VALUES],
        "snapshots": [[r_no[s.run_id], p_no[s.pool_id], a_no[s.asset_id], s.seen_at, *(getattr(s, k) for k in store.VALUES)] for s in snaps],
        "checks": [[r_no[c.run_id], p_no.get(c.pool_id), c.check_name, c.severity, c.reason, c.record] for c in checks],
    }
    if candles:
        body["candles"] = [[r_no[c.run_id], p_no[c.pool_id], c.timeframe, int(c.open_time.timestamp()), c.seen_at, *(getattr(c, k) for k in CANDLE)] for c in candles]
    path = folder / f"{at:%Y/%m/%d}" / f"{at:%H%M%S}.json.gz"
    path.parent.mkdir(parents=True, exist_ok=True)
    half = path.with_suffix(".tmp")
    half.write_bytes(gzip.compress(json.dumps(body, default=_text, separators=(",", ":")).encode(), 9, mtime=0))
    os.replace(half, path)  # never half a file
    return path


def _text(v: Any) -> str:
    if isinstance(v, datetime):
        return v.isoformat()
    if isinstance(v, (Decimal, UUID)):
        return format(v, "f") if isinstance(v, Decimal) else str(v)
    raise TypeError(type(v).__name__)


def files(folder: Path, since: datetime | None = None) -> list[Path]:
    found = sorted(folder.glob("*/*/*/*.json.gz"))
    return [f for f in found if since is None or "/".join(f.parts[-4:-1]) >= f"{since:%Y/%m/%d}"]


def restore(session: Session, folder: Path, since: datetime | None = None) -> int:
    """Loads the files that aren't in the database yet. Each file goes in whole or not at all. Returns how many went in."""
    n = 0
    for f in files(folder, since):
        body = json.loads(gzip.decompress(f.read_bytes()))
        if body["format"] != FORMAT:
            raise ValueError(f"{f} has an unknown format")
        if session.get(IngestionRun, UUID(body["runs"][0]["id"])):
            continue
        _load(session, body)
        session.commit()
        n += 1
    return n


def load_pools(session: Session, body: dict[str, Any]) -> tuple[list[Pool], list[Asset]]:
    when, first = (lambda v: v and datetime.fromisoformat(v)), body["runs"][0]
    at = when(first["started_at"])
    assets = [upsert_asset(session, c, a, provider=first["provider"], symbol=s, name=n, decimals=d, seen_at=at) for c, a, s, n, d in body["assets"]]
    pools = []
    for address, venue, base, quote, made, first_seen, until, found_by in body["pools"]:
        o = Observation(body["assets"][base][0], address, venue, Coin(assets[base].address), Coin(assets[quote].address), Decimal(1), pool_created_at=when(made))
        pools.append(store.add_pool(session, o, first["provider"], when(first_seen), when(until), found_by))
    return pools, assets


def _load(session: Session, body: dict[str, Any]) -> None:
    when, exact = (lambda v: v and datetime.fromisoformat(v)), (lambda v: None if v is None else Decimal(v))
    runs = []
    for r in body["runs"]:
        runs.append(IngestionRun(id=UUID(r["id"]), started_at=when(r["started_at"]), finished_at=when(r["finished_at"]), **{k: r[k] for k in RUN if k in r},
                                 **store.ids(session, r["chain"], r["provider"])))
        session.add(runs[-1])
    session.flush()
    pools, assets = load_pools(session, body)
    for row in body["snapshots"]:
        run, pool, asset, seen, *values = row
        fields = {k: v if k == "trades_24h" else exact(v) for k, v in zip(body["columns"][4:], values, strict=True)}
        session.add(MarketSnapshot(run_id=runs[run].id, provider_id=runs[run].provider_id, pool_id=pools[pool].id, asset_id=assets[asset].id, seen_at=when(seen), **fields))
    rows = [{"run_id": runs[r].id, "provider_id": runs[r].provider_id, "pool_id": pools[p].id, "timeframe": tf, "open_time": datetime.fromtimestamp(t, UTC), "seen_at": when(seen),
             **{k: exact(v) for k, v in zip(CANDLE, values, strict=True)}} for r, p, tf, t, seen, *values in body.get("candles", [])]
    for month in {(r["open_time"].year, r["open_time"].month): r["open_time"] for r in rows}.values():
        ensure_month(session, month)
    for i in range(0, len(rows), 1000):
        session.execute(insert(MarketCandle).values(rows[i:i + 1000]).on_conflict_do_nothing())
    for run, pool, name, severity, reason, record in body["checks"]:
        store.add_check(session, runs[run], name, severity, reason, pool_id=None if pool is None else pools[pool].id, record=record)
