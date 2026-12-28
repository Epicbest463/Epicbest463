"""Plays the bots through the saved rounds, from the first one to the newest. Nothing is remembered between runs: the files are the only truth, so anyone can check it.

Costs: FOMO's fee for each order, plus the price moving against us because the pool is small. Orders fill one round later.
"""
import gzip
import json
import random
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from functools import lru_cache
from pathlib import Path
from statistics import mean, median
from typing import Any

from app.bots.rules import (AGAIN, BOTS, CHANCE, CONTROLS, DAYS, GONE, LATE, MIN_POOL, NEED_BEAT, NEED_TRADES, POT, SLOTS, START, Bot, Exit, Seen, number)
from app.ingestion.archive import files

END = START + timedelta(days=DAYS)


def fee(n: float) -> float:
    """The same tiers as the rest of the site (botarena/engine.js)."""
    return .1 if n < 5 else n * .02 if n < 47.5 else .95 if n < 190 else n * .005


def split(units: float, price: float, pool: float | None) -> dict[str, float]:
    """Where the money of a sale goes: value = got + fee + slip (the worse price a small pool gives)."""
    value, got = units * price, sell(units, price, pool)
    left = value * (pool / 2) / (pool / 2 + value) if pool and pool > 0 else 0.0
    return {"value": value, "fee": left - got, "slip": value - left}


def buy(dollars: float, price: float, pool: float) -> float:
    """How many coins this buys. Half of the pool is real money, and a bigger order pays a worse price."""
    put = dollars - fee(dollars)
    return put * (pool / 2) / (pool / 2 + put) / price


def sell(units: float, price: float, pool: float | None) -> float:
    if not pool or pool <= 0:
        return 0.0
    value = units * price
    got = value * (pool / 2) / (pool / 2 + value)
    return max(0.0, got - fee(got))


@dataclass
class Round:
    at: datetime
    seen: dict[str, Seen]
    gone: set[str]                  # every source answered, and none knows this pool
    until: dict[str, datetime]      # how long we keep watching each pool


def read(path: Path) -> Round:
    body = json.loads(gzip.decompress(path.read_bytes()))
    runs, col, at = body["runs"], body["columns"], datetime.fromisoformat(body["runs"][0]["started_at"])
    seen: dict[str, Seen] = {}
    for first in ("geckoterminal", "dexscreener"):
        for row in body["snapshots"]:
            r = dict(zip(col, row, strict=True))
            address, _, base, _, made, *_ = body["pools"][r["pool"]]
            chain, _, symbol, *_ = body["assets"][base]
            key = f"{chain}:{address}"
            if runs[r["run"]]["provider"] != first or key in seen or r["asset"] != base:
                continue
            when, pct = datetime.fromisoformat(r["seen_at"]), (lambda v: None if v is None else float(v) / 100)
            seen[key] = Seen(key, chain, symbol or address[:6], when, float(r["price_usd"]), number(r["liquidity_usd"]), number(r["volume_24h_usd"]), pct(r["change_1h_pct"]), pct(r["change_24h_pct"]),
                             (when - datetime.fromisoformat(made)).total_seconds() / 3600 if made else None)
    asked: dict[str, list[bool]] = {}
    for r in runs:
        if r["kind"] == "snapshots":
            asked.setdefault(r["chain"], []).append(not r["errors"] and not r["rejected"] and r["status"] == "SUCCESS")
    until = {f"{body['assets'][p[2]][0]}:{p[0]}": datetime.fromisoformat(p[6]) for p in body["pools"]}
    any_price = {f"{body['assets'][body['pools'][row[1]][2]][0]}:{body['pools'][row[1]][0]}" for row in body["snapshots"]}
    gone = {k for k, end in until.items() if end > at and k not in any_price and len(asked.get(k.split(":")[0], [])) > 1 and all(asked[k.split(":")[0]])}
    return Round(at, seen, gone, until)


@dataclass
class Position:
    pool: str
    name: str
    chain: str
    units: float
    cost: float
    price: float
    opened: datetime
    why: str
    worth: float
    last: datetime
    selling: str | None = None
    bought_by: int = 0              # numbers of the decisions that opened and will close it
    sold_by: int = 0


