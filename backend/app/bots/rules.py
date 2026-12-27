"""The market bots. Every rule and the finish line were written before the first trade. Never edit a rule: add a new bot with a later start instead.

A bot sees only what the hourly round had seen by then. Its order is filled at the price of the NEXT round, so it can't use a price it has already seen.
"""
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from decimal import Decimal

START = datetime(2026, 12, 28, tzinfo=UTC)
DAYS = 28
POT = 100.0
SLOTS = 2                         # at most 2 coins at once, half the pot each
MIN_POOL = 20_000                 # a smaller pool can't even take a $50 order fairly
AGAIN = timedelta(hours=24)       # the same coin only after this long
LATE = timedelta(hours=3)         # an order waits this long for the next price, then it is cancelled
GONE = timedelta(hours=24)        # a coin no source lists any more for this long is worth nothing
CONTROLS = 100                    # bots that buy at random
CHANCE = 0.25                     # how often a random bot with a free slot buys
NEED_TRADES, NEED_BEAT = 20, 99


@dataclass(frozen=True)
class Seen:
    """What one round knew about one coin. None = the source didn't say."""
    pool: str
    chain: str
    name: str
    at: datetime
    price: float
    liquidity: float | None
    volume: float | None
    hour: float | None   # change in 1 hour, 0.1 = up 10%
    day: float | None    # change in 24 hours
    age: float | None    # hours since the pool was made

    @property
    def turnover(self) -> float | None:
        return self.volume / self.liquidity if self.volume is not None and self.liquidity else None


@dataclass(frozen=True)
class Exit:
    hours: int
    up: float | None = None
    down: float | None = None

    def why(self, change: float, held: timedelta) -> str | None:
        """Checked once an hour, so a fall can go far past the limit before the bot sees it. In real life too."""
        if self.down is not None and change <= self.down:
            return f"Down {-change:.0%}"
        if self.up is not None and change >= self.up:
            return f"Up {change:.0%}"
        return f"{self.hours} hours are over" if held >= timedelta(hours=self.hours) - timedelta(minutes=10) else None


@dataclass(frozen=True)
class Bot:
    id: str
    name: str
    buys: str
    why: str
    wants: Callable[[Seen], bool]
    exit: Exit


def known(*values: float | None) -> bool:
    return all(v is not None for v in values)


BOTS = [
    Bot("rider", "Wave Rider", "A coin that rose 10% or more in the last hour and is up today", "Fast rises sometimes go on for a few hours.",
        lambda s: known(s.hour, s.day) and s.hour >= .10 and s.day > 0, Exit(6, down=-.15)),
    Bot("dip", "Dip Buyer", "A coin that fell 10% or more in the last hour but is still up today", "People who sell in a hurry push the price too low.",
        lambda s: known(s.hour, s.day) and s.hour <= -.10 and s.day > 0, Exit(12, .20, -.15)),
    Bot("crash", "Crash Hunter", "A coin that fell 40% or more today and still has $50,000 in its pool", "Crash Catcher did best on big coins. This tests the idea on trending ones.",
        lambda s: known(s.day, s.liquidity) and s.day <= -.40 and s.liquidity >= 50_000, Exit(24, .40, -.20)),
    Bot("deep", "Deep Water", "A coin with $500,000 or more in its pool, up at least 5% today and not falling now", "Big pools are harder to push around and cost less to trade.",
        lambda s: known(s.liquidity, s.day, s.hour) and s.liquidity >= 500_000 and s.day >= .05 and 0 <= s.hour <= .05, Exit(24, down=-.10)),
    Bot("fresh", "First Day", "A coin whose pool is under 24 hours old and is rising now", "The biggest winners start here. So do most of the total losses.",
        lambda s: known(s.age, s.hour) and s.age < 24 and s.hour > 0, Exit(6, .50, -.25)),
    Bot("old", "Old Survivor", "A coin whose pool is over 30 days old and that is up 10% or more today", "A coin that lived this long is less likely to vanish.",
        lambda s: known(s.age, s.day) and s.age > 720 and s.day >= .10, Exit(24, down=-.10)),
    Bot("busy", "Crowd Follower", "A coin that trades 10 times its pool in a day and is rising now", "Heavy trading shows that many people are looking.",
        lambda s: known(s.turnover, s.hour) and s.turnover >= 10 and s.hour > 0, Exit(6, .30, -.15)),
    Bot("quiet", "Quiet Climber", "A coin with $1 million or more in its pool, little trading, and up 0% to 10% today", "Slow rises get less attention, so they may last longer.",
        lambda s: known(s.turnover, s.day, s.liquidity) and s.liquidity >= 1_000_000 and s.turnover <= 1 and 0 < s.day <= .10, Exit(48, down=-.10)),
    Bot("careful", "Careful Claude", "A coin older than 3 days with $100,000 in its pool, normal trading, up 5% to 50% today and still calm", "Claude's own mix: skip everything extreme.",
        lambda s: known(s.age, s.liquidity, s.turnover, s.day, s.hour) and s.age > 72 and s.liquidity >= 100_000 and 1 <= s.turnover <= 10 and .05 <= s.day <= .50 and 0 <= s.hour <= .08, Exit(12, .25, -.10)),
]


def number(v: str | Decimal | None) -> float | None:
    return None if v is None else float(v)
