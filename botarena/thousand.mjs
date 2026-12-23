// The winner's exam: 1,000 tests (one coin, 30 days) that were NOT among the first 100, all before live practice began.
// Every strategy is scored once, so whichever one is in 1st place already has its result. Writes thousand.json.
// Usage: node thousand.mjs   (the tests are fixed, so rerun it only after adding a strategy)
import { writeFileSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";
import e from "./engine.mjs";
import { allCandles } from "./prices.mjs";
const MONTH = 180, WARM = 600, MONTHS = 24, FEE = "fomo", STAKE = 100;
const list = [...e.HUNDRED, ...e.GRAND, e.BOTS.find(b => b.id === "hold")], RANDOM = 100;
function noise(k) { let t = (k | 0) + 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }
if (isMainThread) {
  const from = e.START - 830 * 864e5, raw = {}; for (let i = 0; i < 100; i += 25) Object.assign(raw, await allCandles(e.COINS100.slice(i, i + 25), from));
  const t = raw.BTC.map(r => r[0]).filter(x => x < e.START), used = new Set(e.TESTS.map(String)), pool = [];
  for (const c of e.COINS100) { const first = t.indexOf(raw[c][0][0]), have = new Set(raw[c].map(r => r[0])); for (let k = 0; k < MONTHS; k++) { const a = WARM + k * MONTH; if (first >= 0 && a - first >= WARM && a + MONTH <= t.length && !used.has(String([c, a])) && have.has(t[a]) && have.has(t[a + MONTH - 1])) pool.push([c, a]); } }
  let s = 11; const rnd = () => (s = s * 48271 % 2147483647) / 2147483647; for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  if (pool.length < 1000) throw new Error("Only " + pool.length + " tests available");
  const tests = pool.slice(0, 1000), coins = [...new Set(tests.map(x => x[0]))], n = Math.min(4, availableParallelism()), base = Object.fromEntries(e.COINS.map(c => [c, raw[c]]));
  const parts = await Promise.all(Array.from({ length: n }, (_, w) => new Promise((ok, no) => { const mine = coins.filter((_, i) => i % n === w); new Worker(new URL(import.meta.url), { workerData: { t, base, raw: Object.fromEntries(mine.map(c => [c, raw[c]])), tests: tests.filter(x => mine.includes(x[0])) } }).on("message", ok).on("error", no); })));
  const sum = id => { const q = parts.flatMap(p => p[id]), r = q.map(x => x[0]), x = e.extremes(r, q.map(([, c, a]) => [c, t[a]])), cut = ([v, c, a]) => [+v.toFixed(2), c, a]; return { top: cut(x.top), low: cut(x.low), half: x.half, won: r.filter(x => x > 1e-9).length, sat: r.filter(x => Math.abs(x) < 1e-9).length, avg: +(r.reduce((a, b) => a + b, 0) / r.length).toFixed(3), n: r.length }; };
  const res = Object.fromEntries(list.map(b => [b.id, sum(b.id)])), rand = Array.from({ length: RANDOM }, (_, k) => sum("random" + k));
  const out = { from: t[WARM], to: t[WARM + MONTHS * MONTH - 1], available: pool.length, coins: coins.length, res, luck: Math.max(...rand.map(r => r.won)), luckAvg: Math.max(...rand.map(r => r.avg)) };
  if (Object.values(res).some(r => r.n !== 1000)) throw new Error("A strategy missed some tests");
  writeFileSync(new URL("thousand.json", import.meta.url), JSON.stringify(out));
  console.log(`${pool.length} unused tests available, ${coins.length} coins used, ${new Date(out.from).toISOString().slice(0, 10)} to ${new Date(out.to).toISOString().slice(0, 10)}. Luckiest random: ${out.luck} won, best average ${out.luckAvg}`);
  const rows = Object.entries(res), p = ([id, r]) => `${list.find(b => b.id === id).name}: ${r.won}/1000 won, ${r.sat} sat out, avg ${r.avg}`;
  for (const g of e.GRAND) console.log(p([g.id, res[g.id]])); console.log("RSI Classic ->", p(["rsi", res.rsi])); console.log("Just Hold ->", p(["hold", res.hold]));
  console.log("Most won:\n " + [...rows].sort((a, b) => b[1].won - a[1].won).slice(0, 6).map(p).join("\n ")); console.log("Best average:\n " + [...rows].sort((a, b) => b[1].avg - a[1].avg).slice(0, 8).map(p).join("\n "));
} else {
  const { t, base, raw, tests } = workerData, out = {}, add = (id, x) => (out[id] ||= []).push(x);
  const on = rows => { const m = new Map(rows.map(r => [r[0], r])), b = { n: t.length, t }; let prev = rows[0][4]; for (const k of "ohlcv") b[k] = new Float64Array(t.length); t.forEach((x, i) => { const r = m.get(x) || [x, prev, prev, prev, prev, 0]; b.o[i] = r[1]; b.h[i] = r[2]; b.l[i] = r[3]; b.c[i] = prev = r[4]; b.v[i] = r[5]; }); return b; };
  const big = Object.fromEntries(e.COINS.map(c => [c, on(base[c])]));
  for (const coin in raw) {
    const b = big[coin] || on(raw[coin]), market = { ...big, [coin]: b }, memo = {}, get = id => memo[id] ||= [...e.HUNDRED, ...e.BOTS, ...e.GRAND].find(x => x.id === id).sig(b, market, coin, get), mine = tests.filter(x => x[0] === coin), j = e.COINS100.indexOf(coin);
    for (const s of list) for (const [, a] of mine) add(s.id, [e.account(b, get(s.id), coin, a, a + MONTH, FEE, s.id === "dca", STAKE).net - STAKE, coin, a]);
    for (let k = 0; k < RANDOM; k++) { const len = 6 + Math.floor(noise(k + 9e5) * 150), sig = Float64Array.from({ length: t.length }, (_, i) => noise(Math.floor(i / len) * 977 + k * 13007 + j * 101 + 7e6) < .5 ? 0 : 1); for (const [, a] of mine) add("random" + k, [e.account(b, sig, coin, a, a + MONTH, FEE, false, STAKE).net - STAKE, coin, a]); }
  }
  parentPort.postMessage(out);
}
