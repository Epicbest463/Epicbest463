"""Once a day: python -m app.discover --data ../data --report ../botarena/jobs/chains.json"""
import argparse
import sys
from pathlib import Path

from sqlalchemy.orm import Session

from app.chains import discover
from app.chains.registry import CHAINS, sync_registry
from app.db import engine
from app.ingestion import report
from app.providers.dexscreener import DexScreener
from app.providers.geckoterminal import GeckoTerminal

LOOK = {"title": "Chains the sources have", "every": 24}


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--data", type=Path, required=True)
    p.add_argument("--report", type=Path, required=True)
    a = p.parse_args()
    try:
        with Session(engine()) as session:
            sync_registry(session)
            session.commit()
            discover.restore(session, a.data / "providers.json")
            r = discover.discover(session, [GeckoTerminal(per_minute=15), DexScreener()])
            discover.save(session, a.data / "providers.json")
    except Exception as crash:
        report.write(a.report, "FAILED", errors=[{"provider": "job", "what": f"{type(crash).__name__}: {crash}"[:300], "n": 1}], **LOOK)
        print("CHAINS FAILED")
        raise
    report.write(a.report, r.status, processed=r.checked, saved=r.found, missing=len(r.lost), errors=r.errors, **LOOK)
    print(f"CHAINS {r.status}: {r.found} of {r.checked} names work ({len(CHAINS)} chains, 2 sources) {r.errors or ''}")
    return 1 if r.status == "FAILED" else 0


if __name__ == "__main__":
    sys.exit(main())
