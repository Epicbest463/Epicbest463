"""Writes observations to the database. Saving the same thing twice changes nothing."""
from collections.abc import Iterable
from datetime import datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.assets.service import upsert_asset
from app.chains.registry import chain
from app.models import Chain, DataQualityCheck, IngestionRun, MarketSnapshot, Pool, Provider, Venue
from app.providers.base import Observation

VALUES = ("price_usd", "liquidity_usd", "volume_24h_usd", "fdv_usd", "market_cap_usd", "trades_24h", "change_1h_pct", "change_24h_pct")


def ids(session: Session, chain_slug: str, provider: str) -> dict[str, Any]:
    chain(chain_slug)
    return {"chain_id": session.scalars(select(Chain.id).filter_by(slug=chain_slug)).one(),
            "provider_id": session.scalars(select(Provider.id).filter_by(slug=provider)).one()}


def add_pool(session: Session, o: Observation, provider: str, seen_at: datetime, until: datetime, found_by: str) -> Pool:
    chain_id = ids(session, o.chain, provider)["chain_id"]
    base, quote = (upsert_asset(session, o.chain, c.address, provider=provider, symbol=c.symbol, name=c.name, decimals=c.decimals, seen_at=seen_at)
                   for c in (o.base, o.quote))
    venue_id = None
    if o.venue:
        session.execute(insert(Venue).values(chain_id=chain_id, slug=o.venue).on_conflict_do_nothing(index_elements=["chain_id", "slug"]))
        venue_id = session.scalars(select(Venue.id).filter_by(chain_id=chain_id, slug=o.venue)).one()
    new = insert(Pool).values(
        chain_id=chain_id, address=o.pool, venue_id=venue_id, base_asset_id=base.id, quote_asset_id=quote.id, pool_created_at=o.pool_created_at,
        first_seen_at=seen_at, followed_until=until, found_by=found_by)
    # A pool that trends again later is followed again. When it was first seen never changes.
    session.execute(new.on_conflict_do_update(index_elements=["chain_id", "address"], set_={"followed_until": func.greatest(Pool.followed_until, new.excluded.followed_until)}))
    return session.scalars(select(Pool).filter_by(chain_id=chain_id, address=o.pool).execution_options(populate_existing=True)).one()


def add_snapshots(session: Session, run: IngestionRun, observations: Iterable[Observation], provider: str, seen_at: datetime) -> int:
    """Saves one row per pool and returns how many are new."""
    saved = 0
    for o in observations:
        pool = session.scalars(select(Pool).filter_by(chain_id=run.chain_id, address=o.pool)).one()
        base = upsert_asset(session, o.chain, o.base.address, provider=provider, symbol=o.base.symbol, name=o.base.name, decimals=o.base.decimals, seen_at=seen_at)
        done = session.execute(insert(MarketSnapshot).values(
            pool_id=pool.id, provider_id=run.provider_id, asset_id=base.id, seen_at=seen_at, run_id=run.id, **{k: getattr(o, k) for k in VALUES},
        ).on_conflict_do_nothing(index_elements=["pool_id", "provider_id", "seen_at"]).returning(MarketSnapshot.id))
        saved += len(done.all())
    return saved


def add_check(session: Session, run: IngestionRun, name: str, severity: str, reason: str, *, pool_id=None, record: dict | None = None) -> None:
    session.add(DataQualityCheck(run_id=run.id, pool_id=pool_id, check_name=name, severity=severity, reason=reason, record=record, created_at=run.started_at))


def followed(session: Session, chain_slug: str, now: datetime) -> list[Pool]:
    return list(session.scalars(select(Pool).join(Chain).where(Chain.slug == chain_slug, Pool.followed_until > now, Pool.first_seen_at <= now)
                                .order_by(Pool.first_seen_at, Pool.address)))


def last_finished(session: Session) -> datetime | None:
    return session.scalar(select(func.max(IngestionRun.finished_at)).where(IngestionRun.status.in_(("SUCCESS", "PARTIAL_SUCCESS"))))
