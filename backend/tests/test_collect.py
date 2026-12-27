import json
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from app.api.main import app
from app.db import get_session, make_engine
from app.ingestion import archive, report, store
from app.ingestion.collect import FIRST_ROUND, FOLLOW, LOCK, collect
from app.models import DataQualityCheck, IngestionRun, MarketSnapshot, Pool
from app.providers.base import Answer, Coin, Observation, ProviderError

LIVE = ["solana", "ethereum", "bnb", "base"]
B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def addr(chain, n):
    if chain != "solana":
        return f"0x{n:040x}"
    v, out = (1 << 250) + n, ""
    while v:
        v, r = divmod(v, 58)
        out = B58[r] + out
    return out


def obs(chain, n, **kw):
    return Observation(**{"chain": chain, "pool": addr(chain, 1000 + n), "venue": "uni", "base": Coin(addr(chain, 1 + n), f"C{n}"), "quote": Coin(addr(chain, 999), "USD"), "price_usd": Decimal("1.5"), "liquidity_usd": Decimal(0), **kw})


class Fake:
    batch = 30

    def __init__(self, slug, down=(), hide=(), bad=0, price=None, trend=20, boom=()):
        self.slug, self.down, self.hide, self.bad, self.price, self.trend, self.boom, self.shift = slug, set(down), set(hide), bad, price, trend, set(boom), 0

    def trending(self, chain):
        if chain in self.down:
            raise ProviderError(self.slug, "timeout, after 5 tries")
        return Answer([obs(chain, self.shift + i) for i in range(self.trend)], [])

    def pools(self, chain, addresses):
        if chain in self.down:
            raise ProviderError(self.slug, "timeout, after 5 tries")
        if chain in self.boom:
            raise RuntimeError("a mistake in the code")
        found = [obs(chain, n) for n in range(100) if addr(chain, 1000 + n) in addresses and n not in self.hide]
        return Answer([replace(o, price_usd=self.price or o.price_usd) for o in found[self.bad:]], [("BadRecord: no price", {"x": Decimal("1.0")})] * min(self.bad, len(found)))


def go(session, gecko=None, dex=None, **kw):
    runs, skipped = collect(session, gecko or Fake("geckoterminal"), [dex or Fake("dexscreener")], **kw)
    return {(r.kind, *_names(session, r)): r for r in runs}, skipped


def _names(session, r):
    return session.execute(text("SELECT c.slug, p.slug FROM chains c, providers p WHERE c.id=:c AND p.id=:p"), {"c": r.chain_id, "p": r.provider_id}).one()


def rows(session, model=MarketSnapshot):
    return session.scalar(select(func.count()).select_from(model))


def test_a_good_round(session):
    runs, skipped = go(session)
    assert skipped is None and {r.status for r in runs.values()} == {"SUCCESS"} and len(runs) == 12
    assert rows(session) == 2 * 4 * FIRST_ROUND
    s = session.scalars(select(MarketSnapshot)).first()
    assert s.liquidity_usd == 0 and s.market_cap_usd is None


def test_one_provider_down_on_one_chain_hurts_only_that_part(session):
    runs, _ = go(session, dex=Fake("dexscreener", down=["bnb"]))
    bad = runs["snapshots", "bnb", "dexscreener"]
    assert bad.status == "FAILED" and bad.errors == [{"reason": "timeout, after 5 tries", "times": 1}] and bad.missing == FIRST_ROUND
    assert [k for k, r in runs.items() if r.status != "SUCCESS"] == [("snapshots", "bnb", "dexscreener")]
    assert report.total([r.status for r in runs.values()]) == "PARTIAL_SUCCESS"
    assert not session.scalars(select(DataQualityCheck).filter_by(check_name="not_listed")).all()


def test_everything_down_is_failed(session):
    runs, _ = go(session, Fake("geckoterminal", down=LIVE), Fake("dexscreener", down=LIVE))
    assert report.total([r.status for r in runs.values()]) == "FAILED" and rows(session) == 0


def test_a_mistake_in_the_code_is_recorded_and_the_rest_goes_on(session):
    runs, _ = go(session, dex=Fake("dexscreener", boom=["solana"]))
    assert runs["snapshots", "solana", "dexscreener"].status == "FAILED" and "a mistake" in runs["snapshots", "solana", "dexscreener"].errors[0]["reason"]
    assert runs["snapshots", "base", "dexscreener"].status == "SUCCESS"


