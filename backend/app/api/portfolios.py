"""The simulated portfolios. Every answer here is a result of our own simulation with fake money, on real prices."""
from collections import Counter
from datetime import datetime
from math import prod
from typing import Any, Literal

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import func, select

from app.api.markets import missing
from app.api.schemas import DB, Many, Money, One, Paged, page_of
from app.collective.rules import START as COLLECTIVE_START
from app.models import Asset, Chain, Decision, MarketCondition, Pool, Portfolio, PortfolioValue, Position, SimulatedTrade

router = APIRouter(prefix="/api/v1", tags=["simulated portfolios"])


class PortfolioOut(BaseModel):
    slug: str
    kind: str
    name: str
    specialization: str
    simulated: Literal[True] = True
    start_cash: Money
    start_at: datetime
    at: datetime | None
    value: Money
    cash: Money
    holdings: Money
    realized: Money
    unrealized: Money
    fees_paid: Money
    slip_paid: Money
    worst_drop: float            # the deepest fall from an earlier high, 0.1 = 10%
    decisions: dict[str, int]    # BUY, SELL and HOLD
    cancelled: int
    finished: int
    won: int


class Phase(BaseModel):
    """One portfolio while the market was rising, falling or mixed."""
    rounds: int
    change: float


class Compared(BaseModel):
    slug: str
    kind: str
    name: str
    specialization: str
    base: Money                  # its value when the collective started
    value: Money
    total_return: float          # since then, 0.1 = up 10%
    realized: Money              # realized + unrealized = value - base
    unrealized: Money
    worst_drop: float
    finished: int
    won: int
    costs: Money                 # fees and slip together
    decisions: int
    acted: int                   # of those, orders to buy or sell
    markets: dict[str, Phase]


class Comparison(BaseModel):
    """Everyone from the same moment, so nobody gets credit or blame for the time before."""
    simulated: Literal[True] = True
    start: datetime              # when the collective may start
    since: datetime | None       # its first round
    until: datetime | None
    rounds: int
    conditions: dict[str, int]   # rounds per kind of market. This is from real prices
    portfolios: list[Compared]


class DecisionOut(BaseModel):
    n: int
    at: datetime
    action: str
    coin: str | None
    chain: str | None
    why: str
    outcome: str
    outcome_why: str | None
    saw: dict[str, Any] | None


class TradeOut(BaseModel):
    decision: int
    side: str
    at: datetime
    coin: str
    chain: str
    price_usd: Money
    units: Money
    value_usd: Money
    fee_usd: Money
    slip_usd: Money
    cash_change: Money
    cash_after: Money


def drop(values: list[Any], top: Any) -> float:
    worst = 0.0
    for v in values:
        top = max(top, v)
        worst = max(worst, float(1 - v / top)) if top else worst
    return round(worst, 6)


def out(session, p: Portfolio) -> PortfolioOut:
    v = list(session.scalars(select(PortfolioValue).filter_by(portfolio_id=p.id).order_by(PortfolioValue.at)))
    count = dict(session.execute(select(Decision.action, func.count()).filter_by(portfolio_id=p.id).group_by(Decision.action)).all())
    closed = select(func.count()).select_from(Position).where(Position.portfolio_id == p.id, Position.closed_at.is_not(None))
    last = v[-1] if v else None
    zero = p.start_cash * 0
    return PortfolioOut(
        slug=p.slug, kind=p.kind, name=p.name, specialization=p.specialization, start_cash=p.start_cash, start_at=p.start_at, at=last and last.at, value=last.cash + last.holdings if last else p.start_cash,
        cash=last.cash if last else p.start_cash, **{k: getattr(last, k) if last else zero for k in ("holdings", "realized", "unrealized", "fees_paid", "slip_paid")},
        worst_drop=drop([x.cash + x.holdings for x in v], p.start_cash), decisions={a: count.get(a, 0) for a in ("BUY", "SELL", "HOLD")},
        cancelled=session.scalar(select(func.count()).select_from(Decision).filter_by(portfolio_id=p.id, outcome="CANCELLED")),
        finished=session.scalar(closed), won=session.scalar(closed.where(Position.got > Position.cost)))


def find(session, slug: str) -> Portfolio:
    p = session.scalars(select(Portfolio).filter_by(slug=slug)).first()
    if not p:
        raise missing("portfolio")
    return p


@router.get("/portfolios")
def portfolios(session: DB) -> One[list[PortfolioOut]]:
    return One(data=[out(session, p) for p in session.scalars(select(Portfolio).order_by(Portfolio.kind, Portfolio.slug))])


