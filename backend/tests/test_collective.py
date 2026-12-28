import hashlib
from collections import Counter
from datetime import timedelta
from pathlib import Path

import pytest

from app.bots import replay
from app.bots.rules import BOTS, Seen
from app.collective import manager
from app.collective import rules as R
from app.collective.manager import Manager, View

H = timedelta(hours=1)
FROZEN = "38f940b6fb9778a580cb0806581e4a7768548378bdc5877a5cd10920273025c2"


def test_the_rules_are_never_edited():
    """If this fails, a rule was changed after it was written. Put it back, and make a second manager instead."""
    assert hashlib.sha256(Path(R.__file__).read_bytes()).hexdigest() == FROZEN


def coin(i, name="A", price=1.0, pool=1e6, volume=1e6, chain="base", **kw):
    return Seen(**{"pool": f"{chain}:{name}", "chain": chain, "name": name, "at": R.START + i * H, "price": price, "liquidity": pool, "volume": volume, "hour": .02, "day": .1, "age": 100.0, **kw})


def rnd(i, *coins, gone=(), days=9):
    at = R.START + i * H
    return replay.Round(at, {c.pool: c for c in coins}, set(gone), {k: at + timedelta(days=days) for k in {c.pool for c in coins} | set(gone)})


def view(market="Rising", trust=None, **found):
    return View(market, .6, 50, {f"base:{k}" if ":" not in k else k: v for k, v in found.items()}, {b.id: 1.0 for b in BOTS} | (trust or {}))


def me():
    return Manager(manager.NOBODY, log=[])


def last(m, kind="decision"):
    return [e for e in m.log if e["kind"] == kind][-1]


TWO, THREE = ["deep", "careful"], ["deep", "careful", "old"]


def test_it_needs_two_bots_and_its_money_is_its_own():
    m = me()
    m.decide_with(rnd(0, coin(0)), view(A=["deep"]))
    assert last(m)["action"] == "HOLD" and last(m)["why"] == "No new coin is found by 2 bots"
    m.decide_with(rnd(1, coin(1)), view(A=TWO))
    assert last(m)["action"] == "BUY" and last(m)["saw"]["bots"] == TWO and m.cash == 100
    m.decide_with(rnd(2, coin(2, price=2)), view(A=TWO))                    # filled a round later, at the new price
    assert m.cash == 85 and m.held[0].price == 2 and last(m, "trade")["fee"] == pytest.approx(.3)
    assert "less than 18 hours" in last(m)["why"]


def test_more_bots_buy_more_and_a_falling_market_less():
    for found, market, dollars in ((TWO, "Rising", 15), (THREE, "Mixed", 20), ([b.id for b in BOTS], "Rising", 25), (THREE, "Falling", 10), (TWO, "Falling", None), (THREE, "Unknown", None)):
        m = me()
        m.decide_with(rnd(0, coin(0)), view(market, A=found))
        assert (list(m.asked.values()) or [None])[0] == dollars, (found, market)


@pytest.mark.parametrize("bad, why", [({"pool": 40_000}, "too small"), ({"volume": 1000}, "barely traded"), ({"volume": None}, "barely traded")])
def test_it_leaves_coins_it_could_not_sell_well(bad, why):
    m = me()
    m.decide_with(rnd(0, coin(0, **bad)), view(A=THREE))
    assert why in last(m)["why"] and m.cash == 100
    m.decide_with(rnd(1, coin(1, **bad), coin(1, "B")), view(A=THREE, B=TWO))    # and takes the next best
    assert last(m)["pool"] == "base:B"


def test_costs_and_coins_we_stop_following(monkeypatch):
    m = me()
    m.decide_with(rnd(0, coin(0), days=2), view(A=THREE))
    assert "stop following" in last(m)["why"]
    monkeypatch.setattr(replay, "fee", lambda n: n * .04)
    m.decide_with(rnd(1, coin(1)), view(A=THREE))
    assert last(m)["why"] == "Fees and slip would cost too much"


def test_it_keeps_cash_and_never_puts_too_much_on_one_chain_or_coin():
    m, names = me(), "ABCDEFGH"
    for i in range(0, 60):
        found = {(f"solana:{n}" if n in "EFGH" else n): [b.id for b in BOTS] for n in names}
        coins = [coin(i, n, chain="solana" if n in "EFGH" else "base", volume=1e6 + 1000 * (8 - k)) for k, n in enumerate(names)]
        m.decide_with(rnd(i, *coins), view(**found))
        put, total = Counter(), m.value
        for p in m.held:
            put[p.chain] += p.worth
            assert p.worth <= .26 * total
        assert m.cash >= .19 * total and max(put.values(), default=0) <= .51 * total and len(put) <= 2
    assert min(m.asked.values()) < 10 < max(m.asked.values()) == 25        # the last order was cut to keep a fifth in cash


