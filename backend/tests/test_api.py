import json
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app import export
from app.api import jobs, research
from app.api.main import app
from app.datasets import service
from app.db import get_session, make_engine
from app.ingestion import archive
from app.models import Chain, Dataset, Pool
from tests.test_candles import Prices
from tests.test_collect import Fake, go

V = "/api/v1"


@pytest.fixture
def api(session, engine, tmp_path):
    app.dependency_overrides |= {get_session: lambda: session, jobs.bind: lambda: engine, jobs.candle_provider: lambda: Prices(), jobs.data_dir: lambda: tmp_path / "datasets", jobs.candle_dir: lambda: tmp_path / "candles", research.history: lambda: tmp_path / "market"}
    yield TestClient(app)
    app.dependency_overrides.clear()


def data(api, path, **params):
    r = api.get(V + path, params=params)
    assert r.status_code == 200, r.text
    return r.json()["data"]


def period(days=2, back=0):
    now = datetime.now(UTC) - timedelta(seconds=back)
    return {"since": (now - timedelta(days=days)).isoformat(), "until": now.isoformat()}


def test_status(api, session):
    assert data(api, "/system/status")["status"] == "no data" and data(api, "/system/providers")[0]["status"] == "no data"
    go(session, dex=Fake("dexscreener", down=["base"]))
    j = data(api, "/system/status")
    bad = [x for x in j["jobs"] if x["status"] == "FAILED"]
    assert j["status"] == "attention" and len(j["jobs"]) == 12 and [(x["chain"], x["provider"], x["last_success"], x["stale"]) for x in bad] == [("base", "dexscreener", None, True)]
    p = {x["slug"]: x for x in data(api, "/system/providers")}
    assert p["dexscreener"]["status"] == "trouble" and p["dexscreener"]["failed_24h"] == 1 and p["geckoterminal"]["status"] == "ok" and p["geckoterminal"]["networks"]["bnb"] == "bsc"


def test_old_data_is_called_stale_everywhere(api, session):
    go(session)
    assert not any(x["stale"] for x in data(api, "/markets/overview"))
    session.execute(text("UPDATE ingestion_runs SET started_at = started_at - interval '4 hours', finished_at = finished_at - interval '4 hours'"))
    session.execute(text("UPDATE market_snapshots SET seen_at = seen_at - interval '4 hours'"))
    session.expire_all()
    assert all(x["stale"] for x in data(api, "/system/status")["jobs"] if x["kind"] == "snapshots")
    assert all(x["stale"] and x["volume_24h_usd"] is None and x["pools_seen_lately"] == 0 for x in data(api, "/markets/overview"))
    assert all(q["stale"] for p in data(api, "/markets/trending") for q in p["quotes"]) and data(api, "/system/providers")[0]["status"] == "stale"


def test_health_and_chains(api):
    assert data(api, "/health") == {"status": "ok", "database": "ok"}
    chains = data(api, "/chains")
    assert [c["slug"] for c in chains if c["enabled"]] == ["base", "bnb", "ethereum", "solana"]
    assert data(api, "/chains/solana") == data(api, "/chains/" + next(c["id"] for c in chains if c["slug"] == "solana"))


def test_it_says_when_the_database_is_down():
    app.dependency_overrides[get_session] = lambda: Session(make_engine("postgresql+psycopg://x@127.0.0.1:1/none"))
    try:
        r = TestClient(app).get(V + "/health")
        assert r.status_code == 503 and r.json()["data"]["database"] == "unreachable"
        r = TestClient(app).get(V + "/chains")
        assert r.status_code == 503 and r.json()["error"]["code"] == "unavailable"
    finally:
        app.dependency_overrides.clear()


def test_assets_and_their_markets(api, session):
    go(session)
    found = data(api, "/assets", search="usd")
    assert len(found) == 4 and {a["chain"] for a in found} == {"base", "bnb", "ethereum", "solana"}  # the same name on 4 chains is 4 coins
    assert not data(api, "/assets", search="%") and len(data(api, "/assets", search=found[0]["address"].upper().replace("0X", "0x"), chain="nowhere")) == 0
    one = data(api, "/assets/" + found[0]["id"])
    r = api.get(f"{V}/assets/{one['id']}/markets", params={"limit": 3}).json()
    assert one == found[0] and r["page"] == {"limit": 3, "offset": 0, "total": 10} and len(r["data"]) == 3


