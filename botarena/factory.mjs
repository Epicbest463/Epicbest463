// The Idea Factory. node history.mjs <folder> once, then: node factory.mjs <folder> [drafts.mjs]
// Tests every draft on all USDT coins since 2019, delisted ones included. Everything is kept in factory.json, failures too.
// Drafts that show a spark get their live test from the next candle on. An idea is tested once: its rules can't be tuned afterwards.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import e from "./engine.mjs";
import * as f from "./factory-core.mjs";
const T0 = Date.UTC(2019, 0, 1), N = Math.round((e.START - T0) / f.H4), STOCKS = Math.round((Date.UTC(2026, 5, 1) - T0) / f.H4);   // from June 2026, new names ending in B are company stocks
const dir = process.argv[2] || workerData?.dir, file = new URL("factory.json", import.meta.url);
// One coin, cut into lives: a hole of a day or more (coin swap, relisting) starts a new one, so averages never cross it.
function lives(c) {
  const out = []; let cur = null, prev = -99; for (const r of JSON.parse(readFileSync(`${dir}/${c}.json`, "utf8"))) { const i = Math.round((r[0] - T0) / f.H4); if (i < 0 || i >= N) continue; if (i - prev >= 6) out.push(cur = { at: i, r: [] }); else for (let k = prev + 1; k < i; k++) { const p = cur.r.at(-1)[3]; cur.r.push([p, p, p, p, 0]); } cur.r.push(r.slice(1, 6)); prev = i; }
  return out.filter(l => l.r.length > f.WARM + 2).map(l => { const n = l.r.length, b = { t: Array.from({ length: n }, (_, i) => T0 + (l.at + i) * f.H4) }; [..."ohlcv"].forEach((k, q) => b[k] = Float64Array.from(l.r, r => r[q])); return { at: l.at, b }; });
}
if (!isMainThread) {
  const all = workerData.coins.filter(([c]) => existsSync(`${dir}/${c}.json`)).map(([c, status]) => ({ c, dead: status !== "TRADING", l: lives(c) })).filter(q => q.l.length && !(/B$/.test(q.c) && q.l[0].at >= STOCKS)), m = f.newMarket(N); for (const q of all) for (const l of q.l) f.addMarket(m, l.b, l.at);
  parentPort.postMessage({ m, coins: all.length, dead: all.filter(q => q.dead).length });
  parentPort.once("message", async market => {
    const ideas = (await import(workerData.drafts)).default.map(f.unpack), btc = lives("BTC")[0], bsma = f.view(btc.b, null, null).sma(200), out = ideas.map(() => ({ T: [], R: [], peek: 0 })), noise = e.noise;
    for (const q of all) for (const l of q.l) {
      const a = l.at, z = a + l.b.c.length, B = f.cutBars(btc.b, a - btc.at, z - btc.at), M = f.cutBars(market, a, z), x = f.view(l.b, B, M), v = x.vol(6), ok = i => v[i] * 6 >= 1e6;
      ideas.forEach((s, k) => {
        if (x.n > 1500 && out[k].peek < 6) { if (f.peeks(s, l.b, B, M)) out[k].peek = 99; else out[k].peek++; }
        const T = f.trades(s, x, ok); for (const t of T) {
          const sig = t.i - 1, L = e.simTrade(x, s, sig, { late: 1, last: x.n - 1 }), i0 = a + sig - btc.at; out[k].T.push({ t: x.t[t.i], g: t.sell / t.buy, late: L ? L.sell / L.buy : null, up: btc.b.c[i0] > bsma[i0], c: q.c });
          let got = 0; for (let j = 0; j < 40 && got < 3; j++) { const i = sig + Math.round((noise(sig * 97 + k * 7919 + j * 104729 + q.c.length * 31 + q.c.charCodeAt(0)) - .5) * 720); if (i < f.WARM || i >= x.n - 1 || !ok(i) || Math.abs(i - sig) < 6) continue; const r = e.simTrade(x, s, i, { last: x.n - 1 }); if (r) { got++; out[k].R.push({ t: x.t[r.i], g: r.sell / r.buy }); } }
        }
      });
    }
    parentPort.postMessage(out); parentPort.close();
  });
} else {
  const db = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { ideas: [] }, path = pathToFileURL(resolve(process.argv[3] || new URL("drafts.mjs", import.meta.url).pathname)).href, drafts = (await import(path)).default, seen = new Set(db.ideas.map(q => q.id));
  for (const d of drafts) { if (!/^[a-z0-9]{2,20}$/.test(d.id) || !d.name || !d.why || !d.text || typeof d.enter !== "function" || !(d.max >= 1)) throw new Error("Draft is missing something: " + d.id); if (seen.has(d.id) || db.ideas.some(q => q.enter === d.enter.toString())) throw new Error("Already tested once: " + d.id); seen.add(d.id); }
  const list = JSON.parse(readFileSync(dir + "/_coins.json", "utf8")), W = [0, 1, 2, 3].map(w => new Worker(new URL(import.meta.url), { workerData: { dir, drafts: path, coins: list.filter((_, i) => i % 4 === w) } })), next = w => new Promise((ok, no) => { w.once("message", ok); w.once("error", no); });
  const first = await Promise.all(W.map(next)), sum = f.newMarket(N); for (const p of first) for (const k in sum) p.m[k].forEach((v, i) => { sum[k][i] += v; }); const market = f.closeMarket(sum), wait = Promise.all(W.map(next)); W.forEach(w => w.postMessage(market)); const parts = await wait;
  const tries = db.ideas.length + drafts.length, at = Date.now(); db.coins = first.reduce((s, p) => s + p.coins, 0); db.dead = first.reduce((s, p) => s + p.dead, 0); db.from = T0; db.to = e.START;
  drafts.forEach((d, k) => { const { enter, ...rest } = d; if (parts.some(p => p[k].peek === 99)) { console.log(`${d.name}: NOT TESTED, it looks at future prices`); return; } const res = f.judge(parts.flatMap(p => p[k].T), parts.flatMap(p => p[k].R), tries); db.ideas.push({ ...rest, enter: enter.toString(), at, res }); console.log(`${f.LEVEL[res.level]} | ${d.name}: ${res.n} trades, ${res.weeks} weeks, FOMO ${res.avg}, cheap fees ${res.ex}, random ${res.rnd} | before 2025 ${res.old}, after ${res.new}, 4h late ${res.late}, without best 3 weeks ${res.no3}, luck ${res.p} | ${res.why}`); });
  writeFileSync(file, JSON.stringify(db)); console.log(`IDEA FACTORY: ${db.ideas.length} ideas tried so far, ${db.ideas.filter(q => q.res.level).length} with a spark, on ${db.coins} coins (${db.dead} delisted)`);
}
