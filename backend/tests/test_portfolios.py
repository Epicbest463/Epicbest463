import gzip
import json
from datetime import timedelta
from decimal import Decimal
from pathlib import Path

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.exc import IntegrityError

from app.bots import replay
from app.bots.rules import BOTS, START
from app.collective import manager
from app.collective import rules as R
from app.ingestion import archive
from app.models import Decision, Finding, MarketCondition, Portfolio, PortfolioValue, Position, SimulatedTrade
from app.portfolios import ledger, store
from tests.test_api import api, data  # noqa: F401 - api is a fixture
from tests.test_bots import H, play, player, rnd, seen
from tests.test_collect import Fake, collect

TABLES = (Decision, Position, SimulatedTrade, PortfolioValue, MarketCondition, Finding)


def bumpy(n):
    return play(n, price=lambda i, c: 1 + ((i * 7 + ord(c)) % 13) / 10)


def market(session, tmp_path, n=9):
    """Real saved rounds, moved to after the start, with prices that change."""
    runs, _ = collect(session, Fake("geckoterminal"), [Fake("dexscreener")], force=True)
    path = archive.write(session, runs, tmp_path / "raw")
    body = json.loads(gzip.decompress(path.read_bytes()))
    old = replay.datetime.fromisoformat(body["runs"][0]["started_at"])
    col = body["columns"]
    folder = tmp_path / "market"
    for i in range(n):
        b, move = json.loads(json.dumps(body)), START + i * H + timedelta(minutes=5) - old
        shift = lambda v, move=move: (replay.datetime.fromisoformat(v) + move).isoformat()  # noqa: E731
        for r in b["runs"]:
            r["started_at"], r["finished_at"] = shift(r["started_at"]), shift(r["finished_at"])
        for row in b["snapshots"]:
            row[3] = shift(row[3])
            for k, v in {"price_usd": f"{1 + i % 4 * .3:.2f}", "liquidity_usd": "600000", "volume_24h_usd": "9000000", "change_1h_pct": "4", "change_24h_pct": "12"}.items():
                row[col.index(k)] = v
        for p in b["pools"]:
            p[6] = (START + timedelta(days=9)).isoformat()
        f = folder / f"{START + i * H:%Y/%m/%d/%H}0500.json.gz"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(gzip.compress(json.dumps(b).encode(), mtime=0))
    return folder


def test_writing_things_down_changes_nothing():
    a, b = player(hours=3, up=.2), player(hours=3, up=.2)
    b.log = []
    for r in bumpy(60):
        a.play(r)
        b.play(r)
    assert (a.cash, a.value, a.done, a.left) == (b.cash, b.value, b.done, b.left) and len(b.log) > 60


def test_every_dollar_is_explained():
    p = player(hours=3, up=.2, down=-.1)
    p.log = []
    for r in bumpy(80):
        p.play(r)
        v = p.log[-1]
        assert v["kind"] == "value" and v["cash"] + v["holdings"] == pytest.approx(100 + v["realized"] + v["unrealized"]) and v["realized"] == pytest.approx(sum(t["got"] - t["put"] for t in p.done), abs=.01 * len(p.done) + 1e-6)
    trades = [e for e in p.log if e["kind"] == "trade"]
    assert 100 + sum(t["change"] for t in trades) == pytest.approx(p.cash) and len(trades) > 20
    assert all(t["value"] == pytest.approx(-t["change"] - t["fee"] - t["slip"] if t["side"] == "BUY" else t["change"] + t["fee"] + t["slip"]) and t["fee"] > 0 and t["slip"] >= -1e-9 for t in trades)
    assert p.fees == pytest.approx(sum(t["fee"] for t in trades))


def test_every_order_ends_once_and_every_round_has_a_decision():
    p = player(hours=2)
    p.log = []
    for r in [*bumpy(5), rnd(5), rnd(6, seen(6, "Z", pool=1e5)), rnd(7, seen(7, "Z", pool=1)), rnd(8, gone=["base:Z"])]:
        n = len(p.log)
        p.play(r)
        assert any(e["kind"] == "decision" for e in p.log[n:])
    made = [e["n"] for e in p.log if e["kind"] == "decision"]
    ends = [e["of"] for e in p.log if e["kind"] in ("trade", "cancel")]
    assert made == list(range(1, len(made) + 1)) and len(ends) == len(set(ends)) and "The pool got too small" in [e.get("why") for e in p.log]