def test_money_is_exact_text_and_missing_is_null(api, session):
    go(session)
    p = data(api, "/markets/trending", chain="base")[0]
    q = p["quotes"][0]
    assert float(q["price_usd"]) == 1.5 and isinstance(q["price_usd"], str) and float(q["liquidity_usd"]) == 0 and q["volume_24h_usd"] is None and q["seen_at"].endswith("Z")
    assert data(api, "/pools/" + p["id"]) == p
    assert {x["provider"] for x in data(api, f"/pools/{p['id']}/snapshots")} == {"geckoterminal", "dexscreener"} and len(data(api, f"/pools/{p['id']}/snapshots", provider="dexscreener")) == 1


@pytest.mark.parametrize("path", ["/chains/x", "/assets/{}", "/assets/{}/markets", "/pools/{}", "/pools/{}/candles", "/pools/{}/snapshots", "/ingestion/jobs/{}", "/datasets/{}", "/datasets/{}/versions", "/nothing"])
def test_unknown_things_are_404_in_one_form(api, path):
    r = api.get(V + path.format(uuid4()))
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"


@pytest.mark.parametrize("path", ["/assets?limit=0", "/assets?limit=5000", "/assets?offset=-1", "/assets/abc", "/ingestion/jobs?status=ok", "/ingestion/quality?severity=x"])
def test_wrong_questions_are_422_with_the_place(api, path):
    r = api.get(V + path)
    assert r.status_code == 422 and r.json()["error"]["details"][0]["where"]


def test_a_download_job_from_start_to_end(api, session, tmp_path):
    go(session)
    r = api.post(V + "/ingestion/jobs", json={"chain": "base", "timeframe": "1h", **period()})
    assert r.status_code == 202 and r.json()["data"]["status"] == "RUNNING" and r.json()["data"]["finished_at"] is None
    session.expire_all()
    done = data(api, "/ingestion/jobs/" + r.json()["data"]["id"])
    assert done["status"] == "SUCCESS" and done["saved"] == 470 and data(api, "/ingestion/jobs", kind="candles", status="SUCCESS") == [done] and len(archive.files(tmp_path / "candles")) == 1
    pool = data(api, "/markets/trending", chain="base")[0]["id"]
    c = data(api, f"/pools/{pool}/candles", limit=1000)
    assert len(c) == 47 and c[0]["open_time"] < c[-1]["open_time"] and float(c[0]["high"]) == 3 and c[0]["provider"] == "geckoterminal" and not data(api, f"/pools/{pool}/candles", timeframe="5m")
    assert len(data(api, f"/pools/{pool}/candles", since=c[10]["open_time"], until=c[20]["open_time"])) == 10


def test_jobs_that_make_no_sense_are_refused(api, session):
    go(session)
    base = {"chain": "base", "timeframe": "1h", **period()}
    for wrong in ({"chain": "dogechain"}, {"timeframe": "7m"}, {"until": "2020-01-01T00:00:00Z"}, {"since": "2020-01-01T00:00:00"}, {"kind": "trade"}, {"provider": "x"}, {"pool_ids": [str(uuid4())]}, {"since": "2090-01-01T00:00:00Z", "until": "2091-01-01T00:00:00Z"}):
        assert api.post(V + "/ingestion/jobs", json=base | wrong).status_code == 422, wrong
    from app.history import backfill
    now = datetime.now(UTC)
    backfill.begin(session, "geckoterminal", "base", "1h", now - timedelta(1), now)
    assert api.post(V + "/ingestion/jobs", json=base).status_code == 409


def test_quality_shows_the_record_as_it_came(api, session):
    go(session, dex=Fake("dexscreener", bad=1))
    bad = data(api, "/ingestion/quality", severity="error")
    assert len(bad) == 4 and bad[0]["record"] == {"x": "1.0"} and data(api, "/ingestion/quality", check="nothing") == []


def make(api, **kw):
    return api.post(V + "/datasets", json={"name": "First look", "kind": "snapshots", "chains": ["base", "solana"], **period(), **kw})


