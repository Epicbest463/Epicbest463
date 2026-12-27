"""GeckoTerminal. Free, no key, about 30 requests a minute."""
from datetime import datetime
from decimal import Decimal
from typing import Any

from app.chains.addresses import asset_address, pool_address
from app.chains.registry import chain
from app.providers.base import Answer, BadRecord, Coin, Http, Observation, ProviderError, collect, number, price

SLUG = "geckoterminal"


class GeckoTerminal:
    slug, batch = SLUG, 30

    def __init__(self, http: Http | None = None):
        self.http = http or Http(SLUG, "https://api.geckoterminal.com/api/v2", per_minute=25)

    def pools(self, chain_slug: str, addresses: list[str]) -> Answer:
        return self._ask(chain_slug, "pools/multi/" + ",".join(addresses))

    def trending(self, chain_slug: str) -> Answer:
        return self._ask(chain_slug, "trending_pools", duration="24h")

    def _ask(self, chain_slug: str, path: str, **params: Any) -> Answer:
        body = self.http.get(f"/networks/{chain(chain_slug).networks[SLUG]}/{path}", include="base_token,quote_token", **params)
        if not isinstance(body, dict) or not isinstance(body.get("data"), list):
            raise ProviderError(SLUG, "the answer has no list of pools")
        tokens = {t["id"]: t.get("attributes") or {} for t in body.get("included") or [] if t.get("type") == "token"}
        return collect(chain_slug, body["data"], lambda c, raw: convert(c, raw, tokens))


def convert(chain_slug: str, raw: dict[str, Any], tokens: dict[str, dict[str, Any]]) -> Observation:
    a, rel, prefix = raw["attributes"], raw["relationships"], chain(chain_slug).networks[SLUG] + "_"

    def coin(side: str) -> Coin:
        token_id = ((rel.get(side) or {}).get("data") or {}).get("id")
        if not token_id or not token_id.startswith(prefix):
            raise BadRecord(f"no {side} on this chain")
        t = tokens.get(token_id, {})
        return Coin(asset_address(chain_slug, token_id.removeprefix(prefix)), t.get("symbol"), t.get("name"), t.get("decimals"))

    day, change = (a.get("transactions") or {}).get("h24") or {}, a.get("price_change_percentage") or {}
    return Observation(
        chain=chain_slug, pool=pool_address(chain_slug, a["address"]), venue=((rel.get("dex") or {}).get("data") or {}).get("id"),
        base=coin("base_token"), quote=coin("quote_token"), price_usd=price(a.get("base_token_price_usd")),
        liquidity_usd=number(a.get("reserve_in_usd"), "liquidity"), volume_24h_usd=number((a.get("volume_usd") or {}).get("h24"), "volume"),
        fdv_usd=number(a.get("fdv_usd"), "fdv"), market_cap_usd=number(a.get("market_cap_usd"), "market cap"),
        trades_24h=int(day["buys"]) + int(day["sells"]) if day.get("buys") is not None and day.get("sells") is not None else None,
        change_1h_pct=number(change.get("h1"), "1h change", low=Decimal(-100)), change_24h_pct=number(change.get("h24"), "24h change", low=Decimal(-100)),
        pool_created_at=datetime.fromisoformat(a["pool_created_at"]) if a.get("pool_created_at") else None)
