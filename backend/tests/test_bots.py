import hashlib
import json
from datetime import timedelta
from pathlib import Path

import pytest

from app.bots import replay, rules
from app.bots.replay import Player, Round, buy, read, sell
from app.bots.rules import BOTS, START, Bot, Exit, Seen
from app.ingestion import archive
from app.ingestion.collect import collect
from tests.test_collect import Fake

H = timedelta(hours=1)
FROZEN = "badf4386ca83ee797b79cf44186564d010cddaea90eaa563ed8cdfa5ebdc7e35"


def test_the_rules_are_never_edited():
    """If this fails, a rule was changed after it was written. Put it back, and add a new bot instead."""
    assert hashlib.sha256(Path(rules.__file__).read_bytes()).hexdigest() == FROZEN


def seen(i, name="A", price=1.0, pool=1e6, **kw):
    return Seen(**{"pool": "base:" + name, "chain": "base", "name": name, "at": START + i * H, "price": price, "liquidity": pool, "volume": 1e6, "hour": .2, "day": .2, "age": 100.0, **kw})


def rnd(i, *coins, gone=(), until=None):
    names = {s.pool for s in coins} | set(gone)
    return Round(START + i * H, {s.pool: s for s in coins}, set(gone), {n: until or START + 200 * H for n in names})


def player(**kw):
    return Player(Bot("x", "X", "Anything", "", lambda s: True, Exit(**{"hours": 6, **kw})))


def test_a_trade_costs_fees_and_moves_a_small_pool():
    big, small = (sell(buy(50, 2.0, p), 2.0, p) for p in (1e9, 20_000))
    assert big == pytest.approx(50 - .95 - fee_after(50 - .95), abs=.01) and small < big - .4 and sell(1, 1, None) == sell(1, 1, 0) == 0


def fee_after(n):
    return replay.fee(n)


def test_an_order_gets_the_next_price_not_the_one_it_saw():
    p = player()
    p.play(rnd(0, seen(0, price=1)))
    assert not p.held and p.value == 100
    p.play(rnd(1, seen(1, price=2)))
    assert p.held[0].price == 2 and p.held[0].cost == 50 and 97 < p.value < 98.5


def test_selling_also_waits_one_round_and_can_be_worse_than_the_limit():
    p = player(down=-.15)
    for i, price in enumerate((1, 1, .8, .5)):
        p.play(rnd(i, seen(i, price=price)))
    assert not p.held and p.done[0]["sell"] == "Down 20%" and 23 < p.done[0]["got"] < 24.5
    p.play(rnd(4, seen(4)))
    assert not p.orders  # the same coin only after a day


def test_time_is_up_and_profit_is_taken():
    p = player(hours=2)
    for i in range(5):
        p.play(rnd(i, seen(i)))
    assert p.done[0]["sell"] == "2 hours are over"
    p = player(up=.2)
    for i, price in enumerate((1, 1, 1.5, 1.5)):
        p.play(rnd(i, seen(i, price=price)))
    assert p.done[0]["got"] > 70 and p.cash > 115


def test_a_coin_that_disappears_is_a_total_loss_but_a_missed_look_is_not():
    p = player()
    for i in range(2):
        p.play(rnd(i, seen(i)))
    before = p.value
    p.play(rnd(2))
    assert p.value == before and p.held  # we don't know, so nothing changes
    p.play(rnd(3, gone=["base:A"]))
    assert p.held[0].worth == 0 and p.value == 50 and not p.done
    p.play(rnd(26, gone=["base:A"]))
    assert p.done[0]["got"] == 0 and p.cash == 50 and not p.held


def test_bad_or_late_orders_are_cancelled():
    for later in (rnd(4, seen(4)), rnd(1), rnd(1, seen(1, pool=100)), rnd(1, seen(1, pool=None))):
        p = player()
        p.play(rnd(0, seen(0)))
        p.play(later)
        assert not p.held and p.cash == 100
    p = player()
    p.play(rnd(0, seen(0), until=START + 20 * H))
    assert not p.orders  # we stop watching before it could sell


def test_never_more_than_two_coins_and_never_below_zero():
    p = player(hours=1)
    for i in range(60):
        p.play(rnd(i, *(seen(i, n, price=1 if i % 2 else .3) for n in "ABCDEFGHIJKLMNOPQRSTUVWXYZ")))
        assert len(p.held) <= 2 and p.cash >= 0 and p.value == pytest.approx(p.cash + sum(h.worth for h in p.held))
    assert len(p.done) > 20 and p.value == pytest.approx(100 + sum(t["got"] - t["put"] for t in p.done) + sum(h.worth - h.cost for h in p.held), abs=.2)


def test_no_bot_buys_on_what_it_does_not_know():
    s = seen(0, hour=None, day=None, volume=None, age=None)
    assert not any(b.wants(s) for b in BOTS)
    want = {"rider": {}, "dip": {"hour": -.1}, "crash": {"day": -.5}, "deep": {"hour": 0.}, "fresh": {"age": 2.}, "old": {"age": 800.}, "busy": {"volume": 2e7}, "quiet": {"day": .05, "volume": 1e5}, "careful": {"hour": .01}}
    assert all(next(b for b in BOTS if b.id == k).wants(seen(0, **v)) for k, v in want.items()) and len(want) == len(BOTS)


def play(n, first=0, price=lambda i, c: 1.0):
    return [rnd(i, *(seen(i, c, price=price(i, c)) for c in "ABCDEF")) for i in range(first, first + n)]


def test_looking_further_ahead_never_changes_the_past():
    bumpy = play(80, price=lambda i, c: 1 + ((i * 7 + ord(c)) % 13) / 10)
    a, b = replay.replay(bumpy[:50]), replay.replay(bumpy)
    assert all(b["curve"][k][:50] == v for k, v in a["curve"].items()) and a == replay.replay(bumpy[:50])


def test_the_test_starts_and_stops_on_time():
    r = replay.replay(play(3, -5))
    assert r["rounds"] == 0 and r["last"] is None and {b["value"] for b in r["bots"]} == {100} and all(b["passed"] is None for b in r["bots"])
    r = replay.replay([*play(5), *play(3, 28 * 24)])
    assert r["rounds"] == 5 and r["over"] and all(b["passed"] is False for b in r["bots"]) and r["luck"]["trades"] == 0


def test_passing_needs_all_four():
    p = player()
    p.cash, p.done = 150, [{"got": 51, "put": 50}] * 20
    assert replay.verdict(p, 99, True)["passed"] and not replay.verdict(p, 98, True)["passed"] and replay.verdict(p, 99, False)["passed"] is None
    p.done = [{"got": 51, "put": 50}] * 19
    assert not replay.verdict(p, 99, True)["passed"]
    p.done = [{"got": 101, "put": 50}, *p.done]
    assert not replay.verdict(p, 99, True)["passed"]


def test_a_real_file_is_read_as_the_bots_need_it(session, tmp_path):
    for hide, down, gone in (([3], [], 1), ([3], ["base"], 0)):
        runs, _ = collect(session, Fake("geckoterminal", hide=hide), [Fake("dexscreener", hide=hide, down=down)], force=True)
        r = read(archive.write(session, runs, tmp_path))
        assert len([k for k in r.seen if k.startswith("base")]) in (9, 10) and len([k for k in r.gone if k.startswith("base")]) == gone
        s = next(iter(r.seen.values()))
        assert s.price == 1.5 and s.liquidity == 0 and s.volume is None and s.hour is None and r.until[s.pool] > r.at
    assert json.dumps(replay.from_files(tmp_path))
