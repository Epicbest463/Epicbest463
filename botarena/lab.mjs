// The Bot Lab knockout: node lab.mjs   Builds 10,000 bots, tests them on 98 coins, and writes lab.json.
// Round 1 = 16 months, round 2 = the next 4, round 3 = the last 4 before live practice. A bot must make money in each.
// 10,000 random twins (same filter, same selling rules, same number of chances, random buys) go through the same rounds.
import { writeFileSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { availableParallelism } from "node:os";
import e from "./engine.mjs";
import { allCandles } from "./prices.mjs";
const BOTS = 10000, MIN = [100, 25, 25], WARM = 600;
let s = 7; const rnd = () => (s = s * 48271 % 2147483647) / 2147483647, pick = a => a[Math.floor(rnd() * a.length)], specs = [], seen = new Set();
while (specs.length < BOTS) { const x = { entry: pick(e.LAB_ENTRY), filter: pick(e.LAB_FILTER), stop: pick(e.LAB_STOP), take: pick(e.LAB_TAKE), max: pick(e.LAB_MAX) }, k = JSON.stringify(x); if (!seen.has(k)) { seen.add(k); specs.push(x); } }
if (isMainThread) {
  const from = e.START - 830 * 864e5, raw = {}; for (let i = 0; i < 100; i += 25) Object.assign(raw, await allCandles(e.COINS100.slice(i, i + 25), from));
  const t = raw.BTC.map(r => r[0]).filter(x => x < e.START), z = t.length, cuts = [WARM, z - 1440, z - 720, z], n = Math.min(4, availableParallelism()), base = Object.fromEntries(e.COINS.map(c => [c, raw[c]]));
  const parts = await Promise.all(Array.from({ length: n }, (_, w) => new Promise((ok, no) => { const mine = e.COINS100.filter((_, i) => i % n === w); new Worker(new URL(import.meta.url), { workerData: { t, base, cuts, raw: Object.fromEntries(mine.map(c => [c, raw[c]])) } }).on("message", ok).on("error", no); })));
  const W = 9, sum = parts[0].map((_, i) => parts.reduce((a, p) => a + p[i], 0)), get = (k, r, who) => { const o = (k * 2 + who) * W + r * 3; return { n: sum[o], pl: sum[o + 1], won: sum[o + 2] }; };
  const out = { made: BOTS, from: t[cuts[0]], cuts: cuts.slice(1, 3).map(i => t[i]), to: e.START, coins: e.COINS100.length, left: [[], []] }, alive = [0, 1].map(() => specs.map((_, k) => k));
  for (let r = 0; r < 3; r++) for (const who of [0, 1]) { alive[who] = alive[who].filter(k => { const g = get(k, r, who); return g.n >= MIN[r] && g.pl > 0; }); out.left[who].push(alive[who].length); }
  const per = g => g.n ? g.pl / g.n : 0, top = alive[0].map(k => ({ k, r: [0, 1, 2].map(r => get(k, r, 0)) })).map(x => ({ ...x, low: Math.min(...x.r.map(per)) })).sort((a, b) => b.low - a.low);
  // one finalist per way of buying, so the final isn't three copies of the same bot
  const final = [], used = new Set(); for (const x of top) { const q = String(specs[x.k].entry); if (used.has(q)) continue; used.add(q); final.push({ name: ["Deep Dive", "Storm Diver", "Flash Diver"][final.length], ...specs[x.k], r: x.r.map(g => ({ n: g.n, avg: +per(g).toFixed(2), won: g.won })) }); if (final.length === 3) break; }
  // Try to break each finalist: how many different days its trades came from, without its 3 best days, and buying 4 hours late.
  const on = rows => { const m = new Map(rows.map(r => [r[0], r])), b = { n: t.length, t }; let prev = rows[0][4]; for (const k of "ohlcv") b[k] = new Float64Array(t.length); t.forEach((x, i) => { const r = m.get(x) || [x, prev, prev, prev, prev, 0]; b.o[i] = r[1]; b.h[i] = r[2]; b.l[i] = r[3]; b.c[i] = r[4]; b.v[i] = r[5]; prev = r[4]; }); return b; };
  const all = Object.fromEntries(e.COINS100.map(c => [c, on(raw[c])])), mood = e.moods(all), P = e.FEES.fomo;
  for (const s of final) for (const late of [0, 1]) {
    const T = []; for (const c of e.COINS100) { const b = all[c], ent = e.labEntry(s.entry, b), f = e.labFilter(s.filter, b, all.BTC, mood), sl = e.slip(c), a = Math.max(WARM, t.indexOf(raw[c][0][0]) + 330);
      for (let i = a; i < z - 2 - late; i++) { if (!ent[i] || (f && !f[i])) continue; const px = b.c[i]; let x = i + 1; for (; x < z - 1; x++) { const q = b.c[x]; if ((s.stop && q < px * (1 - s.stop)) || (s.take && q > px * (1 + s.take)) || x - i >= s.max) break; } const g = (100 - P(100)) / (b.o[Math.min(i + 1 + late, x)] * (1 + sl)) * b.o[Math.min(x + 1, z - 1)] * (1 - sl); T.push([Math.floor(t[i + 1] / 864e5), g - P(g) - 100]); i = x; } }
    const day = {}; for (const [d, p] of T) day[d] = (day[d] || 0) + p; const v = Object.values(day).sort((a, b) => b - a), tot = v.reduce((a, b) => a + b, 0);
    if (late) s.late = +(tot / T.length).toFixed(2); else Object.assign(s, { trades: T.length, avg: +(tot / T.length).toFixed(2), days: v.length, no3: +((tot - v[0] - v[1] - v[2]) / T.length).toFixed(2), won: T.filter(x => x[1] > 0).length, worst: +Math.min(...T.map(x => x[1])).toFixed(2) });
  }
  out.final = final; for (const f of final) console.log("FINALIST", e.labText(f), JSON.stringify(f)); const best = specs.map((_, k) => k).filter(k => get(k, 0, 0).n >= 100).sort((a, b) => per(get(b, 0, 0)) - per(get(a, 0, 0))).slice(0, 100), m = l => l.reduce((a, b) => a + b, 0) / l.length;
  out.best100 = [0, 1, 2].map(r => +m(best.map(k => per(get(k, r, 0)))).toFixed(2)); out.randomAvg = [0, 1, 2].map(r => { let a = 0, q = 0; specs.forEach((_, k) => { const g = get(k, r, 1); a += g.pl; q += g.n; }); return +(a / q).toFixed(2); });
  writeFileSync(new URL("lab.json", import.meta.url), JSON.stringify(out));
  console.log("Still in after each round:", out.left[0].join(" > "), "| random twins:", out.left[1].join(" > ")); console.log("Best 100 of round 1, profit per $100 trade by round:", out.best100.join(", "), "| all random:", out.randomAvg.join(", "));
  for (const f of top.slice(0, 12)) console.log(e.labText(specs[f.k]), f.r.map(g => `${g.n} trades ${per(g).toFixed(2)}`).join(" | "));
} else {
  const { t, base, raw, cuts } = workerData, W = 9, res = new Float64Array(BOTS * 2 * W);
  const on = rows => { const m = new Map(rows.map(r => [r[0], r])), b = { n: t.length, t }; let prev = rows[0][4]; for (const k of "ohlcv") b[k] = new Float64Array(t.length); t.forEach((x, i) => { const r = m.get(x) || [x, prev, prev, prev, prev, 0]; b.o[i] = r[1]; b.h[i] = r[2]; b.l[i] = r[3]; b.c[i] = r[4]; b.v[i] = r[5]; prev = r[4]; }); return b; };
  const big = Object.fromEntries(e.COINS.map(c => [c, on(base[c])])), mood = e.moods(big), F = e.FEES.fomo;
  for (const coin in raw) {
    const b = big[coin] || on(raw[coin]), j = e.COINS100.indexOf(coin), sl = e.slip(coin), first = Math.max(WARM, t.indexOf(raw[coin][0][0]) + 330), E = new Map(e.LAB_ENTRY.map(q => [q, e.labEntry(q, b)])), Fl = Object.fromEntries(e.LAB_FILTER.map(f => [f, e.labFilter(f, b, big.BTC, mood)])), rate = new Map([...E].map(([q, v]) => [q, v.reduce((a, x) => a + x, 0) / b.n])), U = Float64Array.from({ length: b.n + 7919 }, (_, i) => e.noise(i * 31 + j * 1000003));
    specs.forEach((s, k) => { const ent = E.get(s.entry), f = Fl[s.filter], p = rate.get(s.entry), shift = k * 37 % 7919;
      for (const who of [0, 1]) for (let r = 0; r < 3; r++) { const z = cuts[r + 1]; let n = 0, pl = 0, won = 0;
        for (let i = Math.max(first, cuts[r]); i < z - 2; i++) { if (!(who ? U[i + shift] < p : ent[i]) || (f && !f[i])) continue; const px = b.c[i]; let x = i + 1; for (; x < z - 1; x++) { const c = b.c[x]; if ((s.stop && c < px * (1 - s.stop)) || (s.take && c > px * (1 + s.take)) || x - i >= s.max) break; }
          const g = (100 - F(100)) / (b.o[i + 1] * (1 + sl)) * b.o[x + 1 < b.n ? x + 1 : x] * (1 - sl), y = g - F(g) - 100; n++; pl += y; if (y > 0) won++; i = x; }
        const o = (k * 2 + who) * W + r * 3; res[o] += n; res[o + 1] += pl; res[o + 2] += won; } });
  }
  parentPort.postMessage(res);
}
