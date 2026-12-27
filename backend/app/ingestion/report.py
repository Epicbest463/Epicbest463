"""Tells the website how the last round went, in the same form as the site's own jobs (botarena/job.mjs)."""
import json
import os
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.chains.registry import CHAINS, PROVIDERS
from app.models import Chain, IngestionRun, Provider


def total(statuses: list[str]) -> str:
    """The whole round is only a success when every part that had work to do was one."""
    real = {s for s in statuses if s != "SKIPPED"}
    if not real:
        return "SKIPPED"
    if real == {"SUCCESS"}:
        return "SUCCESS"
    return "FAILED" if real == {"FAILED"} else "PARTIAL_SUCCESS"


def write(path: Path, status: str, *, title="Market history", every=1, sources=tuple(PROVIDERS.values()), processed=0, saved=0, missing=0, errors=(), note=None, now: datetime | None = None) -> None:
    ms = int((now or datetime.now(UTC)).timestamp() * 1000)
    old = json.loads(path.read_text()) if path.exists() else {}
    body = {
        "title": title, "chains": [c.name for c in CHAINS.values() if c.enabled], "sources": list(sources), "every": every,
        "lastOk": ms if status == "SUCCESS" else old.get("lastOk"), "lastData": ms if saved else old.get("lastData"), "lastTry": ms,
        "log": [*old.get("log", [])[-47:], [ms, status]], "status": status, "finished": ms, "processed": processed, "saved": saved, "missing": missing,
        "errors": list(errors), "note": note}
    path.parent.mkdir(parents=True, exist_ok=True)
    half = path.with_suffix(".tmp")
    half.write_text(json.dumps(body, separators=(",", ":")) + "\n")
    os.replace(half, path)


def from_runs(session: Session, runs: list[IngestionRun], path: Path, kind="snapshots", **look: Any) -> str:
    chains, providers = ({i: s for i, s in session.execute(select(m.id, m.name))} for m in (Chain, Provider))
    snaps, errors = [r for r in runs if r.kind == kind], Counter()
    for r in runs:
        for e in r.errors:
            errors[providers[r.provider_id], f"{e['reason']} on {chains[r.chain_id]}"] += e["times"]
        if r.rejected:
            errors[providers[r.provider_id], f"unusable records on {chains[r.chain_id]}"] += r.rejected
    status = total([r.status for r in runs])
    write(path, status, processed=sum(r.processed for r in snaps), saved=sum(r.saved for r in snaps), missing=sum(r.missing for r in snaps),
          errors=[{"provider": p, "what": w, "n": n} for (p, w), n in errors.items()], note="Nothing to do" if status == "SKIPPED" else None, **look)
    return status
