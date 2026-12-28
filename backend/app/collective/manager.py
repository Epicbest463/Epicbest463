"""The bots' findings, the market, and the manager that decides with them. Fake money on real prices.

A finding is a coin that fits a bot's rule, also when the bot has no room for it. The manager's orders fill like the bots' orders: one round later, with fees and slip.
"""
import random
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from functools import lru_cache
from pathlib import Path
from statistics import median
from typing import Any

from app.bots import replay
from app.bots import rules as bot_rules
from app.bots.replay import Player, Position, Round, facts
from app.bots.rules import AGAIN, BOTS, GONE, Bot, Exit, Seen
from app.collective import rules as R
from app.ingestion.archive import files

NOBODY = Bot("collective", "The Collective", R.ABOUT, "", lambda s: False, Exit(72))


@dataclass
class View:
    """What the manager knows in one round."""
    market: str
    up: float | None
    coins: int
    found: dict[str, list[str]]         # coin -> the bots that found it
    trust: dict[str, float]

    def support(self) -> dict[str, float]:
        return {k: round(sum(self.trust[b] for b in bots), 4) for k, bots in self.found.items()}


def look(r: Round, bots: list[Player]) -> View:
    real = [s for s in r.seen.values() if s.liquidity and s.liquidity >= bot_rules.MIN_POOL]
    market, up = R.condition([s.hour for s in real if s.hour is not None])
    found = {s.pool: [b.id for b in BOTS if b.wants(s)] for s in sorted(real, key=lambda s: s.pool)}
    return View(market, up, len(real), {k: v for k, v in found.items() if v}, {p.bot.id: round(R.trust(p.done), 4) for p in bots})


def safe(s: Seen) -> bool:
    return bool(s.liquidity and s.liquidity >= R.MIN_POOL and s.volume is not None and s.volume >= R.MIN_VOLUME)


def shuffled(seed: int, r: Round, support: dict[str, float]) -> dict[str, float]:
    """The same findings on other coins. Coins it may buy trade places only with coins it may buy."""
    luck, out = random.Random(f"{seed}:{r.at.isoformat()}"), {}
    for kind in (True, False):
        group = sorted(k for k, s in r.seen.items() if s.liquidity and s.liquidity >= bot_rules.MIN_POOL and safe(s) == kind)
        values = [support.get(k, 0.0) for k in group]
        luck.shuffle(values)
        out |= dict(zip(group, values, strict=True))
    return out


@dataclass
class Manager(Player):
    least: float = R.LEAST
    bought: datetime | None = None                              # when it last ordered a coin
    asked: dict[int, float] = field(default_factory=dict)       # decision -> dollars
    depth: dict[int, float] = field(default_factory=dict)       # decision -> the pool when it decided

    def stake(self, n: int) -> float:
        return self.asked[n]

    def decide_with(self, r: Round, v: View) -> None:
        support = v.support() if self.seed is None else shuffled(self.seed, r, v.support())
        before = self.decided
        self.settle(r)
        for p in self.held:
            s = r.seen.get(p.pool)
            if s and not p.selling:
                p.selling = self.leave(p, s, support.get(p.pool, 0.0))
                if p.selling:
                    p.sold_by = self.decide(r.at, "SELL", p.selling, p.pool, self.saw(v, s, support))
        why = self.buy_one(r, v, support)
        if why and self.decided == before:
            self.decide(r.at, "HOLD", why, saw=self.saw(v))
        self.worth_now(r.at)

    def saw(self, v: View, s: Seen | None = None, support: dict[str, float] | None = None) -> dict[str, Any] | None:
        if self.log is None:
            return None
        out = {"market": v.market, "up": v.up, "cash": round(self.cash, 2), "value": round(self.value, 2)}
        return out | facts(s) | {"support": (support or {}).get(s.pool, 0.0), "bots": v.found.get(s.pool, [])} if s else out

    def leave(self, p: Position, s: Seen, support: float) -> str | None:
        change, held = s.price / p.price - 1, s.at - p.opened + timedelta(minutes=10)
        if change <= R.DOWN:
            return f"Down {-change:.0%}"
        if change >= R.UP:
            return f"Up {change:.0%}"
        if s.liquidity is not None and s.liquidity <= R.DRAINED * self.depth[p.bought_by]:
            return "Its pool lost half of its money"
        if held >= R.LONGEST:
            return "72 hours are over"
        return "After 48 hours, too few bots still find it" if held >= R.CHECK and support < R.SUPPORT else None

    def buy_one(self, r: Round, v: View, support: dict[str, float]) -> str | None:
        """Orders the best coin that passes everything, or says why it keeps its cash."""
        if v.market == "Unknown":
            return "Too few prices to judge the market"
        if self.bought and r.at - self.bought < R.PAUSE - timedelta(minutes=10):
            return "It bought less than 18 hours ago, and every trade costs about 4%"
        need = R.SUPPORT_FALLING if v.market == "Falling" else R.SUPPORT
        mine = {p.pool for p in self.held}
        liked = sorted((s for s in r.seen.values() if support.get(s.pool, 0.0) >= need and s.pool not in mine), key=lambda s: (-support[s.pool], -(s.volume or 0), s.pool))
        if not liked:
            return f"No new coin is found by {need:.0f} bots" + (", and most coins fall" if v.market == "Falling" else "")
        first = None
        for s in liked:
            dollars, no = self.size(r, v, s, support[s.pool], need)
            if no is None:
                bots = f"The bots give it {support[s.pool]:g} points, and the market is {v.market.lower()}"
                n = self.decide(r.at, "BUY", bots, s.pool, self.saw(v, s, support))
                self.asked[n], self.depth[n] = dollars, s.liquidity or 0.0
                self.orders, self.bought = [(s.pool, r.at, bots, n)], r.at
                return None
            first = first or no
        return first

    def size(self, r: Round, v: View, s: Seen, support: float, need: float) -> tuple[float, str | None]:
        if not safe(s):
            return 0, "The coins the bots like are too small or barely traded"
        if s.pool in self.left and r.at - self.left[s.pool] < AGAIN:
            return 0, "It sold this coin less than a day ago"
        if r.until[s.pool] - r.at < R.LONGEST + GONE:
            return 0, "We stop following this coin too soon"
        total = self.value
        want = total * min(R.MAX_COIN, R.BASE + R.MORE * (support - R.SUPPORT)) * (.5 if v.market == "Falling" else 1)
        cash = self.cash - R.KEEP_CASH * total
        if cash < R.LEAST:
            return 0, "Enough is invested, the rest stays cash"
        chain = R.MAX_CHAIN * total - sum(p.worth for p in self.held if p.chain == s.chain)
        if chain < R.LEAST:
            return 0, "Too much is on one blockchain already"
        dollars = round(min(want, cash, chain), 2)
        if dollars < R.LEAST:
            return 0, "The order would be too small"
        cost = 1 - replay.sell(replay.buy(dollars, s.price, s.liquidity or 0), s.price, s.liquidity) / dollars
        return (0, "Fees and slip would cost too much") if cost > R.MAX_COST else (dollars, None)


