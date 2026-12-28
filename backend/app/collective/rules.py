"""The portfolio manager's rules. All of it was written before its first trade. Never edit it: make a second manager with a later start instead.

It has its own fake $100. It reads what the 9 bots found, never touches their money, and decides once per round: sell, buy one coin, or keep its cash.
"""
from datetime import UTC, datetime, timedelta

START = datetime(2026, 12, 28, 12, tzinfo=UTC)
POT = 100.0
CONTROLS = 100                    # managers with the same rules, but with the bots' findings shuffled over the coins

# How much a bot's word counts
PROVEN = 20                       # until a bot has this many finished trades it counts as 1, like every other
TRUST = 10.0                      # after that: 1 + its average result per trade times this, from 0 (loses 10%) to 2 (gains 10%)

# The market, from all coins we follow with a real pool
FEW = 20                          # fewer coins than this: can't judge
RISING, FALLING = 0.55, 0.40      # share of coins that rose in the last hour

# What it may buy
SUPPORT = 2.0                     # bots that must find the same coin
SUPPORT_FALLING = 3.0             # when most coins fall
MIN_POOL = 50_000
MIN_VOLUME = 100_000              # traded in 24 hours
MAX_COST = 0.05                   # buying and selling again may cost this much, fees and slip together
LEAST = 5.0                       # smallest order
PAUSE = timedelta(hours=18)       # between two buys. An order this small pays 2%, so buying and selling costs about 4%

# How much
BASE, MORE = 0.15, 0.05           # part of the portfolio at the least support, and for each bot more. Half of it when most coins fall
MAX_COIN, MAX_CHAIN = 0.25, 0.50
KEEP_CASH = 0.20

# When it sells
DOWN, UP = -0.20, 0.50
CHECK = timedelta(hours=48)       # after this it stays only while enough bots still find it
LONGEST = timedelta(hours=72)
DRAINED = 0.5                     # sells when this part of the pool is left

ABOUT = "Weighs what all 9 bots find, the market, the risk and the costs, and decides with its own money"


def trust(trades: list[dict]) -> float:
    if len(trades) < PROVEN:
        return 1.0
    return min(2.0, max(0.0, 1 + TRUST * sum(t["got"] / t["put"] - 1 for t in trades) / len(trades)))


def condition(hours: list[float]) -> tuple[str, float | None]:
    if len(hours) < FEW:
        return "Unknown", None
    up = sum(h > 0 for h in hours) / len(hours)
    return "Rising" if up >= RISING else "Falling" if up <= FALLING else "Mixed", round(up, 4)
