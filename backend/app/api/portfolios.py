"""The simulated portfolios. Every answer here is a result of our own simulation with fake money, on real prices."""
from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import func, select

from app.api.markets import missing
from app.api.schemas import DB, Many, Money, One, Paged, page_of
from app.models import Asset, Chain, Decision, Pool, Portfolio, PortfolioValue, Position, SimulatedTrade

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
        worst = max(worst, float(1 - v / top))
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
