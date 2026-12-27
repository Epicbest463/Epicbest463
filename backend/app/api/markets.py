"""Chains, coins, pools and prices."""
from collections import defaultdict
from datetime import UTC, datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query
from pydantic import AwareDatetime
from sqlalchemy import Select, or_, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session, aliased

from app.api.schemas import (DB, STALE, AssetOut, CandleOut, ChainOut, ChainOverview, Many, One, Page, Paged, PoolOut, Quote, Timeframe, is_stale, page_of)
from app.ingestion.store import VALUES
from app.models import Asset, Chain, MarketCandle, MarketSnapshot, Pool, Provider, Venue

router = APIRouter(prefix="/api/v1", tags=["markets"])


def missing(what: str) -> HTTPException:
    return HTTPException(404, f"There is no {what} with this id")


def asset_out(a: Asset, chain: str) -> AssetOut:
    return AssetOut(id=a.id, chain=chain, address=a.address, symbol=a.symbol, name=a.name, decimals=a.decimals, is_native=a.is_native)


def quote_out(s: MarketSnapshot, provider: str) -> Quote:
    return Quote(provider=provider, asset_id=s.asset_id, seen_at=s.seen_at, stale=is_stale(s.seen_at), **{k: getattr(s, k) for k in VALUES})


def pool_query() -> Select:
    base, quote = aliased(Asset), aliased(Asset)
    return (select(Pool, Chain.slug, Venue.slug, base, quote).join(Chain, Chain.id == Pool.chain_id).outerjoin(Venue, Venue.id == Pool.venue_id)
            .join(base, base.id == Pool.base_asset_id).join(quote, quote.id == Pool.quote_asset_id))


def pools_out(session: Session, rows: list) -> list[PoolOut]:
    """Pools with the newest thing each provider said about them."""
    key, quotes = (MarketSnapshot.pool_id, MarketSnapshot.provider_id), defaultdict(list)
    for s, p in session.execute(select(MarketSnapshot, Provider.slug).join(Provider).where(MarketSnapshot.pool_id.in_([r[0].id for r in rows]))
                                .ext(distinct_on(*key)).order_by(*key, MarketSnapshot.seen_at.desc())):
        quotes[s.pool_id].append(quote_out(s, p))
    return [PoolOut(id=p.id, chain=c, address=p.address, venue=v, base=asset_out(b, c), quote=asset_out(q, c), pool_created_at=p.pool_created_at, first_seen_at=p.first_seen_at,
                    followed_until=p.followed_until, found_by=p.found_by, quotes=sorted(quotes[p.id], key=lambda x: x.provider, reverse=True)) for p, c, v, b, q in rows]


@router.get("/chains")
def chains(session: DB, paging: Paged) -> Many[ChainOut]:
    rows, page = page_of(session, select(Chain).order_by(Chain.enabled.desc(), Chain.slug), paging)
    return Many(data=[ChainOut.model_validate(c) for c, in rows], page=page)


@router.get("/chains/{chain_id}")
def one_chain(session: DB, chain_id: str) -> One[ChainOut]:
    """By our id or by short name, such as solana."""
    try:
        by = Chain.id == UUID(chain_id)
    except ValueError:
        by = Chain.slug == chain_id
    c = session.scalars(select(Chain).where(by)).first()
    if not c:
        raise missing("chain")
    return One(data=ChainOut.model_validate(c))


@router.get("/assets")
def assets(session: DB, paging: Paged, chain: str | None = None, search: Annotated[str | None, Query(max_length=80)] = None) -> Many[AssetOut]:
    """Search looks for a symbol or a full address. Many coins can share a symbol."""
    q = select(Asset, Chain.slug).join(Chain).order_by(Chain.slug, Asset.symbol, Asset.address)
    if chain:
        q = q.where(Chain.slug == chain)
    if search:
        q = q.where(or_(Asset.symbol.ilike(search.replace("\\", "\\\\").replace("%", r"\%").replace("_", r"\_")), Asset.address.in_([search, search.lower()])))
    rows, page = page_of(session, q, paging)
    return Many(data=[asset_out(a, c) for a, c in rows], page=page)


def _asset(session: Session, asset_id: UUID) -> tuple[Asset, str]:
    row = session.execute(select(Asset, Chain.slug).join(Chain).where(Asset.id == asset_id)).first()
    if not row:
        raise missing("asset")
    return row[0], row[1]


@router.get("/assets/{asset_id}")
def one_asset(session: DB, asset_id: UUID) -> One[AssetOut]:
    return One(data=asset_out(*_asset(session, asset_id)))


