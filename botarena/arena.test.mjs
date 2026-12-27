import test from "node:test";
import assert from "node:assert/strict";
import e from "./engine.mjs";
const H = 4 * 3600e3; let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
function fake(n, end = e.START) {
  return Object.fromEntries(e.COINS.map(c => { let p = 100; return [c, Array.from({ length: n }, (_, i) => { const o = p; p *= Math.exp((rnd() - .5) * (rnd() < .04 ? .4 : .06)); return [end - (n - i) * H, o, Math.max(o, p) * (1 + rnd() * rnd() * .06), Math.min(o, p) * (1 - rnd() * rnd() * .06), p, 1e6 * (.2 + rnd() * (rnd() < .05 ? 8 : 1))]; })]; }));
}
const raw = fake(1500), m = e.align(raw), get = e.signals(m);
test("there are exactly 60 different bots", () => { assert.equal(e.BOTS.length, 60); assert.equal(new Set(e.BOTS.map(b => b.id)).size, 60); assert.equal(new Set(e.BOTS.map(b => b.icon)).size, 60); for (const b of e.BOTS) assert.ok(e.FAMILIES.includes(b.family)); });
test("every bot gives a clean 0..1 answer and actually trades", () => {
  for (const b of e.BOTS) { let moved = 0; for (const c of e.COINS) { const s = get(b.id, c); assert.equal(s.length, 1500); s.forEach((v, i) => { assert.ok(v >= 0 && v <= 1, b.id); if (i && v !== s[i - 1]) moved++; }); } if (!["dca", "hold"].includes(b.id)) assert.ok(moved > 0 || b.id === "miser", b.id + " never trades"); }
});
test("no bot peeks at the future", () => {
  for (const cut of [900, 1203]) { const g = e.signals(e.align(Object.fromEntries(e.COINS.map(c => [c, raw[c].slice(0, cut)])))); for (const b of e.BOTS) for (const c of e.COINS) assert.deepEqual([...g(b.id, c)], [...get(b.id, c).slice(0, cut)], b.id); }
});
test("fees match the published tiers", () => { const f = e.FEES.fomo; assert.equal(f(4), .1); assert.equal(f(20), .4); assert.equal(f(50), .95); assert.equal(f(1000), 5); });
const flat = { n: 20, t: [], o: Array(20).fill(1), c: Array(20).fill(1) };
test("a flat price loses exactly the costs, and holding cash loses nothing", () => {
  const s = Array(20).fill(0); s[2] = s[3] = 1; const r = e.account(flat, s, "DOGE", 0, 20, "fomo");
  const q = (100 - .95) / 1.003, g = q * .997; assert.ok(Math.abs(r.net - (g - .95)) < 1e-9, r.net); assert.equal(r.done, 1); assert.equal(r.wins, 0);
  assert.equal(e.account(flat, Array(20).fill(0), "DOGE", 0, 20, "fomo").net, 100);
});
test("trades fill at the next candle's open, never the signal candle", () => { const b = { n: 5, t: [], o: [1, 1, 1, 2, 2], c: [1, 1, 2, 2, 2] }, r = e.account(b, [0, 0, 1, 1, 1], "BTC", 0, 5, "none"); assert.deepEqual(r.marks, [[3, 1, 2]]); assert.equal(r.net, 100); });
test("new candles extend the data to the same result as loading it all", () => {
  const x = e.extend(e.align(Object.fromEntries(e.COINS.map(c => [c, raw[c].slice(0, 1400)]))), Object.fromEntries(e.COINS.map(c => [c, raw[c].slice(1399)])));
  for (const c of e.COINS) assert.deepEqual(x[c], m[c]);
});
test("passing needs all four past checks plus 8 weeks of live practice", () => {
  const r = (p, q, l, d = 20) => ({ past: { net: p }, recent: { net: q }, live: { net: l, done: d } }), h = r(40, 80, 90), bar = { past: 72, recent: 98 };
  assert.equal(e.judge(r(120, 110, 120), h, bar, 3).status, "trial"); assert.equal(e.judge(r(120, 110, 120), h, bar, 60).status, "passed"); assert.equal(e.judge(r(120, 110, 120, 2), h, bar, 60).status, "trial");
  assert.equal(e.judge(r(120, 110, 96), h, bar, 60).status, "failed"); assert.equal(e.judge(r(120, 96, 120), h, bar, 60).status, "failed");
});
test("daily winners: full days only, ties share, no gain means no winner", () => {
  const H = 4 * 3600e3, c = (...v) => [50, ...v.flatMap(x => Array(6).fill(x))], cur = { a: c(55, 55, 50), b: c(55, 56, 50), cash: c(50, 50, 50) };
  const p = e.podium(cur, 18, e.START + 18 * H); assert.equal(p.days, 3); assert.deepEqual(p.wins, { a: 1, b: 2 }); assert.deepEqual(p.log[0].first.sort(), ["a", "b"]); assert.deepEqual(p.log[2].first, []);
  assert.equal(e.podium(cur, 18, e.START + 17.5 * H).days, 2); assert.equal(e.podium(cur, 0, e.START - 1).days, 0);
});
test("every bot has a lesson whose stops, targets and time limits match its code", () => {
  assert.deepEqual(Object.keys(e.LESSONS).sort(), e.BOTS.map(b => b.id).sort());
  for (const b of e.BOTS) {
    const [level, setup, buy, sell, risk] = e.LESSONS[b.id], text = sell.join(" "), src = b.sig.toString(); assert.ok([1, 2, 3].includes(level) && setup && buy.length && sell.length && risk, b.id);
    const o = src.match(/\{ ((?:stop|take|trail|max): [^}]*) \}/g)?.at(-1) || "";
    for (const [, k, v] of o.matchAll(/(stop|take|trail|max): ([\d.]+)/g)) assert.ok(text.includes(k === "max" ? `${v / 6} days` : k === "take" ? `${Math.round(v * 100)}% above what you paid` : k === "stop" ? `${Math.round(v * 100)}% below what you paid` : `${Math.round(v * 100)}% below its highest close`), `${b.id} ${k} ${v}`);
  }
});
test("The 100 Test: 100 unique strategies, clean signals, no peeking at the future", () => {
  assert.equal(e.HUNDRED.length, 100); assert.equal(new Set(e.HUNDRED.map(b => b.id)).size, 100); assert.equal(new Set(e.HUNDRED.map(b => b.name)).size, 100);
  const long = fake(2400), a = e.align(long), g = e.signals100(a, null), cut = 1603, s = e.align(Object.fromEntries(e.COINS.map(c => [c, long[c].slice(0, cut)]))), h = e.signals100(s, null);
  for (const b of e.EXTRA) { let moved = 0; for (const c of e.COINS) { const x = g(b.id, c); x.forEach((v, i) => { assert.ok(v >= 0 && v <= 1, b.id); if (i && v !== x[i - 1]) moved++; }); assert.deepEqual([...h(b.id, c)], [...x.slice(0, cut)], b.id); } if (b.id !== "halfin") assert.ok(moved > 0, b.id + " never trades"); assert.ok(b.about && e.FAMILIES.includes(b.family)); }
});
test("the 100 tests are fixed, do not repeat, end before live practice, and use $100", () => {
  assert.equal(e.TESTS.length, 100); assert.equal(new Set(e.TESTS.map(String)).size, 100); assert.ok(Math.max(...e.TESTS.map(t => t[1])) + 180 <= 600 + 24 * 180);
  assert.equal(e.account(flat, Array(20).fill(0), "DOGE", 0, 20, "fomo", false, 100).net, 100);
  const big = e.align(fake(4980)), hold = e.exam(big, c => new Float64Array(4980).fill(0), "fomo"); assert.deepEqual([hold.won, hold.sat, hold.avg], [0, 100, 0]);
});
test("the 1,000 tests use 100 different coins", () => { assert.equal(new Set(e.COINS100).size, 100); for (const c of e.COINS) assert.ok(e.COINS100.includes(c)); });
test("The 1,000 tests are complete, and Grand Strategy never peeks ahead", async () => {
  const { readFileSync } = await import("node:fs"), T = JSON.parse(readFileSync(new URL("./thousand.json", import.meta.url))); for (const b of [...e.HUNDRED, ...e.GRAND]) assert.equal(T.res[b.id].n, 1000, b.id);
  for (const g of e.GRAND) { const s = g.sig(m.SOL, m), cut = 1203, a = e.align(Object.fromEntries(e.COINS.map(c => [c, raw[c].slice(0, cut)]))); assert.deepEqual([...g.sig(a.SOL, a)], [...s.slice(0, cut)]); assert.ok(s.every(v => v === 0 || v === 1)); }
});
test("biggest win and loss point at the right test", () => {
  const x = e.extremes([3, -60, 12, -50, 0], [["A", 1], ["B", 2], ["C", 3], ["D", 4], ["E", 5]]); assert.deepEqual(x, { top: [12, "C", 3], low: [-60, "B", 2], half: 2 });
});
test("meme trades: fees, stops, dead pools and timing", () => {
  const T = 1e12, M = 3e5, W = Object.fromEntries(e.MEME_WAYS.map(w => [w.id, w])), c = { price: 1, pool: 1e9 }, k = (i, o, h, l, x, v = 1e4) => [T + i * M, o, h, l, x, v];
  assert.ok(Math.abs(e.memeTrade(c, [], T, W.h12) + 1.9) < .02);                                   // no trades: only the two fees
  assert.ok(e.memeTrade({ price: 1, pool: 2000 }, [], T, W.h12) < -15);                            // a tiny pool costs a lot
  assert.ok(Math.abs(e.memeTrade(c, [k(1, 1, 3, 1, 3)], T, W.double) - 97) < 1);                   // doubles: sold at 2x, not 3x
  assert.ok(e.memeTrade(c, [k(1, 1, 3, .4, .4)], T, W.double) < -60);                              // both in one candle: the stop counts
  assert.ok(e.memeTrade(c, [k(1, 1, 3, 1, 1, 10)], T, W.double) < 0);                              // nobody there to buy at the top
  assert.equal(e.memeTrade(c, [k(1, 1, 5, 1, 5)], T, W.h12, true), -100);                          // price looks great, pool is empty
  assert.ok(Math.abs(e.memeTrade(c, [k(-1, 9, 9, 9, 9), k(1, 1, 1, 1, 1), k(12, 7, 7, 7, 7)], T, W.h1) + 1.9) < .02); // ignores before and after
  assert.equal(e.memeSell(100, 0), 0);
});
test("luck check drops the three best results", () => { assert.deepEqual(e.lucky([5, -4, 50, 1, 20, -3]), [69, -6]); });
test("trade log adds up: one entry per finished trade, and its profits match the account", () => {
  for (const id of ["crash", "turtle", "rsi"]) for (const c of ["BTC", "WIF"]) {
    const r = e.account(m[c], get(id, c), c, 600, 1500, "fomo"), T = r.trips; assert.equal(T.length, r.done); assert.equal(T.filter(x => x[2] > 0).length, r.wins); assert.ok(T.every(x => x[1] > x[0]));
    if (!r.on) assert.ok(Math.abs(T.reduce((x, y) => x + y[2], 0) - (r.net - 100)) < 1e-6);
  }
});
test("30-Day Race: the whole pot is traded again, one coin at a time, and nothing peeks ahead", () => {
  const n = 12, mk = (o, c) => ({ n, t: [], o, c }), one = Array(n).fill(1), M = Object.fromEntries(e.COINS.map(c => [c, mk(one, one)])), up = [1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2], dbl = [1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2];
  M.BTC = mk(up, up); M.ETH = mk(dbl, dbl); const S = { BTC: [1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0], ETH: [0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0] }, r = e.wallet(M, c => S[c] || Array(n).fill(0), 0, n, "none");
  assert.deepEqual(r.trail, [{ c: "BTC", in: 1, out: 5, from: 100, to: 200 }, { c: "ETH", in: 5, out: 9, from: 200, to: 400 }]); assert.equal(r.net, 400); assert.equal(r.open, null); assert.equal(r.curve.length, n + 1);
  assert.equal(e.wallet(M, () => Array(n).fill(0), 0, n).net, 100);
  const g = e.signals100(m, get); for (const id of ["crash", "turtle", "rsi", "dca"]) { const x = e.wallet(m, c => g(id, c), 700, 880, "fomo", id === "dca"), y = e.wallet(m, c => g(id, c), 700, 790, "fomo", id === "dca"); assert.deepEqual(x.curve.slice(0, 91), y.curve); for (let i = 1; i < x.trail.length; i++) assert.equal(x.trail[i].from, x.trail[i - 1].to); }
});
test("lab bots, mood and teams: same answer with the future removed, and the rules do what they say", () => {
  const cut = Object.fromEntries(e.COINS.map(c => [c, { ...m[c], n: 1300, ...Object.fromEntries([..."ohlcv"].map(k => [k, m[c][k].slice(0, 1300)])) }])), A = e.moods(m), B = e.moods(cut);
  assert.deepEqual([...A.wild.slice(0, 1300)], [...B.wild]);
  for (const q of e.LAB_ENTRY) assert.deepEqual([...e.labEntry(q, m.SOL).slice(0, 1300)], [...e.labEntry(q, cut.SOL)], String(q));
  for (const f of e.LAB_FILTER.slice(1)) assert.deepEqual([...e.labFilter(f, m.SOL, m.BTC, A).slice(0, 1300)], [...e.labFilter(f, cut.SOL, cut.BTC, B)], f);
  assert.deepEqual([...e.gated([0, 1, 1, 0, 1, 1], [0, 1, 0, 0, 0, 1], 0)], [0, 0, 0, 0, 1, 1]);
  assert.deepEqual([...e.voted([[1, 1, 0], [1, 1, 1], [1, 0, 1], [0, 1, 1]], 3)], [1, 1, 1]); assert.deepEqual([...e.voted([[1, 1, 0], [1, 0, 1], [0, 0, 1], [0, 0, 0]], 3)], [0, 0, 0]);
});
test("lab trades: fill at the next open, stop, time limit, fees and open trades", () => {
  const n = 400, c = Array(n).fill(1); for (let i = 340; i < 345; i++) c[i] = .7; for (let i = 345; i < n; i++) c[i] = .7; c[395] = .5; for (let i = 396; i < n; i++) c[i] = .5;
  const b = { n, t: c.map((_, i) => i), c, o: c.map((_, i) => c[Math.max(0, i - 1)]), h: c, l: c, v: Array(n).fill(1) }, s = { entry: ["drop", 6, 20], filter: "any", stop: .12, take: 0, max: 18 }, T = e.labTrades(s, b, b, null, "BTC", 331, n);
  assert.equal(T.length, 2); assert.equal(T[0].t, 341); assert.equal(T[0].at, .7); assert.equal(T[0].open, false); assert.ok(T[0].pl < -1.8 && T[0].pl > -2.2, T[0].pl); assert.equal(T[1].t, 396); assert.equal(T[1].open, true);
});
test("smaller bets leave the rest of the pot as cash, and the risk numbers add up", () => {
  const n = 6, one = Array(n).fill(1), up = [1, 1, 2, 2, 2, 2], M = Object.fromEntries(e.COINS.map(c => [c, { n, t: [], o: one, c: one }])); M.BTC = { n, t: [], o: up, c: up };
  const run = z => e.wallet(M, c => c === "BTC" ? [z, z, z, 0, 0, 0] : one.map(() => 0), 0, n, "none").net; assert.equal(run(1), 200); assert.equal(run(.5), 150);
  const k = e.risk([{ net: 90, curve: [100, 120, 60, 90], trail: [{ from: 100, to: 95 }, { from: 95, to: 90 }], open: null }, { net: 98, curve: [100, 98], trail: [{ from: 100, to: 98 }], open: null }]);
  assert.equal(k.fall, .5); assert.equal(k.streak, 3); assert.equal(k.worst, 90); assert.deepEqual(k.low, [98, 60]);
});
test("crash bots: Bitcoin filter sees only the past, and live specs use known parts", () => {
  const b = { n: 10, c: [100, 100, 100, 100, 100, 100, 92, 94, 100, 80] }; assert.deepEqual([...e.labFilter("btcfell7", b, b, null)], [0, 0, 0, 0, 0, 0, 1, 0, 0, 1]);
  for (const s of e.CRASH_LIVE) { assert.ok(["drop"].includes(s.entry[0])); assert.match(e.labText(s), /^Buys after a drop of more than/); }
});
// ---------- practice account ----------
const PM = Object.fromEntries(e.COINS.map(c => [c, { n: 10, t: Array.from({ length: 10 }, (_, i) => e.START + i * H), o: Array.from({ length: 10 }, (_, i) => 100 + i * 10), c: Array(10).fill(200) }])), at = h => e.START + h * 3600e3, buy = (id, h, usd, c = "BTC") => ({ id, t: at(h), side: "buy", c, usd });
test("practice: an order fills at the next candle's open, never at a price from before it was placed", () => {
  assert.equal(e.nextOpen(e.START), e.START + H); assert.equal(e.nextOpen(e.START + 1), e.START + H); assert.equal(e.nextOpen(e.START + H - 1), e.START + H);
  const r = e.practice([buy("a", 5, 50)], PM); assert.equal(r.log[0].p, 120); assert.equal(r.log[0].t, e.START + 2 * H); assert.equal(r.cash, 50); assert.equal(r.fees, .95); assert.ok(Math.abs(r.pos.BTC.q - 49.05 / (120 * 1.0005)) < 1e-12);
  const w = e.practice([buy("a", 38, 50)], PM); assert.equal(w.wait.length, 1); assert.equal(w.cash, 100); assert.equal(w.free, 50); assert.deepEqual(w.pos, {});
});
test("practice: buy then sell matches the bots' account to the cent, whatever order the saved orders arrive in", () => {
  const L = [buy("a", 1, 100), { id: "b", t: at(9), side: "sell", c: "BTC", part: 1 }], r = e.practice(L, PM), sig = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; sig[0] = sig[1] = 1;
  assert.ok(Math.abs(r.cash - e.account(PM.BTC, sig, "BTC", 0, 10, "fomo").net) < 1e-9); assert.deepEqual(e.practice([...L].reverse(), PM), r); assert.ok(Math.abs(r.log[0].gain - (r.cash - 100)) < 1e-9);
});
test("practice: no overspending, no selling what is not there, half sales, reset, and an old account carries on", () => {
  const r = e.practice([buy("a", 1, 80), buy("b", 2, 80, "ETH"), buy("c", 3, 5), { id: "d", t: at(4), side: "sell", c: "SOL", part: 1 }], PM); assert.equal(r.cash, 0); assert.equal(r.pos.ETH.cost, 20); assert.equal(r.log.filter(x => x.missed).length, 2);
  const h = e.practice([buy("a", 1, 80), { id: "b", t: at(5), side: "sell", c: "BTC", part: .5 }], PM), full = e.practice([buy("a", 1, 80)], PM); assert.ok(Math.abs(h.pos.BTC.q * 2 - full.pos.BTC.q) < 1e-12); assert.equal(h.pos.BTC.cost, 40);
  const z = e.practice([buy("a", 1, 80), { id: "b", t: at(2), side: "reset" }, buy("c", 3, 10)], PM); assert.equal(z.cash, 90); assert.equal(z.log.length, 1);
  const old = { start: 100, cash: 60, fees: 1, pos: { BTC: { q: .3, cost: 40, way: "rsi" } }, log: [{ t: 1, buy: 1, c: "BTC", usd: 40, p: 130, f: 1 }] }, o = e.practice([{ id: "a", t: at(1), side: "sell", c: "BTC", part: 1 }], PM, old); assert.ok(o.cash > 60); assert.equal(o.log.length, 2); assert.equal(old.pos.BTC.q, .3); assert.deepEqual(e.practice([], PM, old).pos, old.pos);
});
test("the saved sums are exactly what the page used to work out itself", () => {
  const lab = { final: [{ name: "x", entry: ["drop", 6, 15], filter: "any", stop: .12, take: 0, max: 18 }] }, big = e.align(fake(5400, e.START + 20 * H)), g = e.signals(big), R = e.races(big, g), P = JSON.parse(JSON.stringify(e.summarize(big, lab))), L = e.lazyRaces(big, e.signals100(big, g)), W = e.windows(big.BTC.t);
  for (const k of [0, 7, 23]) { assert.equal(L.past[k].known, false); assert.deepEqual(L.past[k].rows, R.past[k].rows); assert.equal(L.past[k].luck, R.past[k].luck); assert.equal(L.past[k].known, true); }
  assert.deepEqual(L.live, R.live); assert.equal(P.live, 1); const o = e.openRounds(P, id => e.HUNDRED.find(b => b.id === id) || { id }, id => ["calmbot", "wildbot", "team", "lab0"].includes(id))[0];
  assert.deepEqual(o.rows.map(q => [q.b.id, q.net, q.trail.length]), R.live[0].rows.map(q => [q.b.id, q.net, q.trail.length])); assert.deepEqual(Object.keys(o.more), ["calmbot", "wildbot", "team", "lab0"]);
  const f = e.raceForm(R.past); assert.deepEqual(P.form.bots.map(q => [q.id, q.avg]), f.bots.map(q => [q.b.id, q.avg]));
  for (const id of ["crash", "turtle", "dca"]) for (const w of ["past", "recent", "live"]) assert.equal(P.res[id][w].net, e.pool(e.COINS.map(c => e.account(big[c], g(id, c), c, ...W[w], "fomo", id === "dca"))).net);
  assert.equal(P.risk.crash.fall, e.risk(R.past.map(r => r.rows.find(q => q.b.id === "crash"))).fall);
});
// ---------- the shared simulator ----------
const costOf = (c, fee = "fomo") => e.makeCosts(e.FEES[fee], fee === "none" ? 0 : e.slip(c)), near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-7, `${m}: ${a} and ${b}`);
test("shared simulator: same money as the old account and the old race wallet, for all 100 strategies", () => {
  const g = e.signals100(m, get), Q = e.HUNDRED;
  for (const b of Q) { const week = b.id === "dca" ? 42 : 0;
    for (const c of ["BTC", "DOGE"]) for (const fee of ["fomo", "major", "none"]) { const x = e.account(m[c], g(b.id, c), c, 600, 1400, fee, !!week), y = e.simPot([m[c]], [g(b.id, c)], [costOf(c, fee)], 600, 1400, { week }); near(x.net, y.net, b.id + c + fee); near(x.fees, y.fees, b.id); if (!week) assert.equal(x.done, y.trades.length, b.id); }
    const x = e.wallet(m, c => g(b.id, c), 700, 1300, "fomo", !!week), y = e.simPot(e.COINS.map(c => m[c]), e.COINS.map(c => g(b.id, c)), e.COINS.map(c => costOf(c)), 700, 1300, { week });
    near(x.net, y.net, "race " + b.id); assert.deepEqual(x.trail.filter(t => t.from > .5).map(t => [t.c, t.in, t.out]), y.trades.map(t => [e.COINS[t.k], t.in, t.out]), b.id); }
});
test("shared simulator: same trades as the Bot Lab, and it can't see the future", () => {
  const mood = e.moods(m); let n = 0;
  for (const s of [...e.CRASH_LIVE, { entry: ["jump", 6, 8], filter: "any", stop: .05, take: .12, max: 18 }, { entry: ["volume", 3, 1], filter: "up", stop: 0, take: 0, max: 6 }]) for (const c of e.COINS) {
    const E = e.labEntry(s.entry, m[c]), f = e.labFilter(s.filter, m[c], m.BTC, mood), old = e.labTrades(s, m[c], m.BTC, mood, c, 400, 1400), T = e.simTrades(m[c], i => E[i] && (!f || f[i]), s, { a: 400, z: 1400, C: costOf(c) });
    n += T.length; assert.deepEqual(T.map(t => [m[c].t[t.i], t.buy, +t.pl.toFixed(2), t.open]), old.map(t => [t.t, t.at, t.pl, t.open]), s.name + c);
    const cut = { ...m[c], o: m[c].o.slice(0, 900), c: m[c].c.slice(0, 900) }, P = e.simTrades(cut, i => E[i] && (!f || f[i]), s, { a: 400, z: 900, C: costOf(c) }).filter(t => !t.open); assert.deepEqual(P, T.slice(0, P.length));
  }
  assert.ok(n > 100, String(n));
});
// ---------- statistics ----------
test("statistics: every number checked by hand on a tiny account", () => {
  const q = e.evaluate([100, 110, 99, 108.9], [10, -11, 9.9]); near(q.win, 2 / 3, "win"); near(q.pf, 19.9 / 11, "profit factor"); near(q.exp, 8.9 / 3, "expectancy"); near(q.dd, .1, "drawdown"); near(q.rec, 8.9 / 11, "recovery"); assert.equal(q.year, null);
  const r = [.1, -.1, .1], m = .1 / 3, s = Math.sqrt(r.reduce((a, x) => a + (x - m) ** 2, 0) / 2); near(q.sharpe, m / s * Math.sqrt(365), "sharpe");
  const y = e.evaluate(Array.from({ length: 366 }, (_, i) => 100 * 1.001 ** i), []); near(y.year, 1.001 ** 365 - 1, "year"); assert.equal(y.steady, 1); assert.equal(y.blocks, 12); assert.equal(y.win, null); assert.equal(e.evaluate([100, 100, 100], []).sharpe, null);
});
test("luck checks: the normal curve, the lucky bar and the labels", () => {
  assert.ok(Math.abs(e.phi(1.96) - .975) < 1e-4); assert.ok(Math.abs(e.unphi(.975) - 1.96) < 1e-3); assert.equal(e.luckySharpe(1, 1), 0);
  let best = 0, R = 400; for (let k = 0; k < R; k++) { let b = -9; for (let j = 0; j < 100; j++) b = Math.max(b, Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd())); best += b / R; } assert.ok(Math.abs(best - e.luckySharpe(100, 1)) < .12, best + " " + e.luckySharpe(100, 1));
  const q = { net: 5, exp: 1, n: 40, sr: .1, days: 730, skew: 0, kurt: 3 }; assert.ok(e.chanceReal(q, 0) > .99); assert.ok(e.chanceReal(q, .1) - .5 < 1e-6); assert.equal(e.verdict(q, .99, false), "Candidate"); assert.equal(e.verdict(q, .99, true), "Validated"); assert.equal(e.verdict(q, .5, true), "Could be luck"); assert.equal(e.verdict({ ...q, n: 9 }, .99, true), "Too few trades"); assert.equal(e.verdict({ ...q, net: -1 }, .99, true), "Losing");
});
test("walk-forward only ever uses the rounds before", () => {
  const w = e.walkForward([{ a: 110, b: 90 }, { a: 90, b: 120 }, { a: 100, b: 80 }], 1); assert.deepEqual(w.map(x => [x.pick, x.was, x.got, x.all]), [["a", 110, 90, 105], ["b", 120, 80, 90]]);
  assert.equal(e.walkForward([{ a: 100, b: 100, c: 90 }, { a: 120, b: 80, c: 70 }], 1)[0].got, 100); assert.equal(e.walkForward([{ b: 100, a: 100, c: 90 }, { b: 80, a: 120, c: 70 }], 1)[0].got, 100);
});
// ---------- data, costs, journal ----------
test("data checks: holes, bad candles and impossible jumps are found, and nothing trades across a big hole", async () => {
  const d = await import("./data.mjs"), row = (i, p = 10) => [i, p, p * 1.1, p * .9, p, 5];
  assert.deepEqual(d.check([row(0), row(1), row(4), [5, 10, 9, 9, 10, 5], row(6, 100)], 1), { rows: 5, holes: 1, missing: 2, bad: 1, order: 0, jumps: 1, flat: 0 });
  const b = d.timeline(d.pack([row(0), row(1), row(3), row(40), row(41)]), 50, 24); assert.equal(b.c[2], 10); assert.equal(b.born[3], 0); assert.equal(b.born[10], -1); assert.equal(b.born[41], 40); assert.equal(b.last[1], 3); assert.equal(b.last[40], 41);
  assert.equal(e.simTrade(b, { max: 30 }, 1, { last: b.last[1] }).why, "end");
});
test("order books: the price of $100 is worked out by hand", async () => {
  const { side } = await import("./costs.mjs"); near(side([[101, .5], [102, 10]], 100, 100), 100 / (.5 + 49.5 / 102) / 100 - 1, "buy"); assert.equal(side([[101, .1]], 100, 100), null);
});
test("journal: a second run becomes a new entry, and half entries are refused", async () => {
  const { record } = await import("./journal.mjs"), x = { id: "x", name: "X", question: "?", answer: "!", verdict: "no", tries: 1, data: "d", period: "p", costs: "c", run: "r" }, one = record(x, [], false), two = record(x, one, false);
  assert.equal(two.length, 2); assert.equal(two[1].again, 2); assert.equal(two[1].nr, 2); assert.deepEqual(two[0], one[0]); assert.throws(() => record({ ...x, verdict: "maybe" }, [], false)); assert.throws(() => record({ ...x, tries: undefined }, [], false));
});
// ---------- your own ideas ----------
test("ideas: a rule that sees a real pattern passes, random prices don't, and later prices change nothing", () => {
  const mood = e.moods(m), s = { entry: ["drop", 6, 10], filter: "any", stop: .12, take: .12, max: 6, fee: "none" }, r = e.testIdea(s, m, mood, 400, 1400, 1), T = e.ideaTrades(s, m, e.ideaSignals(s, m, mood), 400, 1400);
  assert.equal(r.n, T.length); near(r.avg, T.reduce((a, t) => a + t.pl, 0) / T.length, "average"); assert.equal(r.nEarly + r.nLate, r.n); for (const t of T) near(t.pl, 100 * t.sell / t.buy - 100, "no costs"); assert.notEqual(r.verdict, "Worth watching");
  const q = structuredClone(m); for (const c of e.COINS) for (const k of "ohlc") q[c][k].fill(1, 1401); assert.deepEqual(e.testIdea(s, q, mood, 400, 1400, 1), r);
  // plant a pattern: every red candle series is followed by a rise
  const p = structuredClone(m), en = { ...s, entry: ["red", 5, 0], max: 2, take: 0, stop: 0 }, E = e.ideaSignals(en, p, mood); e.COINS.forEach((c, k) => { let f = 1; for (let i = 0; i < p[c].n; i++) { for (const x of "ohlc") p[c][x][i] *= f; if (i > 1 && E[k][i - 2]) { p[c].c[i] *= 1.04; p[c].h[i] *= 1.04; f *= 1.04; } } });
  const good = e.testIdea(en, p, mood, 400, 1400, 1); assert.equal(good.verdict, "Worth watching", JSON.stringify(good));
  assert.equal(e.ideaVerdict({ n: 50, avg: 1, early: 1, late: 1, p: .01, tries: 1 }), "Worth watching"); assert.equal(e.ideaVerdict({ n: 50, avg: 1, early: 1, late: 1, p: .01, tries: 10 }), "Could be luck"); assert.equal(e.ideaVerdict({ n: 0, avg: null }), "Too few trades");
});
test("meme danger signs: the pool isn't an owner, and missing facts stay missing", () => {
  const f = e.memeSafe({ holder_count: "250", mintable: { status: "0" }, freezable: { status: "1" }, holders: [{ account: "POOL", percent: "0.6" }, { account: "a", percent: "0.12" }, { account: "b", percent: "0.05" }] }, ["POOL"], 5); assert.deepEqual(f, { at: 5, holders: 250, top: .12, top10: .17, mint: 0, freeze: 1 });
  assert.deepEqual(e.memeSafe({}, [], 5), { at: 5, holders: null, top: null, top10: null, mint: null, freeze: null });
  const c = (safe, h12) => ({ pool: 2e4, safe, res: { h12 } }), S = Object.fromEntries(e.signStats([c(f, -50), c({ ...f, top: .05 }, 10), c(undefined, 99)]).map(s => [s.id, s])); assert.equal(S.whale.yes.avg, -50); assert.equal(S.whale.no.avg, 10); assert.equal(S.few.yes.n, 0); assert.equal(S.few.no.n, 2); assert.equal(S.pool.no.n, 3); assert.equal(S.whale.enough, false);
});
test("assistant: invented numbers are caught, rounded and known ones aren't", () => {
  const f = "Crash Catcher | 99.44 | 68% | 5,964 trades | -$1.89"; assert.deepEqual(e.askUnknown("It won 68% [S], lost $1.89 (about $1.9) in 5,964 trades and 3 ways [J6].", [f]), []); assert.deepEqual(e.askUnknown("It made $42.10 and won 71% of trades.", [f]), ["42.10", "71"]); assert.deepEqual(e.askSources("a [S] b [J6] c [S]"), ["S", "J6"]);
});
test("coin map: two copies of a coin score 1, and 8 copies are worth 1 bet", () => {
  const q = structuredClone(m); for (const c of e.COINS) q[c].c = Float64Array.from(m.BTC.c); const k = e.coinMap(q, 60); near(k.avg, 1, "same"); near(k.bets, 1, "bets"); const r = e.coinMap(m, 60); for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { near(r.m[i][j], r.m[j][i], "mirror"); assert.ok(Math.abs(r.m[i][j]) <= 1 + 1e-9); } const i = e.lastFullDay(m.BTC.t); assert.equal((m.BTC.t[i] + 144e5) % 864e5, 0); assert.ok(i <= m.BTC.n - 2); near(r.change[0][1], m.BTC.c[i] / m.BTC.c[i - 42] - 1, "week");
});
test("ideas from two devices: the same idea counts once, and broken ones are dropped", () => {
  const s = { entry: ["drop", 6, 10], filter: "any", stop: .12, take: .12, max: 6, fee: "ex" }, o = { ...s, max: 18 }, l = e.ideaMerge([{ s, at: 5, r: { n: 1 } }, { s: o, at: 9, r: {} }], [{ s, at: 3 }, { s: { ...s, fee: "constructor" }, at: 1 }, { s: { ...s, entry: ["drop", 6, 11] }, at: 1 }, null, { at: 4 }]);
  assert.equal(l.length, 2); assert.deepEqual(l.map(x => x.at), [9, 3]); assert.deepEqual(l[1].r, { n: 1 });
});
test("copy test: copies the share, sells the same share, respects $10, 3x and going broke", () => {
  const { COPY, copyCost, copyNew, copyFill, copyHour, copyEq, copyNet } = e, f = copyCost("BTC"); let S = copyNew();
  copyFill(S, { t: 1, c: "BTC", px: 50, pre: 0, post: 10, av: 1000 }); near(S.pos.BTC.q, 1, "half the account = $50"); near(S.cash, 50 - 50 * f, "cash");
  copyHour(S, 2, { BTC: 60 }, { BTC: .001 }); near(copyEq(S), 110 - 50 * f - .06, "price and funding");
  copyFill(S, { t: 3, c: "BTC", px: 60, pre: 10, post: 5, av: 9999 }); near(S.pos.BTC.q, .5, "sells half"); copyFill(S, { t: 4, c: "BTC", px: 60, pre: 5, post: 4.9, av: 1000 }); near(S.pos.BTC.q, .5, "under $10 is skipped"); copyFill(S, { t: 5, c: "BTC", px: 60, pre: 4.9, post: 0, av: 1000 }); assert.deepEqual(S.pos, {}); near(S.cash, 110 - .06 - 110 * f, "all back"); near(copyNet(S), S.cash, "net");
  S = copyNew(); copyFill(S, { t: 1, c: "DOGE", px: 1, pre: 0, post: -9000, av: 1000 }); near(S.pos.DOGE.q, -100 * COPY.lev, "3 times at most, betting down"); copyHour(S, 2, { DOGE: 1.4 }, {}); assert.equal(S.bust, 2); assert.equal(copyNet(S), 0); copyFill(S, { t: 3, c: "BTC", px: 1, pre: 0, post: 9, av: 10 }); assert.equal(copyNet(S), 0);
  S = copyNew(); copyFill(S, { t: 1, c: "BTC", px: 50, pre: 10, post: 5, av: 1000 }); assert.deepEqual(S.pos, {}, "a sale of something never copied does nothing");
  copyFill(S, { t: 1, c: "BTC", px: 50, pre: 0, post: 10, av: 1000 }); copyFill(S, { t: 2, c: "BTC", px: 50, pre: 10, post: -10, av: 1000 }); assert.ok(S.pos.BTC.q < -.99 && S.pos.BTC.q > -1, "turns around");
  assert.ok(e.copyLuck([9, 9, 9, 9, 9, 9], [1, 1, 1, 1, 1, 1]) < .02); assert.ok(e.copyLuck([1, 2, 3], [1, 2, 3]) > .4);
});
test("strategy profile: matches the report card, months multiply back, and parts cover every trade", () => {
  const get = e.signals(m), sig = e.signals100(m, get), mood = e.moods(m), W = e.windows(m.BTC.t);
  for (const id of ["turtle", "hold", "crash"]) {
    const p = e.profileOf(m, sig, id, mood); near(p.curve[0], 100, "start"); near(p.months.reduce((x, q) => x * (1 + q.r), 100), p.curve.at(-1), id + " months"); assert.equal(p.trades.length, e.COINS.reduce((s, c) => s + e.account(m[c], sig(id, c), c, W.past[0], W.live[1], "fomo", false, 100).trips.length, 0)); assert.equal(e.spreadOf(p.trades).reduce((s, q) => s + q.k, 0), p.trades.length); assert.ok(p.fall.every(f => f <= 0 && f >= -1)); assert.equal(p.kind[0].k + p.kind[1].k, p.trades.length); assert.equal(p.kind[2].k + p.kind[3].k, p.trades.length); assert.ok(p.busy >= 0 && p.busy <= 1 + 1e-9);
  }
  const x = e.exposure(m, sig); assert.ok(x.invested <= x.worth + 1e-6); near(Object.values(x.coins).reduce((s, c) => s + c.usd, 0), x.invested, "coins add up");
});
test("getting worse needs a real gap, and enough trades", () => {
  const t = (n, r, part) => Array.from({ length: n }, (_, i) => ({ r: r + (i % 2 ? .01 : -.01), part })); assert.equal(e.fading([...t(20, .05, 0), ...t(20, -.05, 1)]).say, "Getting worse"); assert.equal(e.fading([...t(20, .001, 0), ...t(20, 0, 1)]).say, "No clear change"); assert.equal(e.fading([...t(20, .05, 0), ...t(5, -.05, 1)]).say, "Too few trades");
});
test("meme survival: dead rules and warnings", () => {
  assert.ok(e.lifeDead([1, -1, 0, 0]) && e.lifeDead([1, 9e4, 50, 9]) && e.lifeDead([1, 499, 50, 99]) && !e.lifeDead([1, null, 50, 10]) && !e.lifeDead([1, 500, 50, 10]));
  assert.equal(e.lifeFlags([[1, 5e4, 1e5, 500], [2, 2e4, 5e3, 50]]).length, 2); const s = e.survival([{ at: 0, coins: [{ type: "new", n: "a", life: [[864e5, -1, 0, 0]] }, { type: "new", n: "b", life: [[864e5, 5e4, 5e4, 90]] }, { type: "old", n: "c" }] }]); assert.equal(s.checked, 2); assert.equal(s.dead, 1); assert.deepEqual(s.ages.map(a => [a.name, a.n, a.dead]), [["About 1 day", 2, 1]]);
});

