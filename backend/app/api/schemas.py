"""The forms of every answer. One thing comes as {"data": {...}}, a list as {"data": [...], "page": {...}}, a problem as {"error": {...}}."""
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Any, Generic, Literal, TypeVar
from uuid import UUID

from fastapi import Depends, Query
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, PlainSerializer, field_validator, model_validator
from sqlalchemy import Select, func, select
from sqlalchemy.orm import Session

from app.chains.registry import CHAINS
from app.db import get_session
from app.validate.candles import STEP

T = TypeVar("T")
STALE = timedelta(hours=3)
Money = Annotated[Decimal, PlainSerializer(lambda v: format(v, "f"), return_type=str)]  # text, so no digit is lost
DB = Annotated[Session, Depends(get_session)]


class Page(BaseModel):
    limit: int
    offset: int
    total: int


class One(BaseModel, Generic[T]):
    data: T


class Many(BaseModel, Generic[T]):
    data: list[T]
    page: Page


class Problem(BaseModel):
    code: str
    message: str
    details: list[Any] = []


class ErrorOut(BaseModel):
    error: Problem


class Paging(BaseModel):
    limit: int = Field(50, ge=1, le=1000)
    offset: int = Field(0, ge=0)


Paged = Annotated[Paging, Query()]


def page_of(session: Session, query: Select, paging: Paging) -> tuple[list[Any], Page]:
    total = session.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
    return list(session.execute(query.limit(paging.limit).offset(paging.offset))), Page(limit=paging.limit, offset=paging.offset, total=total or 0)


def is_stale(seen: datetime | None) -> bool:
    return seen is None or datetime.now(UTC) - seen > STALE


class Row(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class ChainOut(Row):
    id: UUID
    slug: str
    name: str
    family: str
    evm_chain_id: int | None
    enabled: bool


class AssetOut(BaseModel):
    id: UUID
    chain: str
    address: str
    symbol: str | None
    name: str | None
    decimals: int | None
    is_native: bool


class Quote(BaseModel):
    """What one provider said, and when. null = it didn't say."""
    provider: str
    asset_id: UUID
    seen_at: datetime
    stale: bool
    price_usd: Money
    liquidity_usd: Money | None
    volume_24h_usd: Money | None
    fdv_usd: Money | None
    market_cap_usd: Money | None
    trades_24h: int | None
    change_1h_pct: Money | None
    change_24h_pct: Money | None


class PoolOut(BaseModel):
    id: UUID
    chain: str
    address: str
    venue: str | None
    base: AssetOut
    quote: AssetOut
    pool_created_at: datetime | None
    first_seen_at: datetime
    followed_until: datetime
    found_by: str
    quotes: list[Quote]


class CandleOut(BaseModel):
    provider: str
    open_time: datetime
    open: Money
    high: Money
    low: Money
    close: Money
    volume_usd: Money | None
    seen_at: datetime


class ChainOverview(BaseModel):
    chain: str
    pools_followed: int
    pools_seen_lately: int
    volume_24h_usd: Money | None
    liquidity_usd: Money | None
    newest: datetime | None
    stale: bool


class RunOut(BaseModel):
    id: UUID
    kind: str
    provider: str
    chain: str
    status: Literal["RUNNING", "SUCCESS", "PARTIAL_SUCCESS", "FAILED", "SKIPPED"]
    started_at: datetime
    finished_at: datetime | None
    processed: int
    saved: int
    rejected: int
    missing: int
    errors: list[Any]
    note: str | None
    params: dict[str, Any]


class CheckOut(BaseModel):
    id: UUID
    run_id: UUID | None
    pool_id: UUID | None
    check_name: str
    severity: str
    reason: str
    record: dict[str, Any] | None
    created_at: datetime


class DatasetOut(Row):
    id: UUID
    name: str
    version: int
    definition: dict[str, Any]
    checksum: str
    row_count: int
    known_limits: str
    created_at: datetime


class Validation(BaseModel):
    valid: bool
    expected_checksum: str
    checksum: str
    expected_rows: int
    rows: int


def known_chain(slug: str) -> str:
    if slug not in CHAINS:
        raise ValueError(f"unknown chain {slug!r}")
    return slug


ChainSlug = Annotated[str, Field(examples=["solana"])]
Timeframe = Literal["5m", "15m", "1h", "4h", "1d"]
assert set(Timeframe.__args__) == set(STEP)


class Period(BaseModel):
    since: AwareDatetime
    until: AwareDatetime

    @model_validator(mode="after")
    def in_order(self):
        if self.since >= self.until:
            raise ValueError("since must be earlier than until")
        return self


class JobRequest(Period):
    """Download past candles of the pools we follow on one chain."""
    kind: Literal["candles"] = "candles"
    provider: Literal["geckoterminal"] = "geckoterminal"
    chain: ChainSlug
    timeframe: Timeframe
    pool_ids: list[UUID] = Field([], max_length=200)
    _chain = field_validator("chain")(known_chain)


class DatasetRequest(Period):
    name: str = Field(min_length=1, max_length=120, pattern=r"^[\w .-]+$")
    kind: Literal["snapshots", "candles"]
    chains: list[ChainSlug] = Field(min_length=1)
    timeframe: Timeframe | None = None

    @field_validator("chains")
    @classmethod
    def all_known(cls, v: list[str]) -> list[str]:
        return [known_chain(s) for s in v]