def test_profits_go_to_cash_and_are_not_spent_at_once():
    m = me()
    for i, price in enumerate((1, 1, 1.6, 1.6)):
        m.decide_with(rnd(i, coin(i, price=price), coin(i, "B")), view(A=THREE))
    assert not m.held and m.cash > 105 and last(m, "trade")["side"] == "SELL" and not m.orders and "less than 18 hours" in last(m)["why"]
    m.decide_with(rnd(20, coin(20)), view(A=THREE))
    assert last(m)["why"] == "It sold this coin less than a day ago"


@pytest.mark.parametrize("change, i, found, why", [({"price": .7}, 5, TWO, "Down 30%"), ({"pool": 4e5}, 5, TWO, "Its pool lost half of its money"), ({}, 50, ["deep"], "After 48 hours, too few bots still find it"), ({}, 50, TWO, None), ({}, 74, TWO, "72 hours are over")])
def test_why_it_sells(change, i, found, why):
    m = me()
    m.decide_with(rnd(0, coin(0)), view(A=TWO))
    m.decide_with(rnd(1, coin(1)), view(A=TWO))
    m.decide_with(rnd(i, coin(i, **change)), view(A=found))
    assert m.held[0].selling == why


def test_a_proven_bot_counts_more_and_a_losing_one_less():
    t = lambda move, n: [{"put": 50, "got": 50 * (1 + move)}] * n  # noqa: E731
    assert [R.trust(t(m, n)) for m, n in ((.5, 19), (-.5, 19), (.5, 20), (.05, 20), (-.05, 20), (-.5, 20))] == [1, 1, 2, pytest.approx(1.5), pytest.approx(.5), 0]
    m = me()
    m.decide_with(rnd(0, coin(0)), view(A=TWO, trust={"deep": .5}))
    assert last(m)["action"] == "HOLD"


def test_the_market():
    up = lambda n: [.1] * n + [-.1] * (100 - n)  # noqa: E731
    assert [R.condition(up(n))[0] for n in (55, 54, 41, 40)] == ["Rising", "Mixed", "Mixed", "Falling"] and R.condition([.1] * 19) == ("Unknown", None)


def month(n=80, seed=1):
    import random
    g, price, rounds = random.Random(seed), {}, []
    for i in range(n):
        coins = []
        for k in range(30):
            move = g.gauss(0, .05)
            price[k] = price.get(k, 1) * (1 + move)
            coins.append(coin(i, f"C{k}", price[k], pool=6e5 if k % 5 else 3e4, hour=move, day=g.gauss(.1, .2), age=100.0 + 1000 * (k % 2), volume=9e6 if k % 3 else 1e6))
        rounds.append(rnd(i, *coins))
    return rounds


def test_it_changes_nothing_for_the_bots_and_every_run_is_the_same():
    alone = replay.simulate(month())
    x, c = manager.simulate(month())
    assert [(p.value, p.done, p.log) for p in x.bots] == [(p.value, p.done, p.log) for p in alone.bots] and x.curve == alone.curve
    _, again = manager.simulate(month())
    assert again.manager.log == c.manager.log and [m.value for m in again.luck] == [m.value for m in c.luck] and c.manager.done and len({m.value for m in c.luck}) > 50


def test_it_never_sees_the_future():
    _, short = manager.simulate(month(40))
    _, long = manager.simulate(month(80))
    assert long.manager.log[:len(short.manager.log)] == short.manager.log


def test_shuffling_keeps_the_findings_but_moves_them():
    r = month(1)[0]
    real = {f"base:C{k}": float(k % 4) for k in range(30)}
    a = manager.shuffled(1, r, real)
    assert sorted(a.values()) == sorted(real.values()) and a != real and a == manager.shuffled(1, r, real) != manager.shuffled(2, r, real)
    small = {k for k, s in r.seen.items() if not manager.safe(s)}
    assert sorted(a[k] for k in small) == sorted(real[k] for k in small) and small


def test_the_summary_is_honest_before_the_first_round():
    j = manager.summary(*manager.simulate([]))
    assert (j["value"], j["rounds"], j["market"], j["passed"], j["done"]) == (100, 0, None, None, 0) and "Beats 99 of 100 shuffled managers" in j["checks"]
