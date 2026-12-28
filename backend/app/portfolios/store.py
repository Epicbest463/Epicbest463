"""Puts the record into the database, as a whole or not at all. The database can always be made again from the files."""
import gzip
import json
from datetime import datetime
from decimal import Decimal
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import delete, insert, select
from sqlalchemy.orm import Session

from app.bots.replay import Played, Player
from app.bots.rules import POT, START
from app.collective import rules as R
from app.collective.manager import Collective
from app.ingestion.archive import files, load_pools
from app.models import Chain, Decision, Finding, MarketCondition, Pool, Portfolio, PortfolioValue, Position, SimulatedTrade


def pool_ids(session: Session, wanted: set[str], market: Path) -> dict[str, UUID]:
    """Coins that left our lists long ago may not be in this database, so they are looked up in the saved rounds."""
    def known() -> dict[str, UUID]:
        return {k: i for c, a, i in session.execute(select(Chain.slug, Pool.address, Pool.id).join(Chain, Chain.id == Pool.chain_id)) if (k := f"{c}:{a}") in wanted}
    have = known()
    for f in reversed(files(market, START)):
        if wanted <= have.keys():
            break
        body = json.loads(gzip.decompress(f.read_bytes()))
        if {f"{body['assets'][p[2]][0]}:{p[0]}" for p in body["pools"]} & (wanted - have.keys()):
            load_pools(session, body)
            session.flush()
            have = known()
    if missing := wanted - have.keys():
        raise LookupError(f"No saved round knows {sorted(missing)[0]}")
    return have


def put(session: Session, table: type, l: list[dict[str, Any]]) -> None:
    for i in range(0, len(l), 1000):
        session.execute(insert(table), l[i:i + 1000])


def exact(v: float) -> Decimal:
    return Decimal(str(round(v, 10)))


def when(v: str) -> datetime:
    return datetime.fromisoformat(v)


def rows(pid: UUID, p: Player, pool: dict[str, UUID]) -> dict[type, list[dict[str, Any]]]:
    choices: dict[int, dict[str, Any]] = {}
    held: dict[int, dict[str, Any]] = {}
    trades, values = [], []
    for e in p.log or []:
        if e["kind"] == "decision":
            choices[e["n"]] = {"portfolio_id": pid, "n": e["n"], "decided_at": when(e["at"]), "action": e["action"], "pool_id": e["pool"] and pool[e["pool"]], "why": e["why"], "saw": e["saw"],
                               "outcome": "NONE" if e["action"] == "HOLD" else "WAITING", "outcome_why": None}
        elif e["kind"] == "cancel":
            choices[e["of"]] |= {"outcome": "CANCELLED", "outcome_why": e["why"]}
        elif e["kind"] == "trade":
            choices[e["of"]]["outcome"] = "FILLED"
            trades.append({"portfolio_id": pid, "decision_n": e["of"], "opened_by": e["opened_by"], "side": e["side"], "traded_at": when(e["at"]), "price_usd": exact(e["price"]), "units": exact(e["units"]),
                           "value_usd": exact(e["value"]), "fee_usd": exact(e["fee"]), "slip_usd": exact(e["slip"]), "cash_change": exact(e["change"]), "cash_after": exact(e["cash"])})
            if e["side"] == "BUY":
                held[e["of"]] = {"portfolio_id": pid, "opened_by": e["of"], "pool_id": pool[e["pool"]], "units": exact(e["units"]), "cost": exact(-e["change"]), "opened_at": when(e["at"]), "closed_at": None, "got": None}
            else:
                held[e["opened_by"]] |= {"closed_at": when(e["at"]), "got": exact(e["change"])}
        else:
            values.append({"portfolio_id": pid, "at": when(e["at"]), "start_cash": exact(POT), "cash": exact(e["cash"]), "holdings": exact(e["holdings"]), "realized": exact(e["realized"]), "unrealized": exact(e["unrealized"]),
                           "fees_paid": exact(e["fees"]), "slip_paid": exact(e["slips"])})
    return {Decision: list(choices.values()), Position: list(held.values()), SimulatedTrade: trades, PortfolioValue: values}


def load(session: Session, x: Played, c: Collective, market: Path) -> int:
    pool = pool_ids(session, {e["pool"] for p in (*x.bots, c.manager) for e in p.log or [] if e.get("pool")} | {k for _, v in c.views for k in v.found}, market)
    for table in (Finding, MarketCondition, PortfolioValue, SimulatedTrade, Position, Decision):
        session.execute(delete(table))
    n, ids = 0, {}
    for p, kind, about, start in [*((p, "bot", p.bot.buys, START) for p in x.bots), (c.manager, "collective", R.ABOUT, R.START)]:
        row = session.scalars(select(Portfolio).filter_by(slug=p.bot.id)).first()
        if not row:
            row = Portfolio(id=uuid4(), slug=p.bot.id, kind=kind)
            session.add(row)
        row.name, row.specialization, row.start_cash, row.start_at = p.bot.name, about, exact(POT), start
        session.flush()
        ids[p.bot.id] = row.id
        for table, l in rows(row.id, p, pool).items():
            n += len(l)
            put(session, table, l)
    put(session, MarketCondition, [{"at": at, "condition": v.market, "up_share": v.up, "coins": v.coins} for at, v in c.views])
    put(session, Finding, [{"at": at, "portfolio_id": ids[b], "pool_id": pool[k]} for at, v in c.views for k, bots in v.found.items() for b in bots])
    session.commit()
    return n
