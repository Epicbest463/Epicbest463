"""No test here uses the internet. The answers copy the real ones' form, with made-up values."""
from decimal import Decimal

import httpx
import pytest

from app.providers.base import Http, ProviderError
from app.providers.dexscreener import DexScreener
from app.providers.geckoterminal import GeckoTerminal

A, B, P = "0x" + "a1" * 20, "0x" + "b2" * 20, "0x" + "c3" * 20


def gecko_pool(**kw):
    a = {"address": P, "base_token_price_usd": "0.000000000012345678901234567890", "reserve_in_usd": "0.0", "volume_usd": {"h24": "12.5"}, "fdv_usd": "99", "market_cap_usd": None,
         "transactions": {"h24": {"buys": 3, "sells": 4}}, "price_change_percentage": {"h1": "-1.5", "h24": "250.1"}, "pool_created_at": "2026-12-01T00:00:00Z", **kw}
    return {"id": "eth_" + P, "type": "pool", "attributes": a, "relationships": {"base_token": {"data": {"id": "eth_" + A}}, "quote_token": {"data": {"id": "eth_0x" + "0" * 40}}, "dex": {"data": {"id": "uniswap_v2"}}}}


def gecko_body(*pools):
    return {"data": list(pools), "included": [{"id": "eth_" + A, "type": "token", "attributes": {"symbol": "AAA", "name": "Aaa", "decimals": 18}}]}


def dex_pool(**kw):
    return {"chainId": "ethereum", "dexId": "uniswap", "pairAddress": P.upper().replace("0X", "0x"), "baseToken": {"address": A, "symbol": "AAA", "name": "Aaa"}, "quoteToken": {"address": B, "symbol": "BBB"},
            "priceUsd": "1.10", "volume": {"h24": 5.25}, "txns": {"h24": {"buys": 1, "sells": 0}}, "priceChange": {}, "pairCreatedAt": 1766707200000, **kw}


def http(name, *answers):
    """A client that gives these answers in turn. Its clock moves only when it sleeps."""
    left, state = list(answers), {"t": 0.0, "slept": [], "urls": []}

    def handler(request):
        state["urls"].append(str(request.url))
        a = left.pop(0) if len(left) > 1 else left[0]
        if isinstance(a, Exception):
            raise a
        return a if isinstance(a, httpx.Response) else httpx.Response(200, json=a)

    def sleep(s):
        state["slept"].append(s)
        state["t"] += s

    return Http(name, "https://x.test", 60, client=httpx.Client(transport=httpx.MockTransport(handler)), sleep=sleep, clock=lambda: state["t"]), state


def test_geckoterminal_is_read_exactly():
    h, state = http("geckoterminal", gecko_body(gecko_pool()))
    [o] = GeckoTerminal(h).pools("ethereum", [P]).good
    assert o.price_usd == Decimal("0.000000000012345678901234567890") and (o.chain, o.pool, o.venue) == ("ethereum", P, "uniswap_v2")
    assert (o.base.address, o.base.symbol, o.base.decimals, o.quote.address) == (A, "AAA", 18, "native")
    assert o.trades_24h == 7 and o.change_1h_pct == Decimal("-1.5")
    assert "/networks/eth/pools/multi/" in state["urls"][0]


def test_missing_is_not_zero():
    [g] = GeckoTerminal(http("geckoterminal", gecko_body(gecko_pool()))[0]).pools("ethereum", [P]).good
    assert g.liquidity_usd == 0 and g.liquidity_usd is not None and g.market_cap_usd is None
    [d] = DexScreener(http("dexscreener", {"pairs": [dex_pool()]})[0]).pools("ethereum", [P]).good
    assert d.liquidity_usd is None and d.market_cap_usd is None and d.change_24h_pct is None and d.volume_24h_usd == Decimal("5.25") and d.pool == P


@pytest.mark.parametrize("bad", [{"base_token_price_usd": None}, {"base_token_price_usd": "0"}, {"base_token_price_usd": "NaN"}, {"base_token_price_usd": "-1"}, {"reserve_in_usd": "-5"},
                                 {"volume_usd": {"h24": "lots"}}, {"address": "nope"}, {"price_change_percentage": {"h24": "-101"}}, {"pool_created_at": "yesterday"}])
def test_bad_records_are_kept_apart_with_a_reason(bad):
    a = GeckoTerminal(http("geckoterminal", gecko_body(gecko_pool(**bad), gecko_pool()))[0]).pools("ethereum", [P])
    assert len(a.good) == 1 and len(a.bad) == 1 and a.bad[0][0]


def test_a_record_of_another_chain_is_refused():
    a = DexScreener(http("dexscreener", {"pairs": [dex_pool(chainId="base")]})[0]).pools("ethereum", [P])
    assert not a.good and "another chain" in a.bad[0][0]


@pytest.mark.parametrize("trouble", [httpx.ReadTimeout("x"), httpx.ConnectError("x"), httpx.Response(429), httpx.Response(503), httpx.Response(200, text="<html>")])
def test_trouble_is_tried_again_and_then_works(trouble):
    h, state = http("dexscreener", trouble, trouble, {"pairs": [dex_pool()]})
    assert len(DexScreener(h).pools("ethereum", [P]).good) == 1 and len(state["urls"]) == 3
    assert state["slept"][1] > state["slept"][0] >= 2


