from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from sqlalchemy import func, select, text

from app.history import backfill
from app.ingestion import archive
from app.ingestion.collect import close_dead_runs
from app.models import DataQualityCheck, IngestionRun, MarketCandle, Pool
from app.providers.base import ProviderError
from app.validate.candles import check_candles
from tests.test_collect import go

NOW = datetime(2026, 12, 27, 6, 30, tzinfo=UTC)
A, H = datetime(2026, 12, 26, tzinfo=UTC), 3600


def row(i, *v):
    return [int(A.timestamp()) + i * H, *(v or (2, 3, 1, 2, 10))]


def check(rows, start=A, end=NOW):
    r = check_candles(rows, "1h", start, end, NOW)
    return r, {p.check for p in r.problems}


def test_good_candles_pass_and_the_unfinished_one_is_left_out():
    r, bad = check([row(i) for i in reversed(range(31))])
    assert len(r.good) == 30 and not bad and r.good[0].open_time == A and r.good[-1].open_time == datetime(2026, 12, 27, 5, tzinfo=UTC)


@pytest.mark.parametrize(("bad", "name"), [
    (row(1, 2, 1.5, 1, 2, 10), "invalid_ohlc"), (row(1, 2, 3, 2.5, 2, 10), "invalid_ohlc"), (row(1, -2, 3, 1, 2, 10), "negative_or_zero"), (row(1, 0, 3, 0, 2, 10), "negative_or_zero"),
    (row(1, 2, 3, 1, 2, -10), "negative_or_zero"), (row(1, None, 3, 1, 2, 10), "missing_value"), ([None, 2, 3, 1, 2, 10], "missing_value"), ([1, 2], "missing_value"), ("x", "missing_value"),
    (row(1, "x", 3, 1, 2, 10), "not_a_number"), (row(1, float("nan"), 3, 1, 2, 10), "not_a_number"), (row(1, 2, float("inf"), 1, 2, 10), "not_a_number"), (row(1, True, 3, 1, 2, 10), "not_a_number"),
    ([row(1)[0] + 60, 2, 3, 1, 2, 10], "wrong_timestamp"), (row(40), "wrong_timestamp"), ([10**30, 2, 3, 1, 2, 10], "not_a_number")])
def test_a_bad_candle_is_refused_with_a_reason(bad, name):
    r, _ = check([row(0), bad, row(2)])
    assert len(r.good) == 2 and r.rejected == 1 and next(p for p in r.problems if p.severity == "error").check == name


def test_no_volume_is_not_zero_volume():
    r, _ = check([row(0, 2, 3, 1, 2, None), row(1, 2, 3, 1, 2, 0)])
    assert [c.volume_usd for c in r.good] == [None, Decimal(0)]


def test_doubles_order_gaps_jumps_and_old_data_are_noted():
    assert check([row(0), row(0), row(1)])[1] >= {"duplicate"}
    r, bad = check([row(0), row(0, 2, 4, 1, 2, 10)])
    assert "conflicting_duplicate" in bad and r.good[0].high == 3
    assert "wrong_order" in check([row(1), row(0), row(2)])[1]
    gap = next(p for p in check([row(0), row(5)])[0].problems if p.check == "missing_candles")
    assert gap.reason.startswith("4 missing in 1 gaps")
    assert "odd_jump" in check([row(0), row(1, 50, 50, 50, 50, 1)])[1]
    assert check([row(0)], start=A - timedelta(days=5))[1] >= {"incomplete_period"}
    assert "stale" in check_candles([row(0)], "1h", A, NOW + timedelta(days=5), NOW + timedelta(days=5)).problems[0].check
    assert check([])[1] == {"incomplete_period"}


class Prices:
    """Hourly candles up to now, 1,000 a page like the real one."""
    slug = "geckoterminal"

    def __init__(self, n=60, page=20, down=(), change=None, bad=None):
        self.n, self.page, self.down, self.change, self.bad, self.asked = n, page, set(down), change, bad, 0

    def candles(self, chain, pool, base, timeframe, before):
        self.asked += 1
        if self.asked in self.down:
            raise ProviderError(self.slug, "refused (429), after 5 tries")
        top = int(datetime.now(UTC).timestamp()) // H * H
        rows = [[top - i * H, 2, 3, 1, 2, 10] for i in range(self.n)]
        if self.change is not None:
            rows[self.change][5] = 99
        if self.bad is not None:
            rows[self.bad][2] = 0.5
        return [r for r in rows if r[0] < before.timestamp()][:self.page]


