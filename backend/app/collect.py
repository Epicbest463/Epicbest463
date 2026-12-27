"""The hourly job: python -m app.collect --archive ../data/market --report ../botarena/jobs/market.json

It ends with an error code when nothing was saved. PARTIAL_SUCCESS is printed and recorded, but keeps what it got.
"""
import argparse
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

from sqlalchemy.orm import Session

from app.chains import discover
from app.chains.registry import sync_registry
from app.datasets import service
from app.db import engine
from app.ingestion import archive, report
from app.ingestion.collect import collect
from app.providers.dexscreener import DexScreener
from app.providers.geckoterminal import GeckoTerminal


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--archive", type=Path, required=True)
    p.add_argument("--report", type=Path, required=True)
    p.add_argument("--force", action="store_true", help="also when the last round was less than 20 minutes ago")
    a = p.parse_args()
    try:
        with Session(engine(), expire_on_commit=False) as session:
            sync_registry(session)
            session.commit()
            archive.restore(session, a.archive, datetime.now(UTC) - timedelta(days=1))
            archive.restore(session, a.archive.parent / "candles", datetime.now(UTC) - timedelta(days=8))
            discover.restore(session, a.archive.parent / "providers.json")
            service.restore_files(session, a.archive.parent / "datasets")
            runs, skipped = collect(session, GeckoTerminal(), [DexScreener()], force=a.force)
            if skipped:
                report.write(a.report, "SKIPPED", note=skipped)
                print("MARKET SKIPPED:", skipped)
                return 0
            path = archive.write(session, runs, a.archive)
            status = report.from_runs(session, runs, a.report)
    except Exception as crash:
        report.write(a.report, "FAILED", errors=[{"provider": "job", "what": f"{type(crash).__name__}: {crash}"[:300], "n": 1}])
        print("MARKET FAILED")
        raise
    for r in runs:
        print(f"  {r.kind}: {r.status}, {r.processed} asked, {r.saved} saved, {r.missing} missing, {r.rejected} unusable {r.errors or ''} {r.note or ''}")
    print(f"MARKET {status}: {path}")
    return 1 if status == "FAILED" else 0


if __name__ == "__main__":
    sys.exit(main())
