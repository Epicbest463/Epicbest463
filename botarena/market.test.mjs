import test from "node:test"; import assert from "node:assert"; import e from "./engine.mjs";
const { marketApi, marketRow, marketLine, marketOld, decisionLines } = e, q = (provider, price, more = {}) => ({ provider, asset_id: "a", seen_at: "2026-12-27T06:00:00Z", price_usd: price, liquidity_usd: "0", volume_24h_usd: null, change_24h_pct: "-50", ...more });
const pool = (quotes, id = "p") => ({ id, chain: "base", base: { id: "a", symbol: "CAT", address: "0xabc" }, quote: { id: "b", symbol: "USD" }, quotes });
const saved = { at: "2026-12-27T06:00:00Z", answers: { "/markets/trending": { data: [pool([q("geckoterminal", "2")])] }, "/chains": { data: [{ slug: "base" }] } }, candles: { p: [[3600, 1, 3, 1, 2, null]] } };
const answer = (body, ok = true) => async url => (answer.url = url, { ok, json: async () => body });
test("the saved copy and a server answer in the same form", async () => {
  const a = marketApi(saved), one = { provider: "geckoterminal", open_time: "1970-01-01T01:00:00.000Z", open: 1, high: 3, low: 1, close: 2, volume_usd: null };
  assert.deepEqual([await a.candles("p"), await a.chains(), (await a.assets("cat")).length, (await a.assets("dog")).length, (await a.assetMarkets("a")).length, a.live], [[one], [{ slug: "base" }], 1, 0, 1, false]);
  const b = marketApi(null, "http://x", answer({ data: [one] })); assert.deepEqual(await b.candles("p"), [one]); assert.match(answer.url, /^http:\/\/x\/api\/v1\/pools\/p\/candles\?/); assert.ok(b.live);
});
test("trouble is an error with a plain reason, never an empty list", async () => {
  await assert.rejects(marketApi(null).chains(), /no market data/); await assert.rejects(marketApi(saved).candles("other"), /no chart/); await assert.rejects(marketApi(saved).jobs(), /doesn't have/);
  await assert.rejects(marketApi(null, "", answer({ error: { message: "The database can't be reached" } }, false)).chains(), /database/);
  await assert.rejects(marketApi(null, "", async () => { throw new Error("x"); }).chains(), /can't be reached/); await assert.rejects(marketApi(null, "", async () => { throw Object.assign(new Error, { name: "TimeoutError" }); }).chains(), /in time/);
});
test("missing stays missing and zero stays zero", () => {
  const r = marketRow(pool([q("geckoterminal", "2")])); assert.deepEqual([r.price, r.pool, r.volume, r.day, r.apart], [2, 0, null, -.5, null]);
  const n = marketRow(pool([])); assert.deepEqual([n.price, n.pool, n.volume, n.day, n.seen, n.from], [null, null, null, null, null, null]);
  assert.equal(marketRow(pool([q("dexscreener", "3")])).from, "dexscreener"); assert.equal(marketRow(pool([q("dexscreener", "1"), q("geckoterminal", "2")])).apart, .5);
  assert.equal(marketRow(pool([q("geckoterminal", "2", { asset_id: "b" })])).price, null);
});
test("old is old, and gaps in a chart are counted", () => {
  assert.ok(marketOld(null, 1) && marketOld(1, 4 * 36e5) && !marketOld(1, 36e5));
  assert.deepEqual(marketLine([{ open_time: "1970-01-01T03:00:00Z", close: "5" }, { open_time: "1970-01-01T00:00:00Z", close: "2" }]), { t: [0, 36e5, 72e5, 108e5], v: [2, 2, 2, 5], empty: 2 });
  assert.deepEqual(marketLine([]), { t: [], v: [], empty: 0 });
});
test("doing nothing for hours is one line, and orders never are", () => {
  const d = (n, action, why, more = {}) => ({ n, at: `2026-12-28T0${n}:00:00Z`, action, coin: action === "HOLD" ? null : "CAT", chain: null, why, outcome: action === "HOLD" ? "NONE" : "FILLED", outcome_why: null, ...more });
  const l = decisionLines([d(6, "HOLD", "a"), d(5, "HOLD", "a"), d(4, "HOLD", "b"), d(3, "SELL", "x"), d(2, "BUY", "y"), d(1, "BUY", "y")]);
  assert.deepEqual(l.map(q => [q.action, q.times]), [["HOLD", 2], ["HOLD", 1], ["SELL", 1], ["BUY", 1], ["BUY", 1]]); assert.equal(l[0].from, Date.parse("2026-12-28T05:00:00Z")); assert.deepEqual(decisionLines([]), []);
});