def job(session, prices, chain="solana", days=2, **kw):
    now = datetime.now(UTC)
    return backfill.work(session, backfill.begin(session, "geckoterminal", chain, "1h", now - timedelta(days=days), now, **kw).id, prices)


@pytest.fixture
def pool(session):
    go(session)
    return session.scalars(select(Pool).order_by(Pool.address)).first()


def count(session):
    return session.scalar(select(func.count()).select_from(MarketCandle))


def test_a_download_walks_back_page_by_page_and_saves_once(session):
    go(session)
    p = Prices()
    run = job(session, p)
    assert (run.status, run.saved, run.missing, run.rejected) == ("SUCCESS", count(session), 0, 0) and run.saved == 10 * 47 and p.asked == 30
    again = job(session, Prices())
    assert again.status == "SKIPPED" and again.saved == 0 and count(session) == run.saved and "already" in again.note


def test_a_refusal_halfway_keeps_what_came_and_says_so(session):
    go(session)
    run = job(session, Prices(down=[2]))
    assert run.status == "PARTIAL_SUCCESS" and run.errors == [{"reason": "refused (429), after 5 tries", "times": 1}] and count(session) == run.saved > 0


def test_when_everything_is_refused_it_failed(session):
    go(session)
    run = job(session, Prices(down=range(1, 99)))
    assert run.status == "FAILED" and run.saved == 0 and run.missing == 10 and run.errors[0]["times"] == 10


def test_bad_candles_are_kept_for_later_and_a_changed_one_is_not_replaced(session, pool):
    run = job(session, Prices(bad=3), _chain(session, pool), pool_ids=[pool.id])
    assert run.status == "PARTIAL_SUCCESS" and run.rejected == 1
    kept = session.scalars(select(DataQualityCheck).filter_by(run_id=run.id, severity="error")).one()
    assert kept.check_name == "invalid_ohlc" and kept.record["candle"][2] == "0.5" and kept.pool_id == pool.id
    job(session, Prices(change=5), _chain(session, pool), pool_ids=[pool.id])
    assert session.scalars(select(DataQualityCheck).filter_by(check_name="changed_later")).one() and not session.scalars(select(MarketCandle).filter_by(volume_usd=99)).all()


def _chain(session, pool):
    return session.scalar(text("SELECT slug FROM chains WHERE id=:c"), {"c": pool.chain_id})


def test_a_mistake_in_the_code_is_a_failed_job(session):
    go(session)

    class Broken(Prices):
        def candles(self, *a):
            raise RuntimeError("oops")
    run = job(session, Broken())
    assert run.status == "FAILED" and "oops" in run.errors[0]["reason"]


def test_nothing_to_ask_and_wrong_settings(session):
    assert job(session, Prices()).status == "SKIPPED"
    now = datetime.now(UTC)
    for args in (("1h", now, now), ("7m", now - timedelta(1), now), ("1h", datetime(2026, 1, 1), now)):
        with pytest.raises(ValueError):
            backfill.begin(session, "geckoterminal", "solana", *args)


def test_candles_come_back_from_the_files(session, tmp_path):
    go(session)
    run = job(session, Prices())
    path = archive.write(session, [run], tmp_path)
    q = "SELECT c.slug, p.address, m.timeframe, m.open_time, m.open, m.high, m.low, m.close, m.volume_usd, m.seen_at, m.run_id FROM market_candles m JOIN pools p ON p.id=m.pool_id JOIN chains c ON c.id=p.chain_id ORDER BY 1,2,4"
    before = session.execute(text(q)).all()
    session.execute(text("TRUNCATE pools, assets, venues, ingestion_runs, market_candles, market_snapshots CASCADE"))
    session.commit()
    session.expunge_all()
    assert archive.restore(session, tmp_path) == 1 and session.execute(text(q)).all() == before and path.exists()
    assert session.get(IngestionRun, run.id).params["timeframe"] == "1h"


def test_the_hourly_round_leaves_a_busy_download_alone(session):
    now = datetime.now(UTC)
    run = backfill.begin(session, "geckoterminal", "solana", "1h", now - timedelta(1), now)
    close_dead_runs(session, now)
    assert run.status == "RUNNING"
    close_dead_runs(session, now + timedelta(hours=3))
    assert run.status == "FAILED" and run.errors[0]["reason"] == "Stopped before it finished"
