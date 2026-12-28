"""After every round: python -m app.portfolios.run --data ../data --report ../botarena/jobs/portfolios.json"""
import argparse
import sys
from pathlib import Path

from sqlalchemy.orm import Session

from app.bots.rules import BOTS
from app.chains.registry import sync_registry
from app.db import engine
from app.ingestion import report
from app.portfolios import ledger, store

LOOK = {"title": "Bots' decisions", "sources": ["Our own simulation"]}


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--data", type=Path, required=True)
    p.add_argument("--report", type=Path, required=True)
    a = p.parse_args()
    try:
        played, w = ledger.record(a.data)
        with Session(engine()) as session:
            sync_registry(session)
            n = store.load(session, played, a.data / "market", {b.id: b.buys for b in BOTS})
    except Exception as crash:
        report.write(a.report, "FAILED", errors=[{"provider": "job", "what": f"{type(crash).__name__}: {crash}"[:300], "n": 1}], **LOOK)
        print("DECISIONS FAILED")
        raise
    note = f"{len(w.revised)} rounds were worked out again, because older market data came in later" if w.revised else None if w.new else "No new round"
    status = "SUCCESS" if w.new or w.revised else "SKIPPED"
    report.write(a.report, status, processed=w.new + len(w.revised), saved=w.new + len(w.revised), note=note, **LOOK)
    print(f"DECISIONS {status}: {w.new} new rounds, {len(w.revised)} worked out again, {n} records in the database")
    return 0


if __name__ == "__main__":
    sys.exit(main())
