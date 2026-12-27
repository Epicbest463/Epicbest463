"""Past candles: a job that can stop and start again without saving anything twice.

GeckoTerminal's free service goes back 180 days. Asking for more ends in a refusal, which the job reports.
"""
from datetime import UTC, datetime
from typing import Any, Protocol
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.ingestion import store
from app.ingestion.collect import finish, start
from app.models import Asset, Chain, IngestionRun, MarketCandle, Pool
from app.partitions import ensure_month
from app.providers.base import ProviderError
from app.validate.candles import STEP, check_candles

FIELDS = ("open", "high", "low", "close", "volume_usd")


class CandleProvider(Protocol):
    slug: str

    def candles(self, chain: str, pool: str, base: str, timeframe: str, before: datetime) -> list[Any]: ...


def begin(session: Session, provider: str, chain: str, timeframe: str, since: datetime, until: datetime, pool_ids: list[UUID] | None = None) -> IngestionRun:
    """Writes down the job, so it has an id before the work starts."""
    if since.tzinfo is None or until.tzinfo is None or since >= until:
        raise ValueError("The period needs two times with a time zone, the first one earlier")
    if timeframe not in STEP:
        raise ValueError(f"Unknown timeframe {timeframe!r}")
    params = {"timeframe": timeframe, "since": since.astimezone(UTC).isoformat(), "until": until.astimezone(UTC).isoformat(), "pools": [str(i) for i in pool_ids or []]}
    return start(session, "candles", chain, provider, datetime.now(UTC), params)


def work(session: Session, run_id: UUID, provider: CandleProvider) -> IngestionRun:
    """processed = candles received, saved = new ones, rejected = unusable ones, missing = pools without any candle."""
    run = session.get_one(IngestionRun, run_id)
    try:
        p = run.params
        since, until = datetime.fromisoformat(p["since"]), datetime.fromisoformat(p["until"])
        chain = session.scalars(select(Chain.slug).filter_by(id=run.chain_id)).one()
        query = select(Pool, Asset.address).join(Asset, Asset.id == Pool.base_asset_id).where(Pool.chain_id == run.chain_id).order_by(Pool.first_seen_at, Pool.address)
        pools = session.execute(query.where(Pool.id.in_([UUID(i) for i in p["pools"]]) if p["pools"] else Pool.followed_until > since)).all()
        if not pools:
            return finish(session, run_id, skip="No pools to ask about")
        errors: dict[str, int] = {}
        for pool, base in pools:
            try:
                rows = _pages(provider, chain, pool.address, base, p["timeframe"], max(since, pool.pool_created_at or since), until)
                failed = None
            except _Stopped as stop:
                rows, failed = stop.rows, stop.reason
                errors[failed] = errors.get(failed, 0) + 1
            _save(session, run, pool, rows, p["timeframe"], since, until)
            run.missing += not rows
            run.errors = [{"reason": r, "times": n} for r, n in errors.items()]
            session.commit()  # what is saved stays saved when a later pool goes wrong
        if not run.saved and not run.rejected and not errors and run.processed:
            return finish(session, run_id, skip="Every candle was already saved")
        return finish(session, run_id)
    except Exception as crash:  # noqa: BLE001 - recorded in the job
        return finish(session, run_id, crash=crash)


class _Stopped(Exception):
    def __init__(self, rows: list[Any], reason: str):
        self.rows, self.reason = rows, reason


def _pages(provider: CandleProvider, chain: str, pool: str, base: str, timeframe: str, since: datetime, until: datetime) -> list[Any]:
    """Walks back in time, page by page, until the period is covered or there is nothing older."""
    rows: list[Any] = []
    before = until
    while before - since > STEP[timeframe]:  # closer than one candle: there is nothing older to ask for
        try:
            page = provider.candles(chain, pool, base, timeframe, before)
        except ProviderError as problem:
            raise _Stopped(rows, problem.reason) from None
        rows += page
        times = [int(r[0]) for r in page if isinstance(r, (list, tuple)) and r and isinstance(r[0], (int, str)) and str(r[0]).isdigit()]
        oldest = datetime.fromtimestamp(min(times), UTC) if times else since
        if oldest >= before:  # it keeps sending the same page
            break
        before = oldest
    return rows


def _save(session: Session, run: IngestionRun, pool: Pool, rows: list[Any], timeframe: str, since: datetime, until: datetime) -> None:
    now = run.started_at  # one time for the whole job, and never later than what we really saw
    report = check_candles(rows, timeframe, since, until, now)
    run.processed += len(rows)
    run.rejected += report.rejected
    for q in report.problems:
        store.add_check(session, run, q.check, q.severity, q.reason, pool_id=pool.id, record=q.record if q.record is None or isinstance(q.record, dict) else {"candle": q.record})
    if not report.good:
        return
    key = {"pool_id": pool.id, "provider_id": run.provider_id, "timeframe": timeframe}
    have = {c.open_time: c for c in session.scalars(select(MarketCandle).filter_by(**key).where(MarketCandle.open_time.between(report.good[0].open_time, report.good[-1].open_time)))}
    new = []
    for c in report.good:
        old = have.get(c.open_time)
        if old is None:
            new.append({**key, "open_time": c.open_time, **{f: getattr(c, f) for f in FIELDS}, "seen_at": now, "run_id": run.id})
        elif any(getattr(old, f) != getattr(c, f) for f in FIELDS):
            store.add_check(session, run, "changed_later", "warning", f"The candle of {c.open_time} is different now. The first version was kept", pool_id=pool.id,
                            record={"candle": [c.open_time.isoformat(), *(str(getattr(c, f)) for f in FIELDS)]})
    for month in {(r["open_time"].year, r["open_time"].month): r["open_time"] for r in new}.values():
        ensure_month(session, month)
    for i in range(0, len(new), 1000):
        done = session.execute(insert(MarketCandle).values(new[i:i + 1000]).on_conflict_do_nothing().returning(MarketCandle.open_time))
        run.saved += len(done.all())
    session.flush()