test("Idea Factory: no peeking, right level, and live trades start after the idea was written", async () => {
  const f = await import("./factory-core.mjs"), n = 1200, t = Array.from({ length: n }, (_, i) => Date.UTC(2025, 5, 1) + i * f.H4), wave = s => { const c = Float64Array.from(t, (_, i) => 100 + 20 * Math.sin(i / 9 + s) + 5 * Math.sin(i * 1.7 + s)); return { t, o: Float64Array.from(c, (x, i) => i ? c[i - 1] : x), h: c.map(x => x * 1.02), l: c.map(x => x * .98), c, v: c.map(() => 1e6) }; };
  const W = { BTC: wave(0), AAA: wave(2) }, M = f.marketOf(Object.values(W).map(b => [b, 0]), t), good = { id: "a", at: t[900], max: 6, enter: x => { const h = x.high(20), l = x.low(20), r = x.rsi(14), e2 = x.ema(20), s = x.sma(50); return i => x.c[i] < h[i] * .9 && x.c[i] > l[i] && r[i] < 60 && e2[i] !== s[i]; } };
  assert.equal(f.peeks(good, W.AAA, W.BTC, M), false); assert.equal(f.peeks({ enter: x => i => x.c[i + 1] > x.c[i] }, W.AAA, W.BTC, M), true); assert.equal(f.peeks({ enter: x => { const all = x.c.reduce((a, b) => a + b, 0) / x.n; return i => x.c[i] > all; } }, W.AAA, W.BTC, M), true);
  const T = f.liveTrades({ ...good, enter: good.enter.toString() }, W, M, 0); assert.ok(T.length > 3); assert.ok(T.every(q => q.t >= t[900]));
  const x = f.view(W.AAA, W.BTC, M); for (const i of [300, 777]) { assert.equal(x.high(20)[i], Math.max(...W.AAA.h.slice(i - 20, i))); assert.equal(x.low(20)[i], Math.min(...W.AAA.l.slice(i - 20, i))); assert.ok(Math.abs(x.sma(50)[i] - W.AAA.c.slice(i - 49, i + 1).reduce((a, b) => a + b, 0) / 50) < 1e-6); }
  const r = { n: 500, weeks: 80, avg: 1, ex: 3, exOld: 3, exNew: 3, rndOld: 0, rndNew: 0, old: 1, new: 1, late: 1, no3: 1, p: .001, tries: 10 };
  assert.deepEqual([r, { ...r, tries: 100 }, { ...r, avg: -1 }, { ...r, ex: -1, avg: -3 }, { ...r, rndNew: 4 }, { ...r, n: 50 }].map(f.levelOf), [3, 2, 1, 0, 0, 0]);
  const L = v => Array.from({ length: 30 }, () => ({ open: false, pl: v, ex: v })); assert.deepEqual([f.liveState(L(1)).state, f.liveState(L(-1)).state, f.liveState(L(-1).slice(1)).state], ["Still alive", "Dropped", "Testing"]);
});
