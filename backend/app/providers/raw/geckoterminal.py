"""GeckoTerminal's answers."""
from typing import Any

from app.providers.raw.common import Change, Day, Raw, Sent, TradesByTime


class Id(Raw):
    id: str | None = None


class Link(Raw):
    data: Id | None = None


class Links(Raw):
    base_token: Link | None = None
    quote_token: Link | None = None
    dex: Link | None = None


class PoolFacts(Raw):
    address: str
    base_token_price_usd: Sent = None
    reserve_in_usd: Sent = None
    volume_usd: Day | None = None
    fdv_usd: Sent = None
    market_cap_usd: Sent = None
    transactions: TradesByTime | None = None
    price_change_percentage: Change | None = None
    pool_created_at: str | None = None


class RawPool(Raw):
    attributes: PoolFacts
    relationships: Links


class TokenFacts(Raw):
    symbol: str | None = None
    name: str | None = None
    decimals: int | None = None


class Included(Raw):
    id: str
    type: str | None = None
    attributes: dict[str, Any] | None = None


class RawPools(Raw):
    """The pools stay unread here, so that one bad pool doesn't spoil the others."""
    data: list[dict[str, Any]]
    included: list[Included] | None = None


class CandleFacts(Raw):
    ohlcv_list: list[Any]


class CandleData(Raw):
    attributes: CandleFacts


class CandleCoin(Raw):
    address: str


class CandleMeta(Raw):
    base: CandleCoin


class RawCandles(Raw):
    """The candles stay unread here: app/validate checks them one by one."""
    data: CandleData
    meta: CandleMeta


class NetworkFacts(Raw):
    name: str


class RawNetwork(Raw):
    id: str
    attributes: NetworkFacts


class RawNetworks(Raw):
    data: list[RawNetwork]
