"""One round of collecting: what do both providers say about the pools we follow, right now?

Which pools: those trending when they are found, a few per round. Each is then followed for a fixed time, also if it dies.
Dropping dead pools would make the history look better than it was.
"""
import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import select, text
from sqlalchemy.orm import Session

from app.chains.registry import CHAINS
from app.ingestion import store
from app.models import IngestionRun, MarketSnapshot
from app.providers.base import Answer, Provider, ProviderError, chunks

FOLLOW = timedelta(days=7)
MAX_POOLS = 40        # per chain at one time
FIRST_ROUND = 10      # new pools when a chain has none yet
NEW_PER_ROUND = 1     # new pools in every later round
MIN_GAP = timedelta(minutes=20)
DISAGREE = Decimal("0.05")
LONGEST = timedelta(hours=2)  # no download takes this long
LOCK = 4_630_001


def plain(record: Any) -> Any:
    """Something JSON can hold. Exact numbers become text, so no digit is lost."""
    return json.loads(json.dumps(record, default=str))


def outcome(run: IngestionRun) -> str:
    if run.saved:
        return "PARTIAL_SUCCESS" if run.errors or run.rejected else "SUCCESS"
    return "FAILED"


def start(session: Session, kind: str, chain: str, provider: str, now: datetime, params: dict | None = None) -> IngestionRun:
    run = IngestionRun(id=uuid4(), kind=kind, status="RUNNING", started_at=now, processed=0, saved=0, rejected=0, missing=0, errors=[], params=params or {},
                       **store.ids(session, chain, provider))
    session.add(run)
    session.commit()  # so a crash leaves a trace
    return run


def finish(session: Session, run_id: UUID, *, crash: Exception | None = None, skip: str | None = None) -> IngestionRun:
    if crash:
        session.rollback()
    run = session.get_one(IngestionRun, run_id)
    if crash:
        run.errors = [*run.errors, {"reason": f"{type(crash).__name__}: {crash}"[:300], "times": 1}]
    if skip:
        run.status, run.note = "SKIPPED", skip
    else:
        if not run.saved and not run.errors:
            run.errors = [{"reason": "Nothing usable was received", "times": 1}]
        run.status = outcome(run)
    run.finished_at = max(datetime.now(UTC), run.started_at)
    session.commit()
    return run


def _reject(session: Session, run: IngestionRun, answer: Answer) -> None:
    run.rejected += len(answer.bad)
    for reason, raw in answer.bad:
        store.add_check(session, run, "bad_record", "error", reason, record=plain(raw))


def find_pools(session: Session, chain: str, gecko: Any, now: datetime) -> IngestionRun:
    """Starts following a few pools that are trending now."""
    run = start(session, "find_pools", chain, gecko.slug, now)
    try:
        have = store.followed(session, chain, now)
        room = min(MAX_POOLS - len(have), NEW_PER_ROUND if have else FIRST_ROUND)
        if room <= 0:
            return finish(session, run.id, skip=f"Already following {len(have)} pools")
        answer = gecko.trending(chain)
        run.processed = len(answer.good) + len(answer.bad)
        _reject(session, run, answer)
        known = {p.address for p in have}
        new = [o for o in answer.good if o.pool not in known][:room]
        for o in new:
            store.add_pool(session, o, gecko.slug, now, now + FOLLOW, "trending")
        run.saved = len(new)
        if answer.good and not new and not run.rejected:
            return finish(session, run.id, skip="No new pool is trending")
        return finish(session, run.id)
    except Exception as crash:  # noqa: BLE001 - one chain's trouble must not stop the others, and it is recorded
        return finish(session, run.id, crash=crash)