def test_bad_records_make_it_partial_and_are_kept(session):
    runs, _ = go(session, dex=Fake("dexscreener", bad=2))
    r = runs["snapshots", "base", "dexscreener"]
    assert (r.status, r.saved, r.rejected) == ("PARTIAL_SUCCESS", FIRST_ROUND - 2, 2)
    assert session.scalars(select(DataQualityCheck).filter_by(check_name="bad_record", run_id=r.id)).first().record == {"x": "1.0"}


def test_a_pool_that_disappears_is_counted_and_still_followed(session):
    go(session)
    later = datetime.now(UTC) + timedelta(hours=1)
    runs, _ = go(session, dex=Fake("dexscreener", hide=[3]), now=later)
    r = runs["snapshots", "base", "dexscreener"]
    assert (r.status, r.missing, r.processed) == ("SUCCESS", 1, FIRST_ROUND + 1)
    assert len(session.scalars(select(DataQualityCheck).filter_by(check_name="not_listed")).all()) == 4
    assert any(p.address == addr("base", 1003) for p in store.followed(session, "base", later + timedelta(hours=1)))


def test_pools_are_followed_for_a_fixed_time(session):
    go(session)
    end = session.scalars(select(Pool.followed_until)).first()
    assert len(store.followed(session, "base", end - timedelta(minutes=1))) == FIRST_ROUND and not store.followed(session, "base", end)
    assert end - session.scalars(select(Pool.first_seen_at)).first() == FOLLOW


def test_never_more_pools_than_the_limit(session, monkeypatch):
    MAX_POOLS = 13
    monkeypatch.setattr("app.ingestion.collect.MAX_POOLS", MAX_POOLS)
    g, now = Fake("geckoterminal"), datetime.now(UTC)
    for i in range(MAX_POOLS - FIRST_ROUND + 2):
        g.shift = i * 2
        runs, _ = go(session, g, now=now + timedelta(hours=i))
    assert len(store.followed(session, "base", now + timedelta(hours=i))) == MAX_POOLS
    assert runs["find_pools", "base", "geckoterminal"].status == "SKIPPED"


def test_a_pool_that_trends_again_is_followed_again(session):
    go(session)
    first = session.scalars(select(Pool.first_seen_at)).first()
    go(session, now=first + FOLLOW + timedelta(hours=1))
    assert len(store.followed(session, "base", first + FOLLOW + timedelta(days=1))) == FIRST_ROUND and set(session.scalars(select(Pool.first_seen_at))) == {first}


def test_the_newest_file_is_enough_to_carry_on(session, tmp_path):
    now = datetime.now(UTC)
    collect(session, Fake("geckoterminal"), [Fake("dexscreener")], now=now)
    archive.write(session, collect(session, Fake("geckoterminal", down=LIVE), [Fake("dexscreener", down=LIVE)], now=now + timedelta(hours=1))[0], tmp_path)
    session.execute(text("TRUNCATE ingestion_runs, pools, venues, market_snapshots, data_quality_checks CASCADE"))
    session.commit()
    session.expunge_all()
    archive.restore(session, tmp_path)
    assert all(len(store.followed(session, c, now + timedelta(hours=2))) == FIRST_ROUND for c in LIVE)


def test_too_soon_or_busy_is_skipped(session, engine):
    go(session)
    n = rows(session)
    assert go(session) == ({}, "The last round was less than 20 minutes ago")
    with engine.connect() as other:
        other.execute(text("SELECT pg_advisory_lock(:k)"), {"k": LOCK})
        assert go(session, force=True) == ({}, "Another round is still busy")
        other.execute(text("SELECT pg_advisory_unlock_all()"))
    assert rows(session) == n and go(session, force=True)[1] is None


def test_a_run_that_was_killed_becomes_failed(session):
    dead = IngestionRun(id=uuid4(), kind="snapshots", status="RUNNING", started_at=datetime.now(UTC) - timedelta(hours=1), **store.ids(session, "base", "dexscreener"))
    session.add(dead)
    session.commit()
    go(session)
    session.refresh(dead)
    assert dead.status == "FAILED" and dead.errors[0]["reason"] == "Stopped before it finished"


def test_providers_that_disagree_are_noted(session):
    go(session, dex=Fake("dexscreener", price=Decimal(3)))
    assert len(session.scalars(select(DataQualityCheck).filter_by(check_name="providers_disagree")).all()) == 4 * FIRST_ROUND


