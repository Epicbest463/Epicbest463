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
  const q = (50 - .95) / 1.003, g = q * .997; assert.ok(Math.abs(r.net - (g - .95)) < 1e-9 || Math.abs(r.net - (g * .98)) < 1e-9, r.net); assert.equal(r.done, 1); assert.equal(r.wins, 0);
  assert.equal(e.account(flat, Array(20).fill(0), "DOGE", 0, 20, "fomo").net, 50);
});
test("trades fill at the next candle's open, never the signal candle", () => { const b = { n: 5, t: [], o: [1, 1, 1, 2, 2], c: [1, 1, 2, 2, 2] }, r = e.account(b, [0, 0, 1, 1, 1], "BTC", 0, 5, "none"); assert.deepEqual(r.marks, [[3, 1, 2]]); assert.equal(r.net, 50); });
test("new candles extend the data to the same result as loading it all", () => {
  const x = e.extend(e.align(Object.fromEntries(e.COINS.map(c => [c, raw[c].slice(0, 1400)]))), Object.fromEntries(e.COINS.map(c => [c, raw[c].slice(1399)])));
  for (const c of e.COINS) assert.deepEqual(x[c], m[c]);
});
test("passing needs all four past checks plus 8 weeks of live practice", () => {
  const r = (p, q, l, d = 20) => ({ past: { net: p }, recent: { net: q }, live: { net: l, done: d } }), h = r(20, 40, 45), bar = { past: 36, recent: 49 };
  assert.equal(e.judge(r(60, 55, 60), h, bar, 3).status, "trial"); assert.equal(e.judge(r(60, 55, 60), h, bar, 60).status, "passed"); assert.equal(e.judge(r(60, 55, 60, 2), h, bar, 60).status, "trial");
  assert.equal(e.judge(r(60, 55, 48), h, bar, 60).status, "failed"); assert.equal(e.judge(r(60, 48, 60), h, bar, 60).status, "failed");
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
test("the daily 100: 100 fixed coins, full days only, earlier days never change", async () => {
  assert.equal(new Set(e.COINS100).size, 100); for (const c of e.COINS) assert.ok(e.COINS100.includes(c));
  const n = 650 + 20, mk = () => { let p = 100; return Array.from({ length: n }, (_, i) => { const o = p; p *= Math.exp((rnd() - .5) * (rnd() < .04 ? .4 : .06)); return [e.DAILY_FROM + i * H, o, Math.max(o, p) * 1.01, Math.min(o, p) * .99, p, 1e6 * rnd()]; }); }, raw = Object.fromEntries(e.COINS100.map(c => [c, mk()]));
  const part = k => Object.fromEntries(e.COINS100.map(c => [c, raw[c].slice(0, 650 + k)]));
  assert.equal((await e.daily100(part(0), e.START - 1)).days, 0);
  const [one, three] = [await e.daily100(part(8), e.START + 7.5 * H), await e.daily100(raw, e.START + 19.5 * H)]; assert.equal(one.days, 1); assert.equal(three.days, 3); assert.equal(Object.keys(three.res).length, 101 + e.GRAND.length);
  for (const id in one.res) { const a = one.res[id], b = three.res[id]; assert.equal(a.won[0], b.won[0], id); assert.ok(Math.abs(a.gain[0] - b.gain[0]) < 1e-9, id); assert.ok(b.won.every((w, i) => w + b.sat[i] <= 100 && Number.isFinite(b.gain[i])), id); }
});
test("The 1,000 Test: weekly five come from full weeks, Grand Strategy never peeks ahead", async () => {
  const { readFileSync } = await import("node:fs"), T = JSON.parse(readFileSync(new URL("./thousand.json", import.meta.url))); for (const b of [...e.HUNDRED, ...e.GRAND]) assert.equal(T.res[b.id].n, 1000, b.id);
  const rows = e.HUNDRED.map((b, i) => ({ b, avg: -i })), res = Object.fromEntries(e.HUNDRED.map((b, i) => [b.id, { gain: Array(15).fill(i) }]));
  assert.equal(e.weekly({ days: 6, res }, rows).length, 1); const w = e.weekly({ days: 15, res }, rows); assert.deepEqual(w.map(x => x.week), [2, 1, 0]); assert.equal(w[0].picks[0].id, e.HUNDRED[99].id); assert.equal(w[2].picks[0].id, e.HUNDRED[0].id);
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
    if (!r.on) assert.ok(Math.abs(T.reduce((x, y) => x + y[2], 0) - (r.net - 50)) < 1e-6);
  }
});
test("30-Day Race: the whole pot is traded again, one coin at a time, and nothing peeks ahead", () => {
  const n = 12, mk = (o, c) => ({ n, t: [], o, c }), one = Array(n).fill(1), M = Object.fromEntries(e.COINS.map(c => [c, mk(one, one)])), up = [1, 1, 1, 2, 2, 2, 2, 2, 2, 2, 2, 2], dbl = [1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2];
  M.BTC = mk(up, up); M.ETH = mk(dbl, dbl); const S = { BTC: [1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0], ETH: [0, 0, 0, 1, 1, 1, 1, 1, 0, 0, 0, 0] }, r = e.wallet(M, c => S[c] || Array(n).fill(0), 0, n, "none");
  assert.deepEqual(r.trail, [{ c: "BTC", in: 1, out: 5, from: 100, to: 200 }, { c: "ETH", in: 5, out: 9, from: 200, to: 400 }]); assert.equal(r.net, 400); assert.equal(r.open, null); assert.equal(r.curve.length, n + 1);
  assert.equal(e.wallet(M, () => Array(n).fill(0), 0, n).net, 100);
  const g = e.signals100(m, get); for (const id of ["crash", "turtle", "rsi", "dca"]) { const x = e.wallet(m, c => g(id, c), 700, 880, "fomo", id === "dca"), y = e.wallet(m, c => g(id, c), 700, 790, "fomo", id === "dca"); assert.deepEqual(x.curve.slice(0, 91), y.curve); for (let i = 1; i < x.trail.length; i++) assert.equal(x.trail[i].from, x.trail[i - 1].to); }
});
