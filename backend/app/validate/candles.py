"""Checks past candles before anyone may use them for research. Nothing is repaired and no gap is filled."""
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

STEP = {"5m": timedelta(minutes=5), "15m": timedelta(minutes=15), "1h": timedelta(hours=1), "4h": timedelta(hours=4), "1d": timedelta(days=1)}
JUMP = 10  # times the price before
OLD = timedelta(days=2)


@dataclass(frozen=True)
class Candle:
    open_time: datetime
    open: Decimal
    high: Decimal
    low: Decimal
    close: Decimal
    volume_usd: Decimal | None


@dataclass(frozen=True)
class Problem:
    check: str
    severity: str  # "error" = the record can't be used, "warning" = look at it, "info" = good to know
    reason: str
    record: Any = None


@dataclass
class Report:
    good: list[Candle] = field(default_factory=list)
    problems: list[Problem] = field(default_factory=list)

    @property
    def rejected(self) -> int:
        return sum(p.severity == "error" for p in self.problems)


def _read(raw: Any, step: timedelta, now: datetime) -> Candle | Problem | None:
    """One candle, the reason it can't be used, or None when it simply isn't finished yet."""
    if not isinstance(raw, (list, tuple)) or len(raw) != 6 or any(v is None for v in raw[:5]):
        return Problem("missing_value", "error", "A value is missing", plain(raw) if isinstance(raw, (list, tuple)) else str(raw))
    try:
        if any(isinstance(v, bool) for v in raw):
            raise ValueError
        at = datetime.fromtimestamp(int(raw[0]), UTC)
        o, h, l, c = (Decimal(str(v)) for v in raw[1:5])
        v = None if raw[5] is None else Decimal(str(raw[5]))
    except (ValueError, TypeError, InvalidOperation, OverflowError, OSError):
        return Problem("not_a_number", "error", "A value is not a number", plain(raw) if isinstance(raw, (list, tuple)) else str(raw))
    if int(raw[0]) % int(step.total_seconds()) or Decimal(str(raw[0])) != int(raw[0]):
        return Problem("wrong_timestamp", "error", f"{at} is not the start of a candle", plain(raw) if isinstance(raw, (list, tuple)) else str(raw))
    if at > now:
        return Problem("wrong_timestamp", "error", f"{at} is in the future", plain(raw) if isinstance(raw, (list, tuple)) else str(raw))
    if not all(x.is_finite() for x in (o, h, l, c, *([] if v is None else [v]))):
        return Problem("not_a_number", "error", "A value is not a real number", plain(raw) if isinstance(raw, (list, tuple)) else str(raw))
    if min(o, h, l, c) <= 0 or (v is not None and v < 0):
        return Problem("negative_or_zero", "error", "A price is zero or lower, or the volume is negative", plain(raw) if isinstance(raw, (list, tuple)) else str(raw))
    if h < max(o, l, c) or l > min(o, c):
        return Problem("invalid_ohlc", "error", "The high or low doesn't fit the other prices", plain(raw) if isinstance(raw, (list, tuple)) else str(raw))
    return None if at + step > now else Candle(at, o, h, l, c, v)


def check_candles(rows: Iterable[Any], timeframe: str, start: datetime, end: datetime, now: datetime) -> Report:
    """Rows come as [seconds, open, high, low, close, volume], in the order the provider gave them (newest first or oldest first)."""
    step, report, seen, times = STEP[timeframe], Report(), {}, []
    for raw in rows:
        c = _read(raw, step, now)
        if isinstance(c, Problem):
            report.problems.append(c)
        elif c and start <= c.open_time < end:
            times.append(c.open_time)
            if c.open_time not in seen:
                seen[c.open_time] = c
            elif seen[c.open_time] == c:
                report.problems.append(Problem("duplicate", "warning", f"{c.open_time} came twice", plain(raw)))
            else:
                report.problems.append(Problem("conflicting_duplicate", "error", f"{c.open_time} came twice with different values", plain(raw)))
    if times != sorted(times) and times != sorted(times, reverse=True):
        report.problems.append(Problem("wrong_order", "warning", "The candles were not in order"))
    report.good = [seen[t] for t in sorted(seen)]
    report.problems += _gaps(report.good, step, start, end, now)
    return report


def _gaps(good: list[Candle], step: timedelta, start: datetime, end: datetime, now: datetime) -> list[Problem]:
    if not good:
        return [Problem("incomplete_period", "warning", "No candles at all for this period")]
    out = []
    if good[0].open_time - start > step:
        out.append(Problem("incomplete_period", "info", f"Starts at {good[0].open_time}, asked from {start}"))
    if min(end, now) - good[-1].open_time > OLD + step:
        out.append(Problem("stale", "warning", f"The newest candle is from {good[-1].open_time}"))
    holes = [(a.open_time, b.open_time) for a, b in zip(good, good[1:]) if b.open_time - a.open_time > step]
    if holes:
        n = sum((b - a) // step - 1 for a, b in holes)
        out.append(Problem("missing_candles", "info", f"{n} missing in {len(holes)} gaps. Often this means nobody traded",
                           {"gaps": [[a.isoformat(), b.isoformat()] for a, b in holes[:50]]}))
    out += [Problem("odd_jump", "warning", f"{a.close} to {b.close} at {b.open_time}") for a, b in zip(good, good[1:]) if max(a.close, b.close) > JUMP * min(a.close, b.close)]
    return out


def plain(raw: Any) -> Any:
    return [str(v) for v in raw]