@dataclass
class Player:
    bot: Bot
    seed: int | None = None        # a number for the random bots
    cash: float = POT
    held: list[Position] = field(default_factory=list)
    orders: list[tuple[str, datetime, str, int]] = field(default_factory=list)
    left: dict[str, datetime] = field(default_factory=dict)
    done: list[dict[str, Any]] = field(default_factory=list)
    log: list[dict[str, Any]] | None = None     # everything it decides, when somebody wants to know. It never changes what happens
    decided: int = 0
    fees: float = 0.0
    slips: float = 0.0
    least: float = 10.0             # the smallest order

    def decide(self, at: datetime, action: str, why: str, pool: str | None = None, saw: dict[str, Any] | None = None) -> int:
        self.decided += 1
        self.note("decision", n=self.decided, at=at, action=action, pool=pool, why=why, saw=saw)
        return self.decided

    def note(self, kind: str, **facts: Any) -> None:
        if self.log is not None:
            self.log.append({"kind": kind, **{k: v.isoformat() if isinstance(v, datetime) else round(v, 10) if isinstance(v, float) else v for k, v in facts.items()}})

    def paid(self, n: int, side: str, at: datetime, p: Position, price: float, change: float, value: float = 0.0, fee: float = 0.0, slip: float = 0.0) -> None:
        self.fees += fee
        self.slips += slip
        self.note("trade", of=n, opened_by=p.bought_by, side=side, at=at, pool=p.pool, units=p.units, price=price, value=value, fee=fee, slip=slip, change=change, cash=self.cash)

    @property
    def value(self) -> float:
        return self.cash + sum(p.worth for p in self.held)

    def close(self, p: Position, got: float, at: datetime, why: str, price: float) -> None:
        self.cash += got
        self.held.remove(p)
        self.left[p.pool] = at
        self.done.append({"coin": p.name, "chain": p.chain, "bought": p.opened.isoformat(), "sold": at.isoformat(), "put": round(p.cost, 2), "got": round(got, 2), "move": round(price / p.price - 1, 4), "buy": p.why, "sell": why})

    def stake(self, n: int) -> float:
        """How many dollars order n is for."""
        return self.value / SLOTS

    def settle(self, r: Round) -> None:
        for p in list(self.held):                                       # 1. orders from the round before are filled, at the price of now
            s = r.seen.get(p.pool)
            if s:
                p.last, p.worth = s.at, sell(p.units, s.price, s.liquidity)
                if p.selling and s.liquidity:
                    self.close(p, p.worth, s.at, p.selling, s.price)
                    self.paid(p.sold_by, "SELL", s.at, p, s.price, p.worth, **split(p.units, s.price, s.liquidity))
            elif p.pool in r.gone:
                p.worth = 0.0                                           # nobody lists it, so it can't be sold now
                if r.at - p.last >= GONE:
                    self.close(p, 0.0, r.at, "The coin disappeared", 0.0)
                    self.paid(p.sold_by or self.decide(r.at, "SELL", "The coin disappeared", p.pool), "WRITE_OFF", r.at, p, 0.0, 0.0)
        waiting, self.orders = self.orders, []
        for pool, ordered, why, n in waiting:
            s, dollars = r.seen.get(pool), min(self.cash, self.stake(n))
            if s and r.at - ordered <= LATE and s.liquidity and s.liquidity >= MIN_POOL and dollars >= self.least:
                units = buy(dollars, s.price, s.liquidity)
                self.cash -= dollars
                self.held.append(Position(pool, s.name, s.chain, units, dollars, s.price, s.at, why, sell(units, s.price, s.liquidity), s.at, bought_by=n))
                self.paid(n, "BUY", s.at, self.held[-1], s.price, -dollars, units * s.price, fee(dollars), dollars - fee(dollars) - units * s.price)
            else:
                self.note("cancel", of=n, at=r.at, why="No price this round" if not s else "The next price came too late" if r.at - ordered > LATE else "The pool got too small" if not s.liquidity or s.liquidity < MIN_POOL else "Too little cash")

    def worth_now(self, at: datetime) -> None:
        held, cost = sum(p.worth for p in self.held), sum(p.cost for p in self.held)
        self.note("value", at=at, cash=self.cash, holdings=held, realized=self.cash + cost - POT, unrealized=held - cost, fees=self.fees, slips=self.slips)

    def play(self, r: Round) -> None:
        before = self.decided
        self.settle(r)
        for p in self.held:                                             # 2. decide what to sell
            s = r.seen.get(p.pool)
            if s and not p.selling:
                p.selling = self.bot.exit.why(s.price / p.price - 1, s.at - p.opened)
                if p.selling:
                    p.sold_by = self.decide(r.at, "SELL", p.selling, p.pool, facts(s))
        free = SLOTS - len(self.held)                                   # 3. decide what to buy
        if free > 0 and self.cash >= 10:
            mine = {p.pool for p in self.held}
            can = [s for s in r.seen.values() if s.liquidity and s.liquidity >= MIN_POOL and s.pool not in mine and (s.pool not in self.left or r.at - self.left[s.pool] >= AGAIN)
                   and r.until[s.pool] - r.at >= timedelta(hours=self.bot.exit.hours) + GONE]     # we must still be watching when it's time to sell
            if self.seed is None:
                pick = sorted((s for s in can if self.bot.wants(s)), key=lambda s: (-(s.volume or 0), s.pool))[:free]
            else:
                luck = random.Random(f"{self.seed}:{r.at.isoformat()}")
                pick = [luck.choice(sorted(can, key=lambda s: s.pool))] if can and luck.random() < CHANCE else []
            why = self.bot.buys if self.seed is None else "Luck"
            self.orders = [(s.pool, r.at, why, self.decide(r.at, "BUY", why, s.pool, facts(s))) for s in pick]
        if self.log is not None:
            if not self.orders and self.decided == before:
                self.decide(r.at, "HOLD", f"Already holds {SLOTS} coins" if free <= 0 else "Too little cash" if self.cash < 10 else "No coin fits its rule now")
        self.worth_now(r.at)