@pytest.mark.parametrize(("trouble", "word"), [(httpx.ReadTimeout("x"), "timeout"), (httpx.Response(429), "429"), (httpx.Response(500), "500"), (httpx.Response(200, text="oops"), "JSON")])
def test_trouble_that_stays_is_an_error(trouble, word):
    h, state = http("dexscreener", trouble)
    with pytest.raises(ProviderError, match=word):
        DexScreener(h).pools("ethereum", [P])
    assert len(state["urls"]) == 5


def test_a_refusal_is_not_repeated():
    h, state = http("geckoterminal", httpx.Response(401))
    with pytest.raises(ProviderError, match="401"):
        GeckoTerminal(h).trending("base")
    assert len(state["urls"]) == 1


def test_it_waits_as_long_as_the_service_asks():
    h, state = http("dexscreener", httpx.Response(429, headers={"retry-after": "30"}), {"pairs": None})
    assert DexScreener(h).pools("ethereum", [P]).good == [] and state["slept"][0] >= 30


@pytest.mark.parametrize("body", [{}, {"data": None}, [], {"error": "x"}])
def test_an_answer_of_the_wrong_form_is_an_error(body):
    with pytest.raises(ProviderError):
        GeckoTerminal(http("geckoterminal", body)[0]).pools("ethereum", [P])
    with pytest.raises(ProviderError):
        DexScreener(http("dexscreener", body)[0]).pools("ethereum", [P])


def test_candles_ask_for_older_ones_and_refuse_another_coin():
    from datetime import UTC, datetime
    pool, coin = "0x" + "1" * 40, "0x" + "a" * 40
    asked = []

    def answer(request):
        asked.append(dict(request.url.params) | {"path": request.url.path})
        return httpx.Response(200, json={"data": {"attributes": {"ohlcv_list": [[3600, 1, 1, 1, 1, 0]]}}, "meta": {"base": {"address": coin.upper().replace("0X", "0x")}}})
    g = GeckoTerminal(Http("geckoterminal", "https://x.test/api/v2", per_minute=6000, client=httpx.Client(base_url="https://x.test/api/v2", transport=httpx.MockTransport(answer))))
    assert g.candles("base", pool, coin, "4h", datetime.fromtimestamp(7200, UTC)) == [[3600, 1, 1, 1, 1, 0]]
    assert asked[0]["path"].endswith(f"/networks/base/pools/{pool}/ohlcv/hour") and asked[0]["aggregate"] == "4" and asked[0]["before_timestamp"] == "7199" and asked[0]["currency"] == "usd"
    with pytest.raises(ProviderError, match="another coin"):
        g.candles("base", pool, "0x" + "b" * 40, "1h", datetime.fromtimestamp(7200, UTC))


def names(n, first=0):
    return {"data": [{"id": f"n{i}", "type": "network", "attributes": {"name": f"N{i}"}} for i in range(first, first + n)]}


def test_geckoterminal_gives_its_full_list_of_chains():
    h, state = http("geckoterminal", names(100), names(100, 100), names(7, 200))
    found = GeckoTerminal(h).networks()
    assert len(found.names) == 207 and found.whole and found.names["n206"] == "N206" and [u.split("page=")[1] for u in state["urls"]] == ["1", "2", "3"]
    with pytest.raises(ProviderError, match="list of chains"):
        GeckoTerminal(http("geckoterminal", {"data": [{"id": "x"}]})[0]).networks()
    with pytest.raises(ProviderError, match="no end"):
        GeckoTerminal(http("geckoterminal", names(100))[0]).networks()


def test_dexscreener_is_asked_chain_by_chain():
    def answer(request):
        own = request.url.path.split("/")[3]
        return httpx.Response(200, json=[] if own == "optimism" else [{"chainId": own}])
    found = DexScreener(Http("dexscreener", "https://x.test", 6000, client=httpx.Client(transport=httpx.MockTransport(answer)))).networks()
    assert not found.whole and len(found.names) == 7 and "optimism" not in found.names and found.names["bsc"] == "BNB Chain"


@pytest.mark.parametrize(("bad", "word"), [({"volume": {"h24": True}}, "volume.h24"), ({"priceUsd": {"a": 1}}, "priceUsd"), ({"pairAddress": None}, "pairAddress"), ({"txns": {"h24": {"buys": "many"}}}, "txns.h24.buys")])
def test_a_field_of_another_type_is_refused_by_name(bad, word):
    a = DexScreener(http("dexscreener", {"pairs": [dex_pool(**bad), dex_pool()]})[0]).pools("ethereum", [P])
    assert len(a.good) == 1 and word in a.bad[0][0] and a.bad[0][1]["priceUsd"] is not None


def test_only_the_provider_files_know_the_raw_forms():
    from pathlib import Path
    app = Path(__file__).parent.parent / "app"
    assert not [f for f in app.rglob("*.py") if "providers" not in f.parts and "providers.raw" in f.read_text()]
