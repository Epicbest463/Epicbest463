// The only place on the site that knows where market data comes from. The page asks marketApi() and never a data provider.
// saved: the backend's own answers, copied into the page when it was built (claude.ai lets a page contact no server).
// server: the address of a running backend, or null. Then the same questions go there. The answers have the same form either way.
const MARKET_OLD = 3 * 36e5;
function marketApi(saved, server = null, get = (...a) => fetch(...a)) {
  const page = l => ({ data: l, page: { limit: l.length, offset: 0, total: l.length } });
  async function ask(path) {
    if (server === null) {
      if (!saved) throw new Error("This copy of the site has no market data in it.");
      const [p, q] = path.split("?"), chart = p.match(/^\/pools\/([^/]+)\/candles$/), same = p.match(/^\/assets\/([^/]+)\/markets$/);
      if (chart) { const l = saved.candles[chart[1]]; if (!l) throw new Error("This copy of the site has no chart for this coin."); return page(l.map(([t, open, high, low, close, v]) => ({ provider: "geckoterminal", open_time: new Date(t * 1000).toISOString(), open, high, low, close, volume_usd: v }))); }
      if (same) return page(saved.answers["/markets/trending"].data.filter(x => x.base.id === same[1] || x.quote.id === same[1]));
      if (p === "/assets") { const w = decodeURIComponent((q || "").match(/search=([^&]*)/)?.[1] || "").toLowerCase(), all = new Map(saved.answers["/markets/trending"].data.map(x => [x.base.id, x.base])); return page([...all.values()].filter(a => !w || (a.symbol || "").toLowerCase().includes(w) || a.address.toLowerCase() === w)); }
      if (!saved.answers[p]) throw new Error("This copy of the site doesn't have that.");
      return saved.answers[p];
    }
    let r, j;
    try { r = await get(server + "/api/v1" + path, { signal: AbortSignal.timeout(15e3) }); j = await r.json(); }
    catch (e) { throw new Error(e.name === "TimeoutError" ? "The server didn't answer in time." : "The server can't be reached."); }
    if (!r.ok) throw new Error(j.error?.message || "The server answered with an error.");
    return j;
  }
  const list = path => ask(path).then(j => j.data);
  return {
    live: server !== null, at: () => server === null ? Date.parse(saved?.at || 0) : Date.now(),
    chains: () => list("/chains"), assets: w => list("/assets?search=" + encodeURIComponent(w)), assetMarkets: id => list(`/assets/${id}/markets`),
    overview: () => list("/markets/overview"), markets: () => list("/markets/trending?limit=1000"), candles: id => list(`/pools/${id}/candles?timeframe=1h&limit=1000&since=${new Date(Date.now() - 3 * 864e5).toISOString()}`),
    providers: () => list("/system/providers"), jobs: () => list("/ingestion/jobs?limit=40"), quality: () => list("/ingestion/quality?limit=60"), datasets: () => list("/datasets"), bots: () => list("/research/bots"),
    portfolios: () => list("/portfolios"), compare: () => list("/portfolios/compare"), collective: () => list("/research/collective"), decisions: id => list(`/portfolios/${id}/decisions?limit=40`),
  };
}
// What to show for one coin: GeckoTerminal's numbers, or DexScreener's where that said nothing. n = null when nobody said.
function marketRow(p) {
  const by = Object.fromEntries(p.quotes.map(q => [q.provider, q])), g = by.geckoterminal, d = by.dexscreener, q = g || d, num = v => v == null ? null : +v;
  const seen = q ? Date.parse(q.seen_at) : null, mine = q && q.asset_id === p.base.id;
  return { id: p.id, chain: p.chain, name: p.base.symbol || p.base.address.slice(0, 6), from: q?.provider || null, seen, price: mine ? num(q.price_usd) : null, day: q?.change_24h_pct == null ? null : q.change_24h_pct / 100, volume: num(q?.volume_24h_usd), pool: num(q?.liquidity_usd),
    apart: g && d && g.asset_id === d.asset_id && !marketOld(Date.parse(d.seen_at), seen) ? Math.abs(g.price_usd - d.price_usd) / Math.max(g.price_usd, d.price_usd) : null };
}
const marketOld = (seen, now) => !seen || now - seen > MARKET_OLD;
// One point per hour. An hour without a candle keeps the last price and is counted, so the chart can say so.
function marketLine(candles) {
  const H = 36e5, l = candles.map(c => [Date.parse(c.open_time), +c.close]).sort((a, b) => a[0] - b[0]), t = [], v = []; let empty = 0;
  l.forEach(([at, close], i) => { if (i) for (let x = l[i - 1][0] + H; x < at; x += H) { t.push(x); v.push(l[i - 1][1]); empty++; } t.push(at); v.push(close); });
  return { t, v, empty };
}
// A bot decides every hour, so the same "did nothing" in a row becomes one line. Newest first, as it comes in.
function decisionLines(list) {
  const out = []; for (const d of list) { const last = out.at(-1), at = Date.parse(d.at); if (d.action === "HOLD" && last?.action === "HOLD" && last.why === d.why) { last.times++; last.from = at; } else out.push({ action: d.action, coin: d.coin, chain: d.chain, why: d.why, outcome: d.outcome, more: d.outcome_why, bots: d.saw?.bots || [], at, from: at, times: 1 }); } return out;
}
