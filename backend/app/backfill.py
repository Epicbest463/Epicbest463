"""Downloads past candles of the pools we follow, checks them, and saves one file per chain in data/candles.

python -m app.backfill --data ../data --report ../botarena/jobs/candles.json --timeframe 1h --days 7
"""
import argparse
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy.orm import Session

from app.chains import discover
from app.chains.registry import CHAINS, sync_registry
from app.db import engine
from app.history import backfill
from app.ingestion import archive, report
from app.ingestion.collect import close_dead_runs
from app.providers.geckoterminal import GeckoTerminal
from app.validate.candles import STEP

LOOK = {"title": "Past prices", "every": 24, "sources": ["GeckoTerminal"]}


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--data", type=Path, required=True)
    p.add_argument("--report", type=Path, required=True)
    p.add_argument("--chain", choices=list(CHAINS), action="append")
    p.add_argument("--timeframe", choices=list(STEP), default="1h")
    p.add_argument("--days", type=float, default=7)
    a = p.parse_args()
    now, gecko, runs = datetime.now(UTC), GeckoTerminal(per_minute=15), []  # slower, so the hourly round still gets its share
    try:
        with Session(engine(), expire_on_commit=False) as session:
            sync_registry(session)
            session.commit()
            for folder in ("market", "candles"):
                archive.restore(session, a.data / folder, now - timedelta(days=8))
            discover.restore(session, a.data / "providers.json")
            close_dead_runs(session, now)
            for c in a.chain or [c.slug for c in CHAINS.values() if c.enabled]:
                run = backfill.work(session, backfill.begin(session, gecko.slug, c, a.timeframe, now - timedelta(days=a.days), now).id, gecko)
                archive.write(session, [run], a.data / "candles")
                runs.append(run)
                print(f"  {c}: {run.status}, {run.processed} received, {run.saved} new, {run.rejected} unusable, {run.missing} pools without any {run.errors or ''} {run.note or ''}", flush=True)
            status = report.from_runs(session, runs, a.report, "candles", **LOOK)
    except Exception as crash:
        report.write(a.report, "FAILED", errors=[{"provider": "job", "what": f"{type(crash).__name__}: {crash}"[:300], "n": 1}], **LOOK)
        print("CANDLES FAILED")
        raise
    print(f"CANDLES {status}")
    return 1 if status == "FAILED" else 0


if __name__ == "__main__":
    sys.exit(main())