def test_an_order_keeps_its_own_number_when_a_coin_is_written_off_in_between():
    p = player(hours=48)
    p.log = []
    p.play(rnd(0, seen(0)))
    p.play(rnd(1, seen(1)))
    p.play(rnd(2, seen(2, "B"), gone=["base:A"]))              # orders B
    p.play(rnd(25.5, seen(25.5, "B"), gone=["base:A"]))        # A is lost for good; B comes too late
    p.play(rnd(26.5, seen(26.5, "B"), gone=["base:A"]))
    by = {e["n"]: e for e in p.log if e["kind"] == "decision"}
    for e in p.log:
        if e["kind"] == "trade":
            assert by[e["of"]]["pool"] == e["pool"] and by[e["of"]]["action"] == ("BUY" if e["side"] == "BUY" else "SELL")
    assert [e["side"] for e in p.log if e["kind"] == "trade"] == ["BUY", "WRITE_OFF", "BUY"] and [by[e["of"]]["pool"] for e in p.log if e["kind"] == "cancel"] == ["base:B"]


def test_the_past_can_not_be_edited(session, tmp_path):
    folder = market(session, tmp_path)
    _, _, w = ledger.record(tmp_path)
    files = sorted((tmp_path / "portfolios").glob("*/*/*/*.json"))
    assert w.new == len(files) == 9 and ledger.record(tmp_path)[2].new == 0
    one = json.loads(files[4].read_text())
    assert one["simulated"] and set(one["portfolios"]) == {b.id for b in BOTS}
    kept = files[4].read_text()
    files[4].write_text(kept.replace("HOLD", "BUY"))
    with pytest.raises(ledger.HistoryChanged):
        ledger.record(tmp_path)
    files[4].write_text(kept)
    # an older round that comes in later is allowed, but never silently
    late = folder / "2026/12/28/023000.json.gz"
    body = json.loads(gzip.decompress((folder / "2026/12/28/020500.json.gz").read_bytes()))
    for r in body["runs"]:
        r["started_at"] = (START + timedelta(hours=2, minutes=30)).isoformat()
    late.write_bytes(gzip.compress(json.dumps(body).encode(), mtime=0))
    _, _, w = ledger.record(tmp_path)
    assert w.new == 1 and w.revised[0] == "2026/12/28/030500" and len(w.revised) == 6 and "Older market data" in (tmp_path / "portfolios/revisions.jsonl").read_text()


def loaded(session, tmp_path, n=30):
    folder = market(session, tmp_path, n)
    x, c, _ = ledger.record(tmp_path)
    store.load(session, x, c, folder)
    return x, c, folder


def test_the_database_says_the_same_as_the_bots(session, tmp_path, api):  # noqa: F811
    x, c, folder = loaded(session, tmp_path)
    count = lambda: [session.scalar(select(func.count()).select_from(t)) for t in TABLES]  # noqa: E731
    before = count()
    store.load(session, x, c, folder)
    assert count() == before and before[3] == 9 * 30 + 18 and min(before) > 0
    got = {p["slug"]: p for p in data(api, "/portfolios")}
    for p in (*x.bots, c.manager):
        o = got[p.bot.id]
        assert float(o["value"]) == pytest.approx(p.value) and o["finished"] == len(p.done) and o["simulated"] and float(o["fees_paid"]) == pytest.approx(p.fees) and sum(o["decisions"].values()) == p.decided
    slug = max(got, key=lambda s: got[s]["finished"])
    assert got[slug]["finished"] and data(api, f"/portfolios/{slug}/transactions")[0]["coin"]
    assert data(api, f"/portfolios/{slug}/decisions", limit=1)[0]["n"] == sum(got[slug]["decisions"].values())
    assert {d["action"] for d in data(api, f"/portfolios/{slug}/decisions", action="SELL")} == {"SELL"}
    assert api.get("/api/v1/portfolios/nobody/decisions").status_code == 404


def test_a_coin_this_database_never_saw_is_looked_up_in_the_files(session, tmp_path):
    x, c, folder = loaded(session, tmp_path)
    session.execute(text("TRUNCATE pools CASCADE"))
    session.commit()
    assert store.load(session, x, c, folder) > 0


