"""Asks every provider which chains it has, and compares that with our registry.

A chain is never switched on by itself: that stays a choice. This only shows that our names still work, and what else there is.
"""
import json
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.chains.registry import CHAINS
from app.models import Provider
from app.providers.base import ProviderError


@dataclass
class Result:
    checked: int = 0
    found: int = 0
    lost: list[str] = field(default_factory=list)       # "GeckoTerminal has no Base (base)"
    errors: list[dict[str, Any]] = field(default_factory=list)

    @property
    def status(self) -> str:
        if not self.found:
            return "FAILED"
        return "PARTIAL_SUCCESS" if self.errors else "SUCCESS"


def discover(session: Session, providers: list[Any]) -> Result:
    """When a provider can't be asked, its last known list stays, with its old date."""
    out = Result()
    for p in providers:
        row = session.scalars(select(Provider).filter_by(slug=p.slug)).one()
        ours = {c.networks[p.slug]: c for c in CHAINS.values() if p.slug in c.networks}
        out.checked += len(ours)
        try:
            has = p.networks()
        except ProviderError as problem:
            out.errors.append({"provider": row.name, "what": problem.reason, "n": 1})
            continue
        row.chains, row.chains_whole, row.chains_checked_at = has.names, has.whole, datetime.now(UTC)
        out.found += len(ours.keys() & has.names.keys())
        for name in sorted(ours.keys() - has.names.keys()):
            out.lost.append(f"{row.name} has no {ours[name].name} ({name})")
            out.errors.append({"provider": row.name, "what": f"does not have {ours[name].name} under the name {name}", "n": 1})
    session.commit()
    return out


def save(session: Session, path: Path) -> None:
    """Kept as a file, because the database may be temporary."""
    body = {p.slug: {"checked_at": p.chains_checked_at.isoformat(), "whole": p.chains_whole, "chains": dict(sorted(p.chains.items()))}
            for p in session.scalars(select(Provider).order_by(Provider.slug)) if p.chains is not None}
    path.parent.mkdir(parents=True, exist_ok=True)
    half = path.with_suffix(".tmp")
    half.write_text(json.dumps(body, indent=1, ensure_ascii=False) + "\n")
    half.replace(path)


def restore(session: Session, path: Path) -> None:
    if not path.exists():
        return
    for slug, x in json.loads(path.read_text()).items():
        row, at = session.scalars(select(Provider).filter_by(slug=slug)).first(), datetime.fromisoformat(x["checked_at"])
        if row and (row.chains_checked_at is None or row.chains_checked_at < at):
            row.chains, row.chains_whole, row.chains_checked_at = x["chains"], x["whole"], at
    session.commit()
