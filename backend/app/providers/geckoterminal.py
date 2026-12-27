"""GeckoTerminal. Free, no key, about 30 requests a minute."""
from datetime import datetime
from decimal import Decimal
from typing import Any

from app.chains.addresses import asset_address, pool_address
from app.chains.registry import chain
from app.providers.base import Answer, BadRecord, Coin, Http, Networks, Observation, ProviderError, collect, number, price, read
from app.providers.raw.common import Change, Trades
from app.providers.raw.geckoterminal import Link, RawCandles, RawNetworks, RawPool, RawPools, TokenFacts

SLUG, PAGE = "geckoterminal", 1000
TIMEFRAMES = {"5m": ("minute", 5), "15m": ("minute", 15), "1h": ("hour", 1), "4h": ("hour", 4), "1d": ("day", 1)}


class GeckoTerminal:
    slug, batch = SLUG, 30

    def __init__(self, http: Http | None = None, per_minute: int = 25):
        self.http = http or Http(SLUG, "https://api.geckoterminal.com/api/v2", per_minute=per_minute)

    def pools(self, chain_slug: str, addresses: list[str]) -> Answer:
        return self._ask(chain_slug, "pools/multi/" + ",".join(addresses))

    def trending(self, chain_slug: str) -> Answer:
        return self._ask(chain_slug, "trending_pools", duration="24h")

    def candles(self, chain_slug: str, pool: str, base: str, timeframe: str, before: datetime) -> list[Any]:
        """Up to 1,000 candles that opened before this time, newest first, as [seconds, open, high, low, close, dollars traded]."""
        unit, size = TIMEFRAMES[timeframe]
        body = self.http.get(f"/networks/{chain(chain_slug).networks[SLUG]}/pools/{pool}/ohlcv/{unit}", aggregate=size, limit=PAGE,
                             before_timestamp=int(before.timestamp()) - 1, currency="usd", token="base")
        answer = read(SLUG, RawCandles, body, "candles")
        coin = answer.meta.base.address
        if asset_address(chain_slug, coin) != base:
            raise ProviderError(SLUG, f"the candles are of another coin ({coin})")
        return answer.data.attributes.ohlcv_list

    def networks(self) -> Networks:
        """Its full list, 100 on a page."""
        names: dict[str, str] = {}
        for page in range(1, 21):
            found = read(SLUG, RawNetworks, self.http.get("/networks", page=page), "list of chains").data
            names |= {n.id: n.attributes.name for n in found}
            if len(found) < 100:
                return Networks(names, whole=True)
        raise ProviderError(SLUG, "the list of chains has no end")

    def _ask(self, chain_slug: str, path: str, **params: Any) -> Answer:
        body = self.http.get(f"/networks/{chain(chain_slug).networks[SLUG]}/{path}", include="base_token,quote_token", **params)
        answer = read(SLUG, RawPools, body, "list of pools")
        tokens = {t.id: TokenFacts.model_validate(t.attributes or {}) for t in answer.included or [] if t.type == "token"}
        return collect(chain_slug, answer.data, lambda c, raw: convert(c, raw, tokens))


def convert(chain_slug: str, raw: dict[str, Any], tokens: dict[str, TokenFacts]) -> Observation:
    pool, prefix = RawPool.model_validate(raw), chain(chain_slug).networks[SLUG] + "_"
    a, rel = pool.attributes, pool.relationships

    def coin(link: Link | None, side: str) -> Coin:
        token_id = link.data.id if link and link.data else None
        if not token_id or not token_id.startswith(prefix):
            raise BadRecord(f"no {side} on this chain")
        t = tokens.get(token_id) or TokenFacts()
        return Coin(asset_address(chain_slug, token_id.removeprefix(prefix)), t.symbol, t.name, t.decimals)

    day, change = (a.transactions.h24 if a.transactions else None) or Trades(), a.price_change_percentage or Change()
    return Observation(
        chain=chain_slug, pool=pool_address(chain_slug, a.address), venue=rel.dex.data.id if rel.dex and rel.dex.data else None,
        base=coin(rel.base_token, "base_token"), quote=coin(rel.quote_token, "quote_token"), price_usd=price(a.base_token_price_usd),
        liquidity_usd=number(a.reserve_in_usd, "liquidity"), volume_24h_usd=number(a.volume_usd.h24 if a.volume_usd else None, "volume"),
        fdv_usd=number(a.fdv_usd, "fdv"), market_cap_usd=number(a.market_cap_usd, "market cap"),
        trades_24h=day.buys + day.sells if day.buys is not None and day.sells is not None else None,
        change_1h_pct=number(change.h1, "1h change", low=Decimal(-100)), change_24h_pct=number(change.h24, "24h change", low=Decimal(-100)),
        pool_created_at=datetime.fromisoformat(a.pool_created_at) if a.pool_created_at else None)
