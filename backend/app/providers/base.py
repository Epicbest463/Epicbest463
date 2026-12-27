"""What every price provider has in common: asking politely, retrying, and saying clearly when it failed."""
import json
import random
import time
from collections.abc import Callable, Iterable, Iterator
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation
from typing import Any, Protocol

import httpx
from pydantic import BaseModel, ValidationError


class ProviderError(Exception):
    """A request that failed for good, after all retries."""

    def __init__(self, provider: str, reason: str):
        super().__init__(f"{provider}: {reason}")
        self.provider, self.reason = provider, reason


class BadRecord(ValueError):
    """One unusable record inside a good answer."""


@dataclass(frozen=True)
class Coin:
    address: str
    symbol: str | None = None
    name: str | None = None
    decimals: int | None = None


@dataclass(frozen=True)
class Observation:
    """A pool as one provider described it, in our own words. None means it didn't say, which is not zero."""
    chain: str
    pool: str
    venue: str | None
    base: Coin
    quote: Coin
    price_usd: Decimal
    liquidity_usd: Decimal | None = None
    volume_24h_usd: Decimal | None = None
    fdv_usd: Decimal | None = None
    market_cap_usd: Decimal | None = None
    trades_24h: int | None = None
    change_1h_pct: Decimal | None = None
    change_24h_pct: Decimal | None = None
    pool_created_at: datetime | None = None


@dataclass
class Answer:
    """Good records, plus the bad ones with the reason. Nothing is dropped quietly."""
    good: list[Observation]
    bad: list[tuple[str, dict[str, Any]]]


@dataclass(frozen=True)
class Networks:
    """Which chains a provider has, in its own names. whole = this is its full list, not only the ones we asked about."""
    names: dict[str, str]
    whole: bool


class Provider(Protocol):
    slug: str
    batch: int

    def networks(self) -> Networks: ...

    def pools(self, chain: str, addresses: list[str]) -> Answer: ...


def why(problem: Exception) -> str:
    if isinstance(problem, ValidationError):
        return "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in problem.errors(include_url=False, include_input=False))
    return str(problem)


def read[M: BaseModel](provider: str, form: type[M], body: Any, what: str) -> M:
    """The answer in the provider's own form, or an error when it has another form than we know."""
    try:
        return form.model_validate(body)
    except ValidationError as problem:
        raise ProviderError(provider, f"the answer has no {what} ({why(problem)})"[:300]) from None


def collect(chain: str, records: Iterable[dict[str, Any]], convert: Callable[[str, dict[str, Any]], Observation]) -> Answer:
    answer = Answer([], [])
    for raw in records:
        try:
            answer.good.append(convert(chain, raw))
        except (ValueError, KeyError, TypeError, AttributeError, ArithmeticError) as problem:
            answer.bad.append((f"{type(problem).__name__}: {why(problem)}"[:300], raw))
    return answer


def number(value: Any, what: str, low: Decimal | None = Decimal(0)) -> Decimal | None:
    """An exact number, or None when the provider left it out."""
    if value is None or value == "":
        return None
    try:
        n = value if isinstance(value, Decimal) else Decimal(str(value))
    except InvalidOperation:
        raise BadRecord(f"{what} is not a number: {value!r}") from None
    if isinstance(value, bool) or not n.is_finite() or (low is not None and n < low):
        raise BadRecord(f"{what} is impossible: {value!r}")
    return n


def price(value: Any) -> Decimal:
    n = number(value, "price")
    if not n:
        raise BadRecord(f"no usable price: {value!r}")
    return n


def chunks(items: list[str], size: int) -> Iterator[list[str]]:
    return (items[i:i + size] for i in range(0, len(items), size))


class Http:
    """GET with a pause between requests, a timeout, and retries that wait longer each time."""

    def __init__(self, provider: str, base_url: str, per_minute: int, tries: int = 5, timeout: float = 20, client: httpx.Client | None = None,
                 sleep: Callable[[float], None] = time.sleep, clock: Callable[[], float] = time.monotonic):
        self.provider, self.gap, self.tries, self.sleep, self.clock = provider, 60 / per_minute, tries, sleep, clock
        self.client = client or httpx.Client(timeout=timeout)
        self.base_url, self.next_at = base_url, 0.0

    def get(self, path: str, **params: Any) -> Any:
        reason = ""
        for attempt in range(self.tries):
            if (pause := self.next_at - self.clock()) > 0:
                self.sleep(pause)
            self.next_at, wait = self.clock() + self.gap, min(60.0, 2.0 * 2**attempt) + random.random()
            try:
                r = self.client.get(self.base_url + path, params=params)
            except httpx.TimeoutException:
                reason = "timeout"
            except httpx.TransportError as problem:
                reason = f"no connection ({type(problem).__name__})"
            else:
                if r.status_code == 200:
                    try:
                        return json.loads(r.text, parse_float=Decimal)  # floats would lose digits
                    except ValueError:
                        reason = "the answer was not JSON"
                elif r.status_code == 429 or r.status_code >= 500:
                    reason = "too many requests (429)" if r.status_code == 429 else f"server error ({r.status_code})"
                    if (after := r.headers.get("retry-after", "")).isdigit():
                        wait = max(wait, min(60.0, float(after)))
                else:
                    raise ProviderError(self.provider, f"refused ({r.status_code})")  # asking again won't help
            self.next_at = max(self.next_at, self.clock() + wait)
        raise ProviderError(self.provider, f"{reason}, after {self.tries} tries")


def from_ms(value: Any) -> datetime | None:
    return datetime.fromtimestamp(int(value) / 1000, UTC) if value else None
