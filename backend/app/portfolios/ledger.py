"""The record of every simulated decision, in one small file per round. Once written, a file only changes when the market data behind it changed.

The bots are replayed from the saved rounds every time. If the replay ever says something else than the record while its data is the same,
then a rule or the code was changed, and that is an error: the past is not for editing.
"""
import hashlib
import json
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

from app.bots.replay import Played
from app.bots.rules import START
from app.collective.manager import Collective, played
from app.ingestion.archive import files

FORMAT = 1


class HistoryChanged(RuntimeError):
    pass


@dataclass
class Written:
    rounds: int = 0
    new: int = 0
    revised: list[str] = field(default_factory=list)    # rounds worked out again, because older market data came in later


def of_rounds(x: Played, c: Collective, market: list[Path]) -> list[dict[str, Any]]:
    """What goes in each file. data = a fingerprint of all market files up to that round."""
    prints, mark = [], hashlib.sha256()
    views, seen = {at: (v, end) for (at, v), end in zip(c.views, c.ends, strict=True)}, 0
    for f in market:
        mark.update(hashlib.sha256(f.read_bytes()).digest())
        prints.append((f, mark.hexdigest()[:16]))
    by_name, out, before = {"/".join(f.parts[-4:]).removesuffix(".json.gz"): m for f, m in prints}, [], [0] * len(x.bots)
    for at, ends in x.ends:
        name = f"{at:%Y/%m/%d/%H%M%S}"
        out.append({"format": FORMAT, "round": at.isoformat(), "simulated": True, "data": by_name[name], "file": name,
                    "portfolios": {p.bot.id: p.log[a:b] for p, a, b in zip(x.bots, before, ends, strict=True)}})
        before = ends
        if at in views:                                                 # the collective started later, and older files stay as they are
            v, end = views[at]
            out[-1] |= {"format": 2, "market": {"condition": v.market, "up": v.up, "coins": v.coins}, "findings": v.found, "trust": v.trust}
            out[-1]["portfolios"]["collective"], seen = (c.manager.log or [])[seen:end], end
    return out


def save(folder: Path, rounds: list[dict[str, Any]], now: datetime | None = None) -> Written:
    done, waiting = Written(rounds=len(rounds)), []
    for r in rounds:
        path, new = folder / f"{r['file']}.json", json.dumps(r, separators=(",", ":"), ensure_ascii=False) + "\n"
        old = path.read_text() if path.exists() else None
        if old == new:
            continue
        if old is None:
            done.new += 1
        elif json.loads(old)["data"] == r["data"]:
            raise HistoryChanged(f"The record of round {r['file']} says something else now, with the same market data. Nothing was written.")
        else:
            done.revised.append(r["file"])
        waiting.append((path, new))
    for path, new in waiting:
        path.parent.mkdir(parents=True, exist_ok=True)
        half = path.with_suffix(".tmp")
        half.write_text(new)
        half.replace(path)
    if done.revised:
        with (folder / "revisions.jsonl").open("a") as f:
            f.write(json.dumps({"noticed": (now or datetime.now(UTC)).isoformat(), "first": done.revised[0], "rounds": len(done.revised), "why": "Older market data came in later, so the decisions after it were worked out again."}) + "\n")
    return done


def record(data: Path) -> tuple[Played, Collective, Written]:
    market = files(data / "market", START - timedelta(days=1))
    x, c = played(data / "market")
    return x, c, save(data / "portfolios", of_rounds(x, c, market))