@dataclass
class Collective:
    manager: Manager
    luck: list[Manager]
    views: list[tuple[datetime, View]] = field(default_factory=list)
    ends: list[int] = field(default_factory=list)
    curve: list[float] = field(default_factory=list)
    middle: list[float] = field(default_factory=list)

    def step(self, r: Round, bots: list[Player]) -> None:
        if r.at < R.START:
            return
        v = look(r, bots)
        for m in (self.manager, *self.luck):
            m.decide_with(r, v)
        self.views.append((r.at, v))
        self.ends.append(len(self.manager.log or []))
        self.curve.append(round(self.manager.value, 2))
        self.middle.append(round(median(m.value for m in self.luck), 2))


def simulate(rounds: list[Round]) -> tuple[replay.Played, Collective]:
    c = Collective(Manager(NOBODY, log=[]), [Manager(NOBODY, seed=k) for k in range(R.CONTROLS)])
    return replay.simulate(rounds, c.step), c


@lru_cache(maxsize=2)
def _of(paths: tuple[Path, ...]) -> tuple[replay.Played, Collective]:
    return simulate([replay.read(p) for p in paths])


def played(folder: Path) -> tuple[replay.Played, Collective]:
    return _of(tuple(files(folder, bot_rules.START - timedelta(days=1))))


def summary(x: replay.Played, c: Collective) -> dict[str, Any]:
    m, lucky = c.manager, sorted((p.value for p in c.luck), reverse=True)
    last = c.views[-1][1] if c.views else None
    return {"start": R.START.isoformat(), "end": replay.END.isoformat(), "rounds": len(c.views), "last": c.views[-1][0].isoformat() if c.views else None, "over": x.over, "controls": R.CONTROLS,
            "value": round(m.value, 2), "beat": sum(m.value > v for v in lucky), "market": last and last.market, "up": last and last.up, "trust": last.trust if last else {b.id: 1.0 for b in BOTS},
            "luck": {"middle": round(median(lucky), 2), "best": round(lucky[0], 2), "worst": round(lucky[-1], 2), "trades": sum(len(p.done) for p in c.luck)},
            "held": [{"coin": h.name, "chain": h.chain, "bought": h.opened.isoformat(), "put": round(h.cost, 2), "worth": round(h.worth, 2)} for h in m.held], "trades": m.done[-10:][::-1], "done": len(m.done),
            "times": [int(at.timestamp()) for at, _ in c.views], "curve": c.curve, "middle": c.middle, **{k: {n.replace("random bots", "shuffled managers"): ok for n, ok in v.items()} if k == "checks" else v for k, v in replay.verdict(m, sum(m.value > v for v in lucky), x.over).items()}}