def observe(session: Session, chain: str, provider: Provider, now: datetime) -> IngestionRun:
    """Asks one provider about every pool we follow on one chain."""
    run = start(session, "snapshots", chain, provider.slug, now)
    try:
        pools = {p.address: p for p in store.followed(session, chain, now)}
        if not pools:
            return finish(session, run.id, skip="No pools are followed on this chain yet")
        run.processed, errors, seen = len(pools), {}, set()
        for group in chunks(list(pools), provider.batch):
            try:
                answer = provider.pools(chain, group)
            except ProviderError as problem:
                errors[problem.reason] = errors.get(problem.reason, 0) + 1
                continue
            seen_at = max(now, datetime.now(UTC))
            _reject(session, run, answer)
            good = [o for o in answer.good if o.pool in pools and o.pool not in seen]
            seen |= {o.pool for o in good}
            run.saved += store.add_snapshots(session, run, good, provider.slug, seen_at)
            for o in good:
                if o.market_cap_usd == 0:
                    store.add_check(session, run, "zero_market_cap", "info", "It says zero, but the coin has a price", pool_id=pools[o.pool].id)
        run.missing = len(pools) - len(seen)
        run.errors = [{"reason": r, "times": n} for r, n in errors.items()]
        if not errors:  # after a failed request we don't know, so then it isn't called unlisted
            for address in pools.keys() - seen:
                store.add_check(session, run, "not_listed", "warning", "The provider answered without this pool", pool_id=pools[address].id)
        return finish(session, run.id)
    except Exception as crash:  # noqa: BLE001 - see find_pools
        return finish(session, run.id, crash=crash)


def compare(session: Session, runs: list[IngestionRun]) -> int:
    """Notes every pool where two providers give clearly different prices for the same coin."""
    rows: dict[tuple, dict] = {}
    for run in runs:
        for s in session.scalars(select(MarketSnapshot).filter_by(run_id=run.id)):
            rows.setdefault((s.pool_id, s.asset_id), {})[run.id] = (run, s.price_usd)
    n = 0
    for (pool_id, _), found in rows.items():
        if len(found) == 2:
            (_, a), (run, b) = found.values()
            if abs(a - b) / max(a, b) > DISAGREE:
                n += 1
                store.add_check(session, run, "providers_disagree", "warning", f"{a} against {b}", pool_id=pool_id)
    session.commit()
    return n


def close_dead_runs(session: Session, now: datetime) -> None:
    """A run that never finished was stopped halfway, so it failed. Downloads of past candles run beside the hourly round, so they get 2 hours."""
    for run in session.scalars(select(IngestionRun).where(IngestionRun.status == "RUNNING", (IngestionRun.kind != "candles") | (IngestionRun.started_at < now - LONGEST))).all():
        run.errors, run.finished_at = [*run.errors, {"reason": "Stopped before it finished", "times": 1}], now
        run.status = outcome(run)
    session.commit()


def collect(session: Session, gecko: Any, others: list[Provider], *, now: datetime | None = None, force: bool = False) -> tuple[list[IngestionRun], str | None]:
    """One full round. Returns what each part did, or no parts and the reason it was skipped."""
    now = now or datetime.now(UTC)
    with session.get_bind().connect() as lock:  # its own connection, because every part commits
        if not lock.scalar(text("SELECT pg_try_advisory_lock(:k)"), {"k": LOCK}):
            return [], "Another round is still busy"
        try:
            return _round(session, gecko, others, now, force)
        finally:
            lock.execute(text("SELECT pg_advisory_unlock(:k)"), {"k": LOCK})


def _round(session: Session, gecko: Any, others: list[Provider], now: datetime, force: bool) -> tuple[list[IngestionRun], str | None]:
    close_dead_runs(session, now)
    last = store.last_finished(session)
    if last and now - last < MIN_GAP and not force:
        return [], "The last round was less than 20 minutes ago"
    runs = []
    for c in (c.slug for c in CHAINS.values() if c.enabled):
        runs.append(find_pools(session, c, gecko, now))
        watched = [observe(session, c, p, now) for p in (gecko, *others)]
        compare(session, watched)
        runs += watched
    return runs, None