@router.get("/portfolios/compare")
def compare(session: DB) -> One[Comparison]:
    everyone = list(session.scalars(select(Portfolio).order_by(Portfolio.kind.desc(), Portfolio.slug)))
    market = dict(session.execute(select(MarketCondition.at, MarketCondition.condition).order_by(MarketCondition.at)).all())
    since = min(market, default=None)
    done = [] if since is None else [since_then(session, p, since, market) for p in everyone]
    return One(data=Comparison(start=next((p.start_at for p in everyone if p.kind == "collective"), COLLECTIVE_START), since=since, until=max(market, default=None), rounds=len(market), conditions=Counter(market.values()),
                               portfolios=sorted((d for d in done if d), key=lambda d: (-d.total_return, d.slug))))


def since_then(session, p: Portfolio, since: datetime, market: dict[datetime, str]) -> Compared | None:
    v = list(session.scalars(select(PortfolioValue).where(PortfolioValue.portfolio_id == p.id, PortfolioValue.at >= since).order_by(PortfolioValue.at)))
    if not v:
        return None
    a, z, worth = v[0], v[-1], [x.cash + x.holdings for x in v]
    phases: dict[str, list[float]] = {}
    for before, x, y in zip(v, worth, worth[1:], strict=False):       # the change of an hour belongs to the market at its start
        phases.setdefault(market[before.at], []).append(float(y / x) if x else 1.0)
    closed = select(func.count()).select_from(Position).where(Position.portfolio_id == p.id, Position.closed_at > since)
    made = dict(session.execute(select(Decision.action, func.count()).where(Decision.portfolio_id == p.id, Decision.decided_at >= since).group_by(Decision.action)).all())
    return Compared(slug=p.slug, kind=p.kind, name=p.name, specialization=p.specialization, base=worth[0], value=worth[-1], total_return=round(float(worth[-1] / worth[0] - 1), 6) if worth[0] else 0.0,
                    realized=z.realized - a.realized, unrealized=z.unrealized - a.unrealized, worst_drop=drop(worth, worth[0]), finished=session.scalar(closed), won=session.scalar(closed.where(Position.got > Position.cost)),
                    costs=z.fees_paid + z.slip_paid - a.fees_paid - a.slip_paid, decisions=sum(made.values()), acted=made.get("BUY", 0) + made.get("SELL", 0),
                    markets={k: Phase(rounds=len(c), change=round(prod(c) - 1, 6)) for k, c in phases.items()})


@router.get("/portfolios/{slug}/decisions")
def decisions(session: DB, slug: str, paging: Paged, action: Literal["BUY", "SELL", "HOLD"] | None = None) -> Many[DecisionOut]:
    """Newest first. HOLD is the choice to do nothing."""
    q = (select(Decision, Asset.symbol, Asset.address, Chain.slug).outerjoin(Pool, Pool.id == Decision.pool_id).outerjoin(Asset, Asset.id == Pool.base_asset_id).outerjoin(Chain, Chain.id == Pool.chain_id)
         .where(Decision.portfolio_id == find(session, slug).id).order_by(Decision.n.desc()))
    rows, page = page_of(session, q.where(Decision.action == action) if action else q, paging)
    return Many(data=[DecisionOut(at=d.decided_at, coin=symbol or (address and address[:6]), chain=chain, **{k: getattr(d, k) for k in ("n", "action", "why", "outcome", "outcome_why", "saw")}) for d, symbol, address, chain in rows], page=page)


@router.get("/portfolios/{slug}/transactions")
def transactions(session: DB, slug: str, paging: Paged) -> Many[TradeOut]:
    """Every filled order with its fee and the money lost to a small pool. Newest first."""
    q = (select(SimulatedTrade, Asset.symbol, Asset.address, Chain.slug).join(Position, (Position.portfolio_id == SimulatedTrade.portfolio_id) & (Position.opened_by == SimulatedTrade.opened_by))
         .join(Pool, Pool.id == Position.pool_id).join(Asset, Asset.id == Pool.base_asset_id).join(Chain, Chain.id == Pool.chain_id)
         .where(SimulatedTrade.portfolio_id == find(session, slug).id).order_by(SimulatedTrade.decision_n.desc()))
    rows, page = page_of(session, q, paging)
    return Many(data=[TradeOut(decision=t.decision_n, at=t.traded_at, coin=symbol or address[:6], chain=chain, **{k: getattr(t, k) for k in ("side", "price_usd", "units", "value_usd", "fee_usd", "slip_usd", "cash_change", "cash_after")}) for t, symbol, address, chain in rows], page=page)