def dump(session):
    q = """SELECT c.slug, p.address, v.slug, a.address, a.symbol, r.id, r.status, r.errors::text, s.seen_at, s.price_usd::text, s.liquidity_usd::text, s.market_cap_usd::text, s.trades_24h, p.followed_until, p.first_seen_at
    FROM market_snapshots s JOIN pools p ON p.id=s.pool_id JOIN chains c ON c.id=p.chain_id JOIN venues v ON v.id=p.venue_id JOIN assets a ON a.id=s.asset_id JOIN ingestion_runs r ON r.id=s.run_id ORDER BY 1,2,6"""
    checks = "SELECT d.check_name, d.severity, d.reason, d.record::text, d.run_id, p.address FROM data_quality_checks d LEFT JOIN pools p ON p.id=d.pool_id ORDER BY 1,3,4,5,6"
    runs = "SELECT id, kind, status, processed, saved, rejected, missing, errors::text, note, started_at, finished_at FROM ingestion_runs ORDER BY 1"
    return [session.execute(text(x)).all() for x in (q, checks, runs)]


def test_the_database_can_be_rebuilt_from_the_files(session, tmp_path):
    now = datetime.now(UTC)
    for i in range(2):
        runs, _ = collect(session, Fake("geckoterminal", hide=[1]), [Fake("dexscreener", bad=1, down=["base"], price=Decimal("0.000000000000000000001234567890123"))], now=now + timedelta(hours=i))
        archive.write(session, runs, tmp_path)
    before = dump(session)
    assert before[0] and before[1] and archive.restore(session, tmp_path) == 0
    session.execute(text("TRUNCATE ingestion_runs, pools, venues, market_snapshots, data_quality_checks, asset_metadata_history CASCADE"))
    session.execute(text("DELETE FROM assets WHERE NOT is_native"))
    session.commit()
    session.expunge_all()
    assert archive.restore(session, tmp_path) == 2 and dump(session) == before
    assert archive.restore(session, tmp_path) == 0


def test_old_files_can_be_left_out(tmp_path):
    for d in ("2026/12/01", "2026/12/27"):
        (tmp_path / d).mkdir(parents=True)
        (tmp_path / d / "000000.json.gz").touch()
    assert len(archive.files(tmp_path, datetime(2026, 12, 20, tzinfo=UTC))) == 1 and len(archive.files(tmp_path)) == 2


@pytest.mark.parametrize(("parts", "whole"), [(["SUCCESS", "SKIPPED"], "SUCCESS"), (["SKIPPED"], "SKIPPED"), (["SUCCESS", "FAILED"], "PARTIAL_SUCCESS"), (["FAILED", "SKIPPED"], "FAILED"), (["PARTIAL_SUCCESS", "FAILED"], "PARTIAL_SUCCESS")])
def test_the_result_of_a_round(parts, whole):
    assert report.total(parts) == whole


def test_the_report_keeps_the_last_good_time(session, tmp_path):
    f = tmp_path / "market.json"
    report.from_runs(session, collect(session, Fake("geckoterminal"), [Fake("dexscreener")])[0], f)
    good = json.loads(f.read_text())
    report.write(f, "FAILED", errors=[{"provider": "job", "what": "x", "n": 1}])
    now = json.loads(f.read_text())
    assert good["status"] == "SUCCESS" and good["saved"] == 80 and now["lastOk"] == good["lastOk"] and [x[1] for x in now["log"]] == ["SUCCESS", "FAILED"]


@pytest.fixture
def api(session):
    app.dependency_overrides[get_session] = lambda: session
    yield TestClient(app)
    app.dependency_overrides.clear()


def test_api_status(api, session):
    assert api.get("/api/v1/system/status").json()["status"] == "no data"
    go(session, dex=Fake("dexscreener", down=["base"]))
    j = api.get("/api/v1/system/status").json()
    bad = [x for x in j["jobs"] if x["status"] == "FAILED"]
    assert j["status"] == "attention" and len(j["jobs"]) == 12 and [(x["chain"], x["provider"], x["last_success"], x["stale"]) for x in bad] == [("base", "dexscreener", None, True)]
    session.execute(text("UPDATE ingestion_runs SET started_at = started_at - interval '4 hours', finished_at = finished_at - interval '4 hours'"))
    session.expire_all()
    assert all(x["stale"] for x in api.get("/api/v1/system/status").json()["jobs"] if x["kind"] == "snapshots")


def test_api_health_and_chains(api):
    assert api.get("/api/v1/health").json() == {"status": "ok", "database": "ok"}
    assert [c["slug"] for c in api.get("/api/v1/chains").json()["data"] if c["enabled"]] == ["bnb", "base", "ethereum", "solana"]


def test_api_says_when_the_database_is_down():
    app.dependency_overrides[get_session] = lambda: Session(make_engine("postgresql+psycopg://x@127.0.0.1:1/none"))
    try:
        r = TestClient(app).get("/api/v1/health")
        assert r.status_code == 503 and r.json()["database"] == "unreachable"
    finally:
        app.dependency_overrides.clear()
