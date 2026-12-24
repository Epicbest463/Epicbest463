// Does holding a trade for only hours work?   node data.mjs <folder> 1h 2022-01-01, then node hours.mjs <folder>
// 10 ways to buy x 8 holding times on 1-hour candles, on every coin that traded over $1 million in the 24 hours before, delisted
// ones included. It sells when the time is up, nothing else, so only the holding time is tested. Written before the first run:
//  - A combination passes if it makes money after exchange costs in 2022 to 2024 even with bad luck (95% range above zero),
//    and then makes money again in 2025 and 2026.
//  - Random buying goes through the same test. With 80 tries, some pass by luck, so the number of tries is always shown.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import e from "./engine.mjs";
import { sha, timeline } from "./data.mjs";
import { record } from "./journal.mjs";
const H = 36e5, HOLD = [1, 2, 4, 8, 12, 24, 72, 168], WARM = 330, MINVOL = 1e6, dir = process.argv[2] || workerData?.dir;
const WAYS = [["dip3", "5% drop in 3 hours"], ["dip12", "10% drop in 12 hours"], ["dip24", "15% drop in 24 hours"], ["jump3", "5% jump in 3 hours"], ["jump24", "15% jump in 24 hours"], ["high24", "New 24-hour high"], ["high168", "New 7-day high"], ["cross", "12-hour average crosses above the 48-hour one"], ["rsi", "RSI 14 below 25"], ["volume", "Green candle with 5x normal volume"], ["random", "Random moments"]];
function signal(id, b, salt) {
  const c = b.c, fell = (n, p) => i => c[i] < c[i - n] * (1 - p), rose = (n, p) => i => c[i] > c[i - n] * (1 + p);
  if (id === "dip3") return fell(3, .05); if (id === "dip12") return fell(12, .1); if (id === "dip24") return fell(24, .15); if (id === "jump3") return rose(3, .05); if (id === "jump24") return rose(24, .15);
  if (id === "high24" || id === "high168") { const h = e.hi(b.h, +id.slice(4)); return i => c[i] > h[i - 1]; }
  if (id === "cross") { const x = e.sma(c, 12), y = e.sma(c, 48); return i => e.up(x, y, i); }
  if (id === "rsi") { const r = e.rsi(c, 14); return i => r[i] < 25; }
  if (id === "volume") { const v = e.sma(b.v, 168); return i => b.v[i] > 5 * v[i - 1] && c[i] > b.o[i]; }
  return i => e.noise(i * 31 + salt) < 1 / 48;
}
if (!isMainThread) {
  const { coins, from, N, bands } = workerData, D = Math.ceil(N / 24), box = () => ({ n: new Float64Array(D), won: new Float64Array(D), raw: new Float64Array(D), ex: new Float64Array(D), fomo: new Float64Array(D) }), S = WAYS.map(() => HOLD.map(box)); let used = 0, dead = 0, worst = null;
  const slipOf = v => bands.findLast(q => v >= q.from).bad, model = Object.fromEntries(["ex", "fomo"].map(k => [k, new Map(bands.map(q => [q.bad, e.makeCosts(k === "ex" ? n => n * .001 : e.FEES.fomo, q.bad)]))]));
  for (const { c, gone } of coins) {
    const b = timeline(readFileSync(`${dir}/${c}.bin`), N, 24), day = new Float64Array(N); let s = 0; for (let i = 0; i < N; i++) { s += b.v[i]; if (i >= 24) s -= b.v[i - 24]; day[i] = s; }
    const ok = new Uint8Array(N); let any = 0; for (let i = WARM; i < N - 1; i++) if (b.born[i] >= 0 && i - b.born[i] >= WARM && day[i] >= MINVOL && b.last[i] > i) { ok[i] = 1; any = 1; } if (!any) continue; used++; dead += gone;
    WAYS.forEach(([id], w) => { const f = signal(id, b, [...c].reduce((a, x) => a * 31 + x.charCodeAt(0) | 0, 7)), on = new Uint8Array(N); for (let i = WARM; i < N - 1; i++) if (ok[i] && f(i)) on[i] = 1;
      HOLD.forEach((max, h) => { const q = S[w][h]; for (const t of e.simTrades(b, i => on[i], { max }, { a: WARM, C: e.makeCosts(() => 0, 0), end: i => b.last[i], keep: "sell" })) {
        const d = Math.floor(t.i / 24), sl = slipOf(day[t.i - 1]), ex = e.roundTrip(model.ex.get(sl), t.buy, t.sell); q.n[d]++; q.raw[d] += t.pl; q.ex[d] += ex; q.fomo[d] += e.roundTrip(model.fomo.get(sl), t.buy, t.sell); if (ex > 0) q.won[d]++;
        if (!worst || t.pl > worst.pl) worst = { c, t: from + t.i * H, pl: t.pl, id, max };
      } }); });
  }
  parentPort.postMessage({ S, used, dead, worst });
} else {
  const M = JSON.parse(readFileSync(dir + "/_manifest.json", "utf8")), COST = JSON.parse(readFileSync(new URL("costs.json", import.meta.url), "utf8")), N = Math.round((M.to - M.from) / H), list = Object.entries(M.coins).filter(([c, q]) => q.rows > WARM && !q.skip && existsSync(`${dir}/${c}.bin`)).map(([c, q]) => ({ c, gone: q.status === "TRADING" ? 0 : 1 }));
  const parts = await Promise.all([0, 1, 2, 3].map(w => new Promise((ok, no) => new Worker(new URL(import.meta.url), { workerData: { dir, from: M.from, N, bands: COST.bands, coins: list.filter((_, i) => i % 4 === w) } }).on("message", ok).on("error", no))));
  const cut = Math.round((Date.UTC(2025, 0, 1) - M.from) / 864e5), D = Math.ceil(N / 24), r2 = x => +x.toFixed(2), sum = (a, x, y) => { let s = 0; for (let i = x; i < y; i++) s += a[i]; return s; };
  // Trades on one day move together, so whole days are shuffled, not single trades.
  const range = (q, k, x, y, seed) => { const d = []; for (let i = x; i < y; i++) if (q.n[i]) d.push(i); if (d.length < 20) return [-99, 99]; const o = []; let s = seed | 1; for (let r = 0; r < 800; r++) { let a = 0, n = 0; for (let j = 0; j < d.length; j++) { s = Math.imul(s, 1664525) + 1013904223 | 0; const i = d[(s >>> 0) % d.length]; a += q[k][i]; n += q.n[i]; } o.push(a / n); } o.sort((a, b) => a - b); return [r2(o[20]), r2(o[779])]; };
  const res = WAYS.map(([id, name], w) => ({ id, name, holds: HOLD.map((h, k) => {
    const q = Object.fromEntries(["n", "won", "raw", "ex", "fomo"].map(z => [z, parts.reduce((a, p) => a.map((x, i) => x + p.S[w][k][z][i]), new Float64Array(D))])), avg = (z, x = 0, y = D) => { const n = sum(q.n, x, y); return n ? r2(sum(q[z], x, y) / n) : 0; }, old = range(q, "ex", 0, cut, w * 100 + k + 1);
    const days = Array.from(q.ex).sort((a, b) => b - a), n = sum(q.n, 0, D); return { h, n, days: q.n.filter(x => x).length, won: r2(sum(q.won, 0, D) / n), raw: avg("raw"), ex: avg("ex"), fomo: avg("fomo"), old: avg("ex", 0, cut), oldLo: old[0], fresh: avg("ex", cut), no5: r2((sum(q.ex, 0, D) - days.slice(0, 5).reduce((a, b) => a + b, 0)) / n), range: range(q, "ex", 0, D, w * 77 + k + 5), pass: old[0] > 0 && avg("ex", cut) > 0, passFomo: range(q, "fomo", 0, cut, w * 9 + k)[0] > 0 && avg("fomo", cut) > 0 };
  }) }));
  const out = { from: M.from, to: M.to, cut: Date.UTC(2025, 0, 1), coins: parts.reduce((a, p) => a + p.used, 0), dead: parts.reduce((a, p) => a + p.dead, 0), tries: (WAYS.length - 1) * HOLD.length, fees: { exchange: "0.1% a side", slip: COST.bands.map(q => [q.name, q.bad]) }, data: sha(Buffer.from(Object.entries(M.coins).sort().map(([c, q]) => c + q.sha).join())), res };
  writeFileSync(new URL("hours.json", import.meta.url), JSON.stringify(out));
  const quick = res.filter(r => r.id !== "random").flatMap(r => r.holds.filter(q => q.h <= 12)), ok = quick.filter(q => q.pass).length, okF = quick.filter(q => q.passFomo).length, all = res.filter(r => r.id !== "random").flatMap(r => r.holds).filter(q => q.pass).length;
  if (process.argv[3] === "save") record({ id: "hours", name: "Holding for hours", question: "Can trades of 12 hours or less make money?", answer: ok ? `${ok} of ${quick.length} quick combinations passed with cheap exchange fees, and ${okF} with FOMO's fees. Of all ${out.tries}, ${all} passed.` : `Not in this test. None of the ${quick.length} quick combinations passed, even with cheap exchange fees. Of all ${out.tries}, ${all} passed.`, verdict: okF ? "unclear" : ok ? "unclear" : "no", tries: out.tries, data: `Binance 1-hour candles, ${out.coins} coins, ${out.dead} of them delisted`, period: "2022 to December 2026", costs: "0.1% a side plus measured slip (the bad-coin number), and FOMO small-trade fees", run: "node data.mjs <folder> 1h 2022-01-01, then node hours.mjs <folder> save", weak: "Only simple buy rules, and slip was measured on one normal day.", hash: out.data }); console.log(out.coins, "coins,", out.dead, "delisted, best trade", JSON.stringify(parts.map(p => p.worst).sort((a, b) => b.pl - a.pl)[0]));
  for (const k of ["raw", "ex", "fomo", "old", "oldLo", "fresh", "no5"]) { console.log("\n" + k.padEnd(9) + HOLD.map(h => (h + "h").padStart(8)).join("")); for (const r of res) console.log(r.id.padEnd(9) + r.holds.map(q => String(q[k]).padStart(8)).join("")); }
  console.log("\ntrades", res.map(r => r.id + " " + r.holds[0].n + "/" + r.holds[7].n).join(", ")); for (const k of ["pass", "passFomo"]) console.log(k, res.flatMap(r => r.holds.filter(q => q[k]).map(q => r.id + " " + q.h + "h")).join(", ") || "none");
}
