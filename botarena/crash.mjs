// The Crash Test: is "buy after a crash" really the method?   node history.mjs <folder>, then node crash.mjs <folder>
// 15 new crash bots plus the 4 we had, on every USDT coin Binance listed since 2019, delisted ones included. Rules were
// written before the first run. Each trade is a fake $100 with FOMO fees. Writes crash.json.
// Every bot gets a random twin: the same coin, the same selling rules, but bought at a random time within 60 days of the crash.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import e from "./engine.mjs";
const H4 = 144e5, dir = process.argv[2] || workerData?.dir, T0 = Date.UTC(2019, 0, 1), END = e.START, N = Math.round((END - T0) / H4), SEEN = Date.UTC(2025, 0, 1);
const STOCKS = Math.round((Date.UTC(2026, 5, 1) - T0) / H4);   // from June 2026, names ending in B are company stocks, not coins
const MINVOL = 1e6, WARM = 200;   // at least $1 million traded in the last 24 hours, so a real person could buy and sell
// d = how much it fell (percent), n = over how many candles. Then what must also be true (if), and when it sells.
export const BOTS = [
  { id: "catcher", name: "Crash Catcher", old: 1, text: "Buys after a 15% drop in 24 hours. Sells at +12%, at −12% or after 7 days.", d: 15, n: 6, take: .12, stop: .12, max: 42 },
  { id: "deep", name: "Deep Dive", old: 1, text: "Buys after a 20% drop in 24 hours in a downtrend. Sells at −12% or after 3 days.", d: 20, n: 6, down: 1, stop: .12, max: 18 },
  { id: "storm", name: "Storm Diver", old: 1, text: "Buys after a 20% drop in 2 days in a wild market. Sells at −12% or after 3 days.", d: 20, n: 12, wild: 1, stop: .12, max: 18 },
  { id: "flash", name: "Flash Diver", old: 1, text: "Buys after a 10% drop in 4 hours while Bitcoin is in a downtrend. Sells after 20 days.", d: 10, n: 1, btcdown: 1, max: 120 },
  { id: "patient", name: "Patient Diver", text: "After a 20% drop in 24 hours, waits for the first green candle. Sells at −12% or after 3 days.", d: 20, n: 6, green: 1, stop: .12, max: 18 },
  { id: "knife", name: "Knife Catcher", text: "Buys only after a 30% drop in 24 hours. Sells at −15% or after 3 days.", d: 30, n: 6, stop: .15, max: 18 },
  { id: "bleed", name: "Slow Bleed", text: "Buys after a 35% drop in 7 days. Sells at +20%, at −15% or after 7 days.", d: 35, n: 42, take: .2, stop: .15, max: 42 },
  { id: "panic", name: "Panic Seller", text: "Buys after a 15% drop in 24 hours with 3 times the normal trading. Sells at +12%, at −12% or after 3 days.", d: 15, n: 6, vol: 3, take: .12, stop: .12, max: 18 },
  { id: "market", name: "Market Crash", text: "Buys a coin that fell 15% in 24 hours, only if Bitcoin fell 7% too. Sells at −12% or after 3 days.", d: 15, n: 6, btcfell: 7, stop: .12, max: 18 },
  { id: "alone", name: "Lonely Crash", text: "Buys a coin that fell 20% in 24 hours while Bitcoin barely moved. Sells at −12% or after 3 days.", d: 20, n: 6, btccalm: 2, stop: .12, max: 18 },
  { id: "quick", name: "Quick Bounce", text: "Buys after a 20% drop in 24 hours. Sells after 8 hours, whatever happens.", d: 20, n: 6, max: 2 },
  { id: "day", name: "One-Day Bounce", text: "Buys after a 20% drop in 24 hours. Sells after 24 hours, or at −12%.", d: 20, n: 6, stop: .12, max: 6 },
  { id: "half", name: "Halfway Back", text: "Buys after a 20% drop in 24 hours. Sells once half the drop is won back, at −12% or after 7 days.", d: 20, n: 6, half: 1, stop: .12, max: 42 },
  { id: "nostop", name: "No Safety Net", text: "Buys after a 20% drop in 24 hours. Has no stop, and sells after 3 days.", d: 20, n: 6, max: 18 },
  { id: "tight", name: "Tight Leash", text: "Buys after a 20% drop in 24 hours. Sells at −5% or after 3 days.", d: 20, n: 6, stop: .05, max: 18 },
  { id: "trail", name: "Bounce Rider", text: "Buys after a 20% drop in 24 hours. Then sells 10% below its highest close, or after 14 days.", d: 20, n: 6, trail: .1, max: 84 },
  { id: "big", name: "Big Coins Only", text: "Buys after a 15% drop in 24 hours, only coins with $50 million traded that day. Sells at −12% or after 3 days.", d: 15, n: 6, minvol: 5e7, stop: .12, max: 18 },
  { id: "bull", name: "Dip in a Bull Market", text: "Buys after a 15% drop in 24 hours while Bitcoin is in an uptrend. Sells at −12% or after 3 days.", d: 15, n: 6, btcup: 1, stop: .12, max: 18 },
  { id: "second", name: "Second Crash", text: "Buys a second 15% drop in 24 hours, 1 to 7 days after the first. Sells at −12% or after 3 days.", d: 15, n: 6, second: 1, stop: .12, max: 18 },
];
const noise = e.noise;
// one coin on the full clock; candles that don't exist have price 0. A hole of a day or more starts a new life (coin swaps, relisting).
function load(c) {
  const b = { o: new Float64Array(N), h: new Float64Array(N), l: new Float64Array(N), c: new Float64Array(N), v: new Float64Array(N), born: new Int32Array(N).fill(-1), last: new Int32Array(N) };
  let prev = -99, born = 0; for (const r of JSON.parse(readFileSync(`${dir}/${c}.json`, "utf8"))) { const i = Math.round((r[0] - T0) / H4); if (i < 0 || i >= N) continue; if (i - prev >= 6) born = i; else for (let k = prev + 1; k < i; k++) { b.o[k] = b.h[k] = b.l[k] = b.c[k] = b.c[prev]; b.born[k] = born; } b.o[i] = r[1]; b.h[i] = r[2]; b.l[i] = r[3]; b.c[i] = r[4]; b.v[i] = r[5]; b.born[i] = born; prev = i; }
  let end = -1; for (let i = N - 1; i >= 0; i--) { if (b.born[i] < 0) { end = -1; continue; } if (end < 0 || b.born[i] !== b.born[end]) end = i; b.last[i] = end; } return b;
}
const mean = (x, n) => { const o = new Float64Array(N); let s = 0; for (let i = 0; i < N; i++) { s += x[i]; if (i >= n) s -= x[i - n]; o[i] = s / n; } return o; };
const F = e.FEES.fomo, after = (g, slip) => { const got = (100 - F(100)) / (1 + slip) * g * (1 - slip); return got - Math.min(got, F(got)) - 100; };
// buy at the open after candle i, follow the selling rules, sell at the next open. A coin that is delisted is sold at its last price.
function trade(b, s, i, late = 0) {
  const p = b.c[i], z = b.last[i], goal = s.half ? p + (b.c[i - s.n] - p) / 2 : Infinity; let x = i + 1, top = p;
  for (; x <= z; x++) { const c = b.c[x]; top = Math.max(top, c); if ((s.stop && c < p * (1 - s.stop)) || (s.take && c > p * (1 + s.take)) || c >= goal || (s.trail && c < top * (1 - s.trail)) || x - i >= s.max) break; }
  const buy = b.o[i + 1 + late], dead = x + 1 > z, sell = dead ? b.c[z] : b.o[x + 1]; if (i + 1 + late > z || !(buy > 0)) return null; return { i: i + 1 + late, x: Math.min(x + 1, z), g: Math.max(sell / buy, 0), dead: dead && z < N - 1 };
}
if (!isMainThread) {
  const { coins } = workerData, B = load("BTC"), bm = mean(B.c, 200), wild = workerData.wild, out = BOTS.map(() => []), rnd = BOTS.map(() => []), late = BOTS.map(() => []); let used = 0, gone = 0;
  for (const [c, status] of coins) {
    if (!existsSync(`${dir}/${c}.json`)) continue; const b = load(c); if (/B$/.test(c) && b.born.findIndex(x => x >= 0) >= STOCKS) continue; const m = mean(b.c, 200), q = mean(b.v, 6), w = mean(b.v, 180); used++; if (status !== "TRADING") gone++;
    const ok = i => b.born[i] >= 0 && i - b.born[i] >= WARM && q[i] * 6 >= MINVOL && b.last[i] > i;
    BOTS.forEach((s, k) => {
      let first = -99;
      const fell = i => b.c[i] < b.c[i - s.n] * (1 - s.d / 100);
      const hit = i => {
        if (!ok(i)) return false;
        if (s.green) { if (!(b.c[i] > b.o[i])) return false; let f = 0; for (let j = 1; j <= 6; j++) if (fell(i - j)) { f = j; break; } if (!f) return false; for (let j = 1; j < f; j++) if (b.c[i - j] > b.o[i - j]) return false; }
        else if (!fell(i)) return false;
        if (s.second) { const f = first; if (i - f > 42) first = i; if (i - f < 6 || i - f > 42) return false; }
        if (s.down && b.c[i] > m[i]) return false; if (s.wild && !wild[i]) return false; if (s.vol && !(q[i] > s.vol * w[i])) return false; if (s.minvol && q[i] * 6 < s.minvol) return false;
        const bt = B.c[i] / B.c[i - 6] - 1; if (s.btcfell && bt > -s.btcfell / 100) return false; if (s.btccalm && Math.abs(bt) > s.btccalm / 100) return false;
        if (s.btcup && B.c[i] <= bm[i]) return false; if (s.btcdown && B.c[i] >= bm[i]) return false; return true;
      };
      for (let i = WARM; i < N - 1; i++) {
        if (!hit(i)) continue; const t = trade(b, s, i); if (!t) continue; const L = trade(b, s, i, 1);
        out[k].push([t.i, t.x, t.g, c, b.c[i] / b.c[i - s.n] - 1, status !== "TRADING" ? 1 : 0]); if (L) late[k].push([t.i, L.g]);
        for (let a = 0; a < 40; a++) { const j = i + Math.round((noise(i * 97 + k * 7919 + a * 104729 + c.length * 31 + c.charCodeAt(0)) - .5) * 720); if (j < WARM || j >= N - 1 || !ok(j) || Math.abs(j - i) < 6) continue; const r = trade(b, s, j); if (r) { rnd[k].push([r.i, r.g]); break; } }
        i = t.x - 1;
      }
    });
  }
  parentPort.postMessage({ out, rnd, late, used, gone });
} else {
  const list = JSON.parse(readFileSync(dir + "/_coins.json", "utf8")), base = Object.fromEntries(e.COINS.map(c => [c, load(c)]));
  // market mood from Bitcoin and Ethereum, the only two of the 8 that existed all along
  const sw = Array.from({ length: N }, (_, i) => i < 6 ? 0 : ["BTC", "ETH"].reduce((s, c) => { let h = 0, l = Infinity; for (let k = i - 5; k <= i; k++) { h = Math.max(h, base[c].h[k]); l = Math.min(l, base[c].l[k] || Infinity); } return s + h / l - 1; }, 0) / 2);
  const wild = sw.map((r, i) => { const w = sw.slice(Math.max(6, i - 540), i + 1).sort((x, y) => x - y); return r > w[w.length >> 1] ? 1 : 0; });
  const parts = await Promise.all([0, 1, 2, 3].map(w => new Promise((ok, no) => new Worker(new URL(import.meta.url), { workerData: { dir, wild, coins: list.filter((_, i) => i % 4 === w) } }).on("message", ok).on("error", no))));
  const avg = l => l.length ? l.reduce((x, y) => x + y, 0) / l.length : 0, r2 = x => +x.toFixed(2), year = i => new Date(T0 + i * H4).getUTCFullYear(), day = i => Math.floor(i / 6), SLIP = .003, cutS = Math.round((SEEN - T0) / H4);
  const res = BOTS.map((s, k) => {
    const T = parts.flatMap(p => p.out[k]).sort((a, b) => a[0] - b[0]), R = parts.flatMap(p => p.rnd[k]), L = parts.flatMap(p => p.late[k]), pl = T.map(t => after(t[2], SLIP));
    // Trades on the same day rise and fall together, so days count, not trades. Chance = how often a result this good comes from shuffled days.
    const days = {}; T.forEach((t, j) => (days[day(t[0])] ||= []).push(pl[j])); const D = Object.values(days), sums = D.map(d => d.reduce((x, y) => x + y, 0)), top = [...sums].sort((a, b) => b - a), all = sums.reduce((x, y) => x + y, 0);
    let boot = []; for (let q = 0; q < 2000; q++) { let a = 0, n = 0; for (let j = 0; j < D.length; j++) { const z = Math.floor(noise(q * 100003 + j * 17 + k) * D.length); a += sums[z]; n += D[z].length; } boot.push(a / n); } boot.sort((x, y) => x - y);
    // Real life: one $100 pot, one coin at a time. If many coins crash together, it buys the one that fell most.
    let pot = 100, busy = -1, broke = null, taken = 0; const one = [], seq = [...T].sort((a, b) => a[0] - b[0] || a[4] - b[4]);
    for (const t of seq) { if (t[0] < busy) continue; busy = t[1]; one.push(t[2]); if (broke) continue; const f = F(pot), got = (pot - f) / (1 + SLIP) * t[2] * (1 - SLIP); pot = got - Math.min(got, F(got)); taken++; if (pot < 5) broke = T0 + t[1] * H4; }
    const years = {}; T.forEach((t, j) => (years[year(t[0])] ||= []).push(pl[j]));
    const w = pl.indexOf(Math.min(...pl)), g = pl.indexOf(Math.max(...pl)), show = j => T[j] && { c: T[j][3], t: T0 + T[j][0] * H4, pl: r2(pl[j]) };
    return { id: s.id, name: s.name, old: s.old || 0, text: s.text, n: T.length, days: D.length, avg: r2(avg(pl)), won: pl.filter(x => x > 0).length, lo: r2(boot[50]), hi: r2(boot[1949]), rnd: r2(avg(R.map(x => after(x[1], SLIP)))), late: r2(avg(L.map(x => after(x[1], SLIP)))), slip: r2(avg(T.map(t => after(t[2], .01)))), no5: r2((all - top.slice(0, 5).reduce((x, y) => x + y, 0)) / T.length),
      unseen: r2(avg(pl.filter((_, j) => T[j][0] < cutS))), unseenN: T.filter(t => t[0] < cutS).length, seen: r2(avg(pl.filter((_, j) => T[j][0] >= cutS))), dead: r2(avg(pl.filter((_, j) => T[j][5]))), deadN: T.filter(t => t[5]).length, years: Object.fromEntries(Object.entries(years).map(([y, l]) => [y, [l.length, r2(avg(l))]])), worst: show(w), best: show(g), free: r2(avg(T.map(t => (t[2] - 1) * 100))), pot: r2(pot), taken, broke, oneN: one.length, oneAvg: r2(avg(one.map(g => after(g, SLIP)))), oneFree: r2(avg(one.map(g => (g - 1) * 100))) };
  });
  const used = parts.reduce((a, p) => a + p.used, 0), btc = r2(base.BTC.c[N - 1] / base.BTC.o[WARM] * 100);
  writeFileSync(new URL("crash.json", import.meta.url), JSON.stringify({ from: T0, to: END, seen: SEEN, coins: used, dead: parts.reduce((a, p) => a + p.gone, 0), btc, res }));
  console.log(used, "coins, BTC hold", btc); for (const r of [...res].sort((a, b) => b.avg - a.avg)) console.log(r.name.padEnd(21), `n ${r.n} days ${r.days} avg ${r.avg} [${r.lo}, ${r.hi}] rnd ${r.rnd} late ${r.late} slip1% ${r.slip} no5 ${r.no5} | before2025 ${r.unseen} after ${r.seen} dead ${r.dead}(${r.deadN}) no cost ${r.free} | one pot ${r.pot} after ${r.taken} trades, one at a time avg ${r.oneAvg} no cost ${r.oneFree} | worst ${JSON.stringify(r.worst)} |`, Object.entries(r.years).map(([y, v]) => y.slice(2) + ":" + v[1]).join(" "));
}
