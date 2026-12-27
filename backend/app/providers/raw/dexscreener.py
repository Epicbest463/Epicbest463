"""DexScreener's answers."""
from typing import Any

from pydantic import RootModel

from app.providers.raw.common import Change, Day, Raw, Sent, TradesByTime


class RawCoin(Raw):
    address: str
    symbol: str | None = None
    name: str | None = None


class RawLiquidity(Raw):
    usd: Sent = None


class RawPair(Raw):
    chainId: str
    pairAddress: str
    dexId: str | None = None
    baseToken: RawCoin
    quoteToken: RawCoin
    priceUsd: Sent = None
    liquidity: RawLiquidity | None = None
    volume: Day | None = None
    fdv: Sent = None
    marketCap: Sent = None
    txns: TradesByTime | None = None
    priceChange: Change | None = None
    pairCreatedAt: int | None = None


class RawPairs(Raw):
    """The pairs stay unread here, so that one bad pair doesn't spoil the others. null means it knows none of them."""
    pairs: list[dict[str, Any]] | None


class PairChain(Raw):
    chainId: str


class RawTokenPairs(RootModel[list[PairChain]]):
    pass
