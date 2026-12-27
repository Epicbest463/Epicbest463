from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from alembic import command
from sqlalchemy import func, inspect, select, text
from sqlalchemy.exc import IntegrityError

from app.assets.service import upsert_asset
from app.chains.addresses import BadAddress, asset_address, pool_address
from app.chains.registry import CHAINS, UnknownChain, chain_for, sync_registry
from app.models import Asset, AssetMetadataHistory, Chain, IngestionRun, MarketCandle, Provider
from app.partitions import ensure_month
from app.providers.base import Coin, Observation
from app.ingestion import store
from tests.conftest import alembic_config

USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"
SOL_USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
NOW = datetime(2026, 12, 27, 6, tzinfo=UTC)


def test_addresses_have_one_spelling():
    assert asset_address("ethereum", USDC) == asset_address("ethereum", USDC.lower().replace("0x", "0x")) == USDC.lower()
    assert asset_address("solana", SOL_USDC) == SOL_USDC
    assert asset_address("base", "0x" + "0" * 40) == asset_address("bnb", "0x" + "Ee" * 20) == asset_address("solana", "1" * 32) == "native"
    assert pool_address("base", "0x" + "Ab" * 32) == "0x" + "ab" * 32


@pytest.mark.parametrize(("chain", "bad"), [("ethereum", SOL_USDC), ("solana", USDC), ("ethereum", "0x123"), ("solana", SOL_USDC[:-1] + "0"), ("ethereum", "0x" + "ab" * 32), ("solana", ""), ("base", "")])
def test_wrong_addresses_are_refused(chain, bad):
    with pytest.raises(BadAddress):
        asset_address(chain, bad)


def test_registry():
    assert [c.slug for c in CHAINS.values() if c.enabled] == ["solana", "ethereum", "bnb", "base"]
    assert chain_for("geckoterminal", "eth").slug == chain_for("dexscreener", "ethereum").slug == "ethereum"
    with pytest.raises(UnknownChain):
        chain_for("dexscreener", "eth")


def test_registry_sync_is_repeatable(session):
    before = session.scalars(select(Chain.id).order_by(Chain.slug)).all()
    sync_registry(session)
    assert session.scalars(select(Chain.id).order_by(Chain.slug)).all() == before
    assert session.scalar(select(func.count()).select_from(Asset).where(Asset.is_native)) == len(CHAINS)


def test_same_address_on_two_chains_is_two_coins(session):
    a, b, again = (upsert_asset(session, c, USDC, provider="dexscreener", symbol="USDC") for c in ("ethereum", "base", "ethereum"))
    assert a.id != b.id and a.id == again.id


def test_same_symbol_is_not_the_same_coin(session):
    a = upsert_asset(session, "ethereum", "0x" + "1" * 40, provider="dexscreener", symbol="PEPE")
    b = upsert_asset(session, "ethereum", "0x" + "2" * 40, provider="dexscreener", symbol="PEPE")
    assert a.id != b.id


def test_native_coins_differ_and_providers_cannot_rename_them(session):
    a, b = (upsert_asset(session, c, "0x" + "0" * 40, provider="dexscreener", symbol="SCAM") for c in ("ethereum", "base"))
    assert a.id != b.id and a.is_native and a.symbol == b.symbol == "ETH"


def test_changes_of_a_name_are_kept(session):
    for s in ("OLD", "OLD", "NEW", None):
        a = upsert_asset(session, "base", USDC, provider="dexscreener", symbol=s, seen_at=NOW)
    assert a.symbol == "NEW"
    assert sorted(h.changes["symbol"] for h in session.scalars(select(AssetMetadataHistory))) == ["NEW", "OLD"]


def run_row(session, **kw):
    r = IngestionRun(**{"id": uuid4(), "kind": "x", "status": "SUCCESS", "saved": 1, "started_at": NOW, "finished_at": NOW, **store.ids(session, "base", "geckoterminal"), **kw})
    session.add(r)
    session.flush()
    return r


@pytest.mark.parametrize("bad", [
    {"saved": 0}, {"errors": [{"reason": "x"}]}, {"rejected": 1}, {"status": "PARTIAL_SUCCESS"}, {"status": "FAILED", "saved": 0}, {"status": "SKIPPED"},
    {"finished_at": None}, {"status": "RUNNING"}, {"status": "ok"}, {"missing": -1}])
def test_the_database_refuses_a_dishonest_result(session, bad):
    with pytest.raises(IntegrityError):
        run_row(session, **bad)


def candle(session, pool, run, **kw):
    session.add(MarketCandle(**{"pool_id": pool.id, "provider_id": run.provider_id, "timeframe": "1h", "open_time": NOW, "open": 2, "high": 3, "low": 1, "close": 2, "volume_usd": 0, "seen_at": NOW, "run_id": run.id, **kw}))
    session.flush()


@pytest.fixture
def pool(session):
    o = Observation("base", "0x" + "a" * 40, "uni", Coin("0x" + "1" * 40), Coin("0x" + "2" * 40), Decimal(1))
    return store.add_pool(session, o, "geckoterminal", NOW, NOW + timedelta(days=7), "trending")


def test_candles_keep_every_digit_and_split_by_month(session, pool):
    run, tiny = run_row(session), Decimal("0.80716949660314024479919387866559168601483302957154329651159855")
    for t in (NOW, datetime(2027, 1, 1, tzinfo=UTC)):
        ensure_month(session, t), ensure_month(session, t)
        candle(session, pool, run, open_time=t, open=tiny, low=tiny)
    session.expire_all()
    assert {c.open for c in session.scalars(select(MarketCandle))} == {tiny}
    assert session.scalar(text("SELECT count(*) FROM market_candles_2027_01")) == 1


@pytest.mark.parametrize("bad", [{"high": Decimal("1.5")}, {"low": Decimal("2.5")}, {"open": 0}, {"close": Decimal("NaN")}, {"high": Decimal("Infinity")}, {"volume_usd": -1}, {"timeframe": "7m"}])
def test_impossible_candles_are_refused(session, pool, bad):
    ensure_month(session, NOW)
    with pytest.raises(IntegrityError):
        candle(session, pool, run_row(session), **bad)


def test_no_candle_twice(session, pool):
    ensure_month(session, NOW)
    run = run_row(session)
    candle(session, pool, run)
    session.expunge_all()
    with pytest.raises(IntegrityError):
        candle(session, pool, run)


def test_migrations_go_down_and_up_and_match_the_code(engine):
    with engine.begin() as c:
        c.execute(text("CREATE TABLE IF NOT EXISTS market_candles_2026_12 PARTITION OF market_candles FOR VALUES FROM ('2026-12-01+00') TO ('2027-01-01+00')"))
    command.check(alembic_config())
    command.downgrade(alembic_config(), "base")
    assert inspect(engine).get_table_names() == ["alembic_version"]
    command.upgrade(alembic_config(), "head")
    command.check(alembic_config())
    assert len(inspect(engine).get_table_names()) >= 13