@router.get("/assets/{asset_id}/markets")
def asset_markets(session: DB, asset_id: UUID, paging: Paged) -> Many[PoolOut]:
    _asset(session, asset_id)
    rows, page = page_of(session, pool_query().where(or_(Pool.base_asset_id == asset_id, Pool.quote_asset_id == asset_id)).order_by(Pool.first_seen_at.desc(), Pool.id), paging)
    return Many(data=pools_out(session, rows), page=page)


@router.get("/markets/overview")
def overview(session: DB) -> Many[ChainOverview]:
    """Per chain, only the pools we follow, and only what was seen in the last 3 hours. It isn't the size of the whole chain."""
    now, out = datetime.now(UTC), []
    for c in session.scalars(select(Chain).where(Chain.enabled).order_by(Chain.slug)):
        ids = list(session.scalars(select(Pool.id).where(Pool.chain_id == c.id, Pool.followed_until > now)))
        newest = session.scalars(select(MarketSnapshot.seen_at).join(Pool).where(Pool.chain_id == c.id).order_by(MarketSnapshot.seen_at.desc()).limit(1)).first()
        order = Provider.slug.desc()  # GeckoTerminal first, DexScreener only where that is missing
        lately = list(session.scalars(select(MarketSnapshot).join(Provider).where(MarketSnapshot.pool_id.in_(ids), MarketSnapshot.seen_at > now - STALE)
                                      .ext(distinct_on(MarketSnapshot.pool_id)).order_by(MarketSnapshot.pool_id, order, MarketSnapshot.seen_at.desc())))

        def total(k: str):
            known = [getattr(s, k) for s in lately if getattr(s, k) is not None]
            return sum(known) if known else None

        out.append(ChainOverview(chain=c.slug, pools_followed=len(ids), pools_seen_lately=len(lately), volume_24h_usd=total("volume_24h_usd"),
                                 liquidity_usd=total("liquidity_usd"), newest=newest, stale=is_stale(newest)))
    return Many(data=out, page=Page(limit=len(out), offset=0, total=len(out)))


@router.get("/markets/trending")
def trending(session: DB, paging: Paged, chain: str | None = None) -> Many[PoolOut]:
    """Pools that were trending when we found them, newest find first. They may not be trending any more."""
    q = pool_query().where(Pool.found_by == "trending", Pool.followed_until > datetime.now(UTC)).order_by(Pool.first_seen_at.desc(), Pool.address)
    rows, page = page_of(session, q.where(Chain.slug == chain) if chain else q, paging)
    return Many(data=pools_out(session, rows), page=page)


def _pool(session: Session, pool_id: UUID):
    row = session.execute(pool_query().where(Pool.id == pool_id)).first()
    if not row:
        raise missing("pool")
    return row


@router.get("/pools/{pool_id}")
def one_pool(session: DB, pool_id: UUID) -> One[PoolOut]:
    return One(data=pools_out(session, [_pool(session, pool_id)])[0])


@router.get("/pools/{pool_id}/candles")
def candles(session: DB, pool_id: UUID, paging: Paged, timeframe: Timeframe = "1h", since: AwareDatetime | None = None, until: AwareDatetime | None = None) -> Many[CandleOut]:
    """Finished candles, oldest first. A missing candle is not in the list."""
    _pool(session, pool_id)
    q = select(MarketCandle, Provider.slug).join(Provider).where(MarketCandle.pool_id == pool_id, MarketCandle.timeframe == timeframe).order_by(MarketCandle.open_time, Provider.slug)
    q = q.where(MarketCandle.open_time >= since) if since else q
    q = q.where(MarketCandle.open_time < until) if until else q
    rows, page = page_of(session, q, paging)
    return Many(data=[CandleOut(provider=p, open_time=c.open_time, open=c.open, high=c.high, low=c.low, close=c.close, volume_usd=c.volume_usd, seen_at=c.seen_at) for c, p in rows], page=page)


@router.get("/pools/{pool_id}/snapshots")
def snapshots(session: DB, pool_id: UUID, paging: Paged, provider: str | None = None, since: AwareDatetime | None = None, until: AwareDatetime | None = None) -> Many[Quote]:
    """Everything we saw of one pool, oldest first."""
    _pool(session, pool_id)
    q = select(MarketSnapshot, Provider.slug).join(Provider).where(MarketSnapshot.pool_id == pool_id).order_by(MarketSnapshot.seen_at, Provider.slug)
    q = q.where(Provider.slug == provider) if provider else q
    q = q.where(MarketSnapshot.seen_at >= since) if since else q
    q = q.where(MarketSnapshot.seen_at < until) if until else q
    rows, page = page_of(session, q, paging)
    return Many(data=[quote_out(s, p) for s, p in rows], page=page)
