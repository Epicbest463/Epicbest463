"""DexScreener. Free, no key. It gives current values only, no past ones."""
from decimal import Decimal
from typing import Any

from app.chains.addresses import asset_address, pool_address
from app.chains.registry import CHAINS, chain
from app.providers.base import Answer, BadRecord, Coin, Http, Networks, Observation, collect, from_ms, number, price, read
from app.providers.raw.common import Change, Trades
from app.providers.raw.dexscreener import RawCoin, RawPair, RawPairs, RawTokenPairs

SLUG = "dexscreener"


class DexScreener:
    slug, batch = SLUG, 30

    def __init__(self, http: Http | None = None):
        self.http = http or Http(SLUG, "https://api.dexscreener.com", per_minute=120)

    def networks(self) -> Networks:
        """It has no list of chains. So we ask each chain we know for a coin that surely trades there: no answer means it doesn't have the chain."""
        names = {}
        for c in CHAINS.values():
            if (own := c.networks.get(SLUG)) and any(p.chainId == own for p in read(SLUG, RawTokenPairs, self.http.get(f"/tokens/v1/{own}/{c.wrapped}"), "list of pools").root):
                names[own] = c.name
        return Networks(names, whole=False)

    def pools(self, chain_slug: str, addresses: list[str]) -> Answer:
        body = self.http.get(f"/latest/dex/pairs/{chain(chain_slug).networks[SLUG]}/{','.join(addresses)}")
        answer = read(SLUG, RawPairs, body, "list of pools")
        return collect(chain_slug, answer.pairs or [], convert)


def convert(chain_slug: str, raw: dict[str, Any]) -> Observation:
    p = RawPair.model_validate(raw)
    if p.chainId != chain(chain_slug).networks[SLUG]:
        raise BadRecord(f"it is on another chain: {p.chainId!r}")

    def coin(t: RawCoin) -> Coin:
        return Coin(asset_address(chain_slug, t.address), t.symbol, t.name)

    day, change = (p.txns.h24 if p.txns else None) or Trades(), p.priceChange or Change()
    return Observation(
        chain=chain_slug, pool=pool_address(chain_slug, p.pairAddress), venue=p.dexId, base=coin(p.baseToken), quote=coin(p.quoteToken),
        price_usd=price(p.priceUsd), liquidity_usd=number(p.liquidity.usd if p.liquidity else None, "liquidity"),
        volume_24h_usd=number(p.volume.h24 if p.volume else None, "volume"), fdv_usd=number(p.fdv, "fdv"),
        market_cap_usd=number(p.marketCap, "market cap"),
        trades_24h=day.buys + day.sells if day.buys is not None and day.sells is not None else None,
        change_1h_pct=number(change.h1, "1h change", low=Decimal(-100)), change_24h_pct=number(change.h24, "24h change", low=Decimal(-100)),
        pool_created_at=from_ms(p.pairCreatedAt))