@pytest.mark.parametrize("bad", ["money from nowhere", "another's decision", "twice", "same coin twice", "negative cash"])
def test_the_database_refuses_double_counting(session, tmp_path, bad):
    loaded(session, tmp_path)
    t = session.scalars(select(SimulatedTrade).filter_by(side="BUY")).first()
    pos = session.get(Position, (t.portfolio_id, t.opened_by))
    other = session.scalars(select(Portfolio.id).where(Portfolio.id != t.portfolio_id)).first()
    copy = lambda o, **kw: type(o)(**{c.key: getattr(o, c.key) for c in o.__table__.columns} | kw)  # noqa: E731
    v = session.scalars(select(PortfolioValue)).first()
    new = {"money from nowhere": lambda: copy(v, at=v.at + timedelta(days=99), cash=v.cash + 5),
           "another's decision": lambda: copy(t, portfolio_id=other, decision_n=9999),
           "twice": lambda: copy(t),
           "same coin twice": lambda: copy(pos, opened_by=session.scalars(select(Decision.n).where(Decision.portfolio_id == t.portfolio_id, Decision.n != pos.opened_by)).first(), closed_at=None, got=None),
           "negative cash": lambda: copy(v, at=v.at + timedelta(days=99), cash=Decimal(-5), holdings=v.holdings + v.cash + 5)}[bad]()
    if bad == "same coin twice":
        pos.closed_at = pos.got = None
        session.flush()
    session.expunge(t) if bad == "twice" else None
    session.add(new)
    with pytest.raises(IntegrityError):
        session.flush()


def test_the_real_record_matches_the_real_market_files():
    root = Path(__file__).parents[2] / "data"
    if not (root / "portfolios").exists():
        pytest.skip("no record yet")
    market_files = archive.files(root / "market", START - timedelta(days=1))
    for r in ledger.of_rounds(*manager.played(root / "market"), market_files):
        f = root / "portfolios" / f"{r['file']}.json"
        if f.exists() and json.loads(f.read_text())["data"] == r["data"]:
            assert json.loads(f.read_text()) == json.loads(json.dumps(r))


def test_the_record_of_a_round_shows_the_findings_behind_the_choice(session, tmp_path):
    loaded(session, tmp_path)
    old, new = (json.loads((tmp_path / f"portfolios/2026/12/28/{h}0500.json").read_text()) for h in (11, 12))
    assert "findings" not in old and "collective" not in old["portfolios"] and new["market"]["condition"] == "Rising" and set(new["trust"]) == {b.id for b in BOTS}
    first = new["portfolios"]["collective"][0]
    assert first["action"] == "BUY" and first["saw"]["bots"] == new["findings"][first["pool"]] and len(first["saw"]["bots"]) >= 2


def test_everyone_is_compared_from_the_same_moment(session, tmp_path, api):  # noqa: F811
    x, c, _ = loaded(session, tmp_path)
    j = data(api, "/portfolios/compare")
    assert len(j["portfolios"]) == 10 and j["rounds"] == 18 == sum(j["conditions"].values()) and j["since"].startswith("2026-12-28T12:05")
    for q in j["portfolios"]:
        assert float(q["value"]) - float(q["base"]) == pytest.approx(float(q["realized"]) + float(q["unrealized"])) and q["total_return"] == pytest.approx(float(q["value"]) / float(q["base"]) - 1, abs=1e-5)
        whole = 1.0
        for m in q["markets"].values():
            whole *= 1 + m["change"]
        assert whole - 1 == pytest.approx(q["total_return"], abs=1e-4) and sum(m["rounds"] for m in q["markets"].values()) == 17
    bot, p = next(q for q in j["portfolios"] if q["slug"] == "deep"), next(p for p in x.bots if p.bot.id == "deep")
    assert float(bot["base"]) == pytest.approx([e for e in p.log if e["kind"] == "value"][12]["cash"] + [e for e in p.log if e["kind"] == "value"][12]["holdings"]) and float(next(q for q in j["portfolios"] if q["kind"] == "collective")["base"]) == 100
    assert bot["finished"] == sum(t["sold"] > j["since"].replace("Z", "+00:00") for t in p.done)
    r = data(api, "/research/collective")
    assert r["value"] == round(c.manager.value, 2) and r["rounds"] == 18


def test_nobody_is_compared_before_the_collective_starts(session, tmp_path, api):  # noqa: F811
    loaded(session, tmp_path, 5)
    j = data(api, "/portfolios/compare")
    assert j["since"] is None and j["portfolios"] == [] and j["start"].startswith("2026-12-28T12:00") and R.POT == 100
    me = next(p for p in data(api, "/portfolios") if p["kind"] == "collective")
    assert float(me["value"]) == 100 and me["at"] is None and data(api, "/research/collective")["rounds"] == 0