def test_datasets_have_versions_and_notice_changes(api, session, tmp_path):
    go(session)
    p = period()
    a = make(api, **p)
    d = a.json()["data"]
    assert a.status_code == 201 and d["version"] == 1 and d["row_count"] == 40 and "trending" in d["known_limits"]
    assert make(api, **p).status_code == 200  # nothing changed, so no new version
    b = make(api, **p | {"chains": ["base"]})
    assert b.status_code == 201 and b.json()["data"]["version"] == 2 and [v["version"] for v in data(api, f"/datasets/{d['id']}/versions")] == [2, 1] and len(data(api, "/datasets")) == 2
    ok = api.post(f"{V}/datasets/{d['id']}/validate").json()["data"]
    assert ok["valid"] and ok["rows"] == 40
    session.execute(text("UPDATE market_snapshots SET price_usd = price_usd + 0.000001 WHERE id = (SELECT s.id FROM market_snapshots s JOIN pools p ON p.id=s.pool_id JOIN chains c ON c.id=p.chain_id WHERE c.slug='base' LIMIT 1)"))
    assert not api.post(f"{V}/datasets/{d['id']}/validate").json()["data"]["valid"]


def test_data_that_comes_later_does_not_change_a_dataset(api, session):
    now = datetime.now(UTC)
    go(session, now=now - timedelta(hours=1))
    d = make(api).json()["data"]
    go(session)
    assert api.post(f"{V}/datasets/{d['id']}/validate").json()["data"]["valid"]


def test_a_dataset_is_the_same_after_a_rebuild(api, session, tmp_path):
    from app.ingestion.collect import collect
    runs, _ = collect(session, Fake("geckoterminal"), [Fake("dexscreener")])
    archive.write(session, runs, tmp_path / "market")
    api.post(V + "/ingestion/jobs", json={"chain": "base", "timeframe": "1h", **period()})
    d = [make(api).json()["data"], make(api, name="Candles", kind="candles", timeframe="1h").json()["data"]]
    assert d[1]["row_count"] > 400
    session.execute(text("TRUNCATE pools, assets, venues, ingestion_runs, market_candles, market_snapshots, datasets CASCADE"))
    session.commit()
    session.expunge_all()
    archive.restore(session, tmp_path / "market")
    archive.restore(session, tmp_path / "candles")
    assert service.restore_files(session, tmp_path / "datasets") == 2 and service.restore_files(session, tmp_path / "datasets") == 0
    for x in d:
        assert data(api, "/datasets/" + x["id"]) == x and api.post(f"{V}/datasets/{x['id']}/validate").json()["data"]["valid"]


def test_datasets_that_make_no_sense_are_refused(api, session):
    assert make(api).status_code == 422  # no data
    go(session)
    for wrong in ({"kind": "candles"}, {"timeframe": "1h"}, {"chains": []}, {"chains": ["x"]}, {"name": "../../x"}, {"until": "2090-01-01T00:00:00Z"}):
        assert make(api, **wrong).status_code == 422, wrong
    session.execute(text("UPDATE ingestion_runs SET status='RUNNING', finished_at=NULL WHERE id=(SELECT r.id FROM ingestion_runs r JOIN chains c ON c.id=r.chain_id WHERE c.slug='base' LIMIT 1)"))
    assert make(api).status_code == 409 and not session.scalars(select(Dataset)).all()


def test_the_copy_for_the_website_is_the_real_answers(api, session):
    go(session)
    api.post(V + "/ingestion/jobs", json={"chain": "base", "timeframe": "1h", **period()})
    b = json.loads(json.dumps(export.bundle(api)))
    assert b["answers"]["/chains"] == api.get(V + "/chains").json() and len(b["candles"]) == 40 and sorted({len(c) for c in b["candles"].values()}) == [0, 47]
    ids = {str(i) for i in session.scalars(select(Pool.id).join(Chain).where(Chain.slug == "base"))}
    assert {k for k, v in b["candles"].items() if v} == ids and next(v for v in b["candles"].values() if v)[0][1:] == [2, 3, 1, 2, 10]


def test_the_market_bots(api):
    r = data(api, "/research/bots")
    assert len(r["bots"]) == 9 and r["controls"] == 100 and r["rounds"] == 0 and r["last"] is None and all(b["value"] == 100 and b["passed"] is None for b in r["bots"])


def test_every_address_of_the_brief_is_there_and_nothing_trades():
    paths = app.openapi()["paths"]
    assert len(paths) == 26 and not [p for p in paths if any(w in p for w in ("order", "trade", "wallet", "swap", "buy", "sell"))]
