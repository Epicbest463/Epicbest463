"""DexScreener. Free, no key. It gives current values only, no past ones."""
from decimal import Decimal
from typing import Any

from app.chains.addresses import asset_address, pool_address
from app.chains.registry import chain
from app.providers.base import Answer, BadRecord, Coin, Http, Observation, ProviderError, collect, from_ms, number, price

SLUG = "dexscreener"


class DexScreener:
    slug, batch = SLUG, 30

    def __init__(self, http: Http | None = None):
        self.http = http or Http(SLUG, "https://api.dexscreener.com", per_minute=120)

    def pools(self, chain_slug: str, addresses: list[str]) -> Answer:
        body = self.http.get(f"/latest/dex/pairs/{chain(chain_slug).networks[SLUG]}/{','.join(addresses)}")
        if not isinstance(body, dict) or "pairs" not in body or not isinstance(body["pairs"] or [], list):
            raise ProviderError(SLUG, "the answer has no list of pools")
        return collect(chain_slug, body["pairs"] or [], convert)


def convert(chain_slug: str, raw: dict[str, Any]) -> Observation:
    if raw.get("chainId") != chain(chain_slug).networks[SLUG]:
        raise BadRecord(f"it is on another chain: {raw.get('chainId')!r}")

    def coin(side: str) -> Coin:
        t = raw[side]
        return Coin(asset_address(chain_slug, t["address"]), t.get("symbol"), t.get("name"))

    day, change = (raw.get("txns") or {}).get("h24") or {}, raw.get("priceChange") or {}
    return Observation(
        chain=chain_slug, pool=pool_address(chain_slug, raw["pairAddress"]), venue=raw.get("dexId"), base=coin("baseToken"), quote=coin("quoteToken"),
        price_usd=price(raw.get("priceUsd")), liquidity_usd=number((raw.get("liquidity") or {}).get("usd"), "liquidity"),
        volume_24h_usd=number((raw.get("volume") or {}).get("h24"), "volume"), fdv_usd=number(raw.get("fdv"), "fdv"),
        market_cap_usd=number(raw.get("marketCap"), "market cap"),
        trades_24h=int(day["buys"]) + int(day["sells"]) if day.get("buys") is not None and day.get("sells") is not None else None,
        change_1h_pct=number(change.get("h1"), "1h change", low=Decimal(-100)), change_24h_pct=number(change.get("h24"), "24h change", low=Decimal(-100)),
        pool_created_at=from_ms(raw.get("pairCreatedAt")))