def facts(s: Seen) -> dict[str, Any]:
    """The numbers it had in front of it. They are what a source said, not a result of ours."""
    return {"at": s.at.isoformat(), "price": s.price, "liquidity": s.liquidity, "volume": s.volume, "hour": s.hour, "day": s.day, "age": None if s.age is None else round(s.age, 2)}


def controls() -> list[Player]:
    """Random bots sell by the same rules as the real ones, in turn, so only the choice of coin is different."""
    return [Player(Bot(f"luck{k}", f"Random {k + 1}", "Any coin", "", lambda s: True, BOTS[k % len(BOTS)].exit), seed=k) for k in range(CONTROLS)]


def verdict(p: Player, beat: int, over: bool) -> dict[str, Any]:
    """The finish line, fixed before the start. One lucky trade is not enough, and with 9 bots one can still pass by luck about 1 time in 11."""
    best = max((t["got"] - t["put"] for t in p.done), default=0.0)
    checks = {"Ends above $100": p.value > POT, f"At least {NEED_TRADES} finished trades": len(p.done) >= NEED_TRADES,
              f"Beats {NEED_BEAT} of {CONTROLS} random bots": beat >= NEED_BEAT, "Still above $100 without its best trade": p.value - max(0.0, best) > POT}
    return {"checks": checks, "passed": all(checks.values()) if over else None}


@dataclass
class Played:
    bots: list[Player]
    luck: list[Player]
    times: list[int]
    last: datetime | None
    over: bool
    curve: dict[str, list[float]]
    ends: list[tuple[datetime, list[int]]]      # after each round: its time, and how long each bot's log was


def simulate(rounds: list[Round], after: Callable[[Round, list[Player]], None] | None = None) -> Played:
    """after: called when all bots have played a round. It may look at them, not change them."""
    bots, luck, ends = [Player(b, log=[]) for b in BOTS], controls(), []
    curve: dict[str, list[float]] = {b.id: [] for b in BOTS} | {"luck": []}
    times, last = [], None
    for r in rounds:
        if last and r.at >= END:
            over = True
            break
        if r.at < START or r.at >= END or (last and r.at <= last):
            continue
        for p in (*bots, *luck):
            p.play(r)
        if after:
            after(r, bots)
        last = r.at
        times.append(int(r.at.timestamp()))
        for p in bots:
            curve[p.bot.id].append(round(p.value, 2))
        curve["luck"].append(round(median(p.value for p in luck), 2))
        ends.append((r.at, [len(p.log) for p in bots]))
    else:
        over = False
    return Played(bots, luck, times, last, over, curve, ends)


def replay(rounds: list[Round]) -> dict[str, Any]:
    return summary(simulate(rounds))


def summary(x: Played) -> dict[str, Any]:
    bots, luck, times, last, over, curve = x.bots, x.luck, x.times, x.last, x.over, x.curve
    lucky = sorted((p.value for p in luck), reverse=True)
    out = []
    for p in bots:
        beat = sum(p.value > v for v in lucky)
        out.append({"id": p.bot.id, "name": p.bot.name, "buys": p.bot.buys, "why": p.bot.why, "sells": describe(p.bot.exit), "value": round(p.value, 2), "beat": beat, "done": len(p.done), "move": round(mean(t["move"] for t in p.done), 4) if p.done else None, "won": sum(t["got"] > t["put"] for t in p.done),
                    "held": [{"coin": h.name, "chain": h.chain, "bought": h.opened.isoformat(), "put": round(h.cost, 2), "worth": round(h.worth, 2)} for h in p.held], "trades": p.done[-10:][::-1], **verdict(p, beat, over)})
    return {"start": START.isoformat(), "end": END.isoformat(), "rounds": len(times), "last": last.isoformat() if last else None, "over": over, "controls": CONTROLS,
            "luck": {"middle": round(median(lucky), 2), "best": round(lucky[0], 2), "worst": round(lucky[-1], 2), "above": sum(v > POT for v in lucky), "trades": sum(len(p.done) for p in luck),
                     "move": round(mean(moves), 4) if (moves := [t["move"] for p in luck for t in p.done]) else None},
            "bots": sorted(out, key=lambda b: -b["value"]), "times": times, "curve": curve}


def describe(e: Exit) -> str:
    return ", ".join([*([f"up {e.up:.0%}"] if e.up else []), *([f"down {-e.down:.0%}"] if e.down else []), f"after {e.hours} hours"])


@lru_cache(maxsize=2)
def _of(paths: tuple[Path, ...]) -> Played:
    return simulate([read(p) for p in paths])


def from_files(folder: Path) -> dict[str, Any]:
    return summary(_of(tuple(files(folder, START - timedelta(days=1)))))
