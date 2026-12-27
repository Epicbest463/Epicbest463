// The Copy Test. node copy.mjs = bring all 40 fake copiers up to the last full hour. node copy.mjs pick = choose the traders (once).
// Reads Hyperliquid's public data only. It has no account, no keys and can't trade. Results are kept in copy.json.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import e from "./engine.mjs";
import { job } from "./job.mjs";
const run = promisify(execFile), file = new URL("copy.json", import.meta.url), HOUR = 36e5, DAY = 864e5, wait = ms => new Promise(r => setTimeout(r, ms));
let next = 0;
// The free service allows 1,200 points a minute. Most questions cost 20, so they are spaced out.
async function ask(body, points = 20) {
  for (let i = 0; i < 6; i++) {
    const at = Math.max(next, Date.now()); next = at + points * 56; await wait(at - Date.now());
    const { stdout } = await run("curl", ["-sS", "-m", "30", "-w", "\n%{http_code}", "-H", "content-type: application/json", "-d", JSON.stringify(body), "https://api.hyperliquid.xyz/info"], { maxBuffer: 1 << 27 }).catch(() => ({ stdout: "\n0" }));
    const k = stdout.lastIndexOf("\n"); if (stdout.slice(k + 1) === "200") return JSON.parse(stdout.slice(0, k)); next = Math.max(next, Date.now() + 8000);
  }
  throw Object.assign(new Error("Did not answer: " + body.type), { provider: "Hyperliquid" });
}
const many = async (list, f, n = 6) => { const out = [], q = list.map((x, i) => [x, i]); await Promise.all(Array.from({ length: n }, async () => { for (let z; z = q.shift();) out[z[1]] = await f(z[0]); })); return out; };
const main = c => /^[A-Za-z0-9]+$/.test(c), after = f => { const p = +f.startPosition + (f.side === "B" ? 1 : -1) * f.sz; return Math.abs(p) < 1e-9 * Math.max(1, Math.abs(+f.startPosition)) ? 0 : p; };
async function fills(user, from, to) { const out = new Map(); for (let s = from; ;) { const j = await ask({ type: "userFillsByTime", user, startTime: s, endTime: to, aggregateByTime: true }); const k = out.size; j.forEach(f => out.set(f.tid + ":" + f.time + ":" + f.coin, f)); if (j.length < 2000 || out.size === k) return [...out.values()].sort((a, b) => a.time - b.time); s = j.at(-1).time; } }
const worth = p => { const w = Object.fromEntries(p), m = new Map([...w.month.accountValueHistory, ...w.week.accountValueHistory, ...w.day.accountValueHistory]); return [...m].map(([t, v]) => [t, +v]).sort((a, b) => a[0] - b[0]); }, last = (l, t) => { let v = 0; for (const [a, b] of l) { if (a > t) break; v = b; } return v; };

if (process.argv[2] === "pick") {
  if (existsSync(file)) throw new Error("The traders are already picked. They stay the same until the test ends.");
  const lb = JSON.parse((await run("curl", ["-sSf", "-m", "90", "--compressed", "https://stats-data.hyperliquid.xyz/Mainnet/leaderboard"], { maxBuffer: 1 << 28 })).stdout).leaderboardRows, now = Date.now();
  const all = lb.map(r => { const w = Object.fromEntries(r.windowPerformances); return { a: r.ethAddress, v: +r.accountValue, week: +w.week.vlm, month: +w.month.vlm, mp: +w.month.pnl, ap: +w.allTime.pnl }; }).filter(r => r.v >= 1e4 && r.week > 0 && r.month / r.v > .5 && r.month / r.v < 60);
  // Can this trader be copied at all? The same checks for both groups.
  const why = {}, no = k => { why[k] = (why[k] || 0) + 1; return null; };
  const can = async r => {
    const s = await ask({ type: "clearinghouseState", user: r.a }, 2); if (+s.marginSummary.totalNtlPos / r.v > 3) return no("borrows a lot");
    const p = Object.fromEntries(await ask({ type: "portfolio", user: r.a })), P = p.allTime.pnlHistory.map(x => [x[0], +x[1]]), V = p.allTime.accountValueHistory.map(x => +x[1]), i0 = V.findIndex(v => v > 0); if (i0 < 0 || now - P[i0][0] < 180 * DAY) return no("too new");
    let peak = -1 / 0, pv = 0, dd = 0, part = 0; P.forEach(([, x], i) => { if (x > peak) { peak = x; pv = V[i]; } if (peak - x > dd) dd = peak - x; if (pv > 0) part = Math.max(part, (peak - x) / pv); });
    if (r.top && part > .3) return no("big losses before");                                                                    // only the winners group must have kept its losses small
    const b = await ask({ type: "spotClearinghouseState", user: r.a }); if (b.balances.filter(x => !/^USD/.test(x.coin)).reduce((x, y) => x + +y.entryNtl, 0) > .2 * r.v) return no("holds coins elsewhere");   // coins held elsewhere can hide the real bet
    const f = await ask({ type: "userFillsByTime", user: r.a, startTime: now - 7 * DAY, endTime: now, aggregateByTime: true }), m = f.filter(x => main(x.coin)); if (f.length >= 2000) return no("trades too often"); if (m.length < 5) return no("hardly trades"); if (m.length < .7 * f.length) return no("mostly trades other things");
    return { a: r.a, v: Math.round(r.v), days: Math.round((now - P[i0][0]) / DAY), made: Math.round(P.at(-1)[1]), drop: Math.round(part * 1000) / 1000, score: P.at(-1)[1] / Math.max(dd, 1) };
  };
  const strong = all.filter(r => r.ap > 0 && r.mp > 0).sort((a, b) => b.ap - a.ap).slice(0, 800).map(r => ({ ...r, top: 1 })), good = (await many(strong, can)).filter(Boolean).sort((a, b) => b.score - a.score);
  console.log("winners checked", strong.length, "could be copied", good.length, JSON.stringify(why)); const top = good.slice(0, e.COPY.n); if (top.length < e.COPY.n) throw new Error("Not enough traders");
  const r = e.copyRand(20261226), mix = all.filter(x => !top.some(t => t.a === x.a)).sort((a, b) => a.a < b.a ? -1 : 1); for (let j = mix.length - 1; j > 0; j--) { const q = Math.floor(r() * (j + 1)); [mix[j], mix[q]] = [mix[q], mix[j]]; }
  const any = []; let seen = 0; while (any.length < e.COPY.n && mix.length) { const g = mix.splice(0, 12); seen += g.length; any.push(...(await many(g, can)).filter(Boolean)); } any.length = Math.min(any.length, e.COPY.n); console.log("random traders checked", seen, "kept", any.length);
  const from = Math.floor(Date.now() / 6e4) * 6e4, mids = await ask({ type: "allMids" }, 2);
  // Start by copying what each trader holds right now
  const who = await many([...top.map(x => ({ ...x, g: "top" })), ...any.map(x => ({ ...x, g: "any" }))], async w => { const s = await ask({ type: "clearinghouseState", user: w.a }, 2), av = last(worth(await ask({ type: "portfolio", user: w.a })), Date.now()), S = e.copyNew(); for (const { position: p } of s.assetPositions.sort((x, y) => y.position.positionValue - x.position.positionValue)) if (main(p.coin)) e.copyFill(S, { t: from, c: p.coin, px: +mids[p.coin], pre: 0, post: +p.szi, av }); return { ...w, seen: s.time, S }; });
  who.forEach((w, i) => { w.name = (w.g === "top" ? "Winner " : "Random ") + (i % e.COPY.n + 1); w.score = Math.round(w.score * 100) / 100; });
  writeFileSync(file, JSON.stringify({ from, at: from, btc: [+mids.BTC, +mids.BTC], who, hist: [] }));
} else await job("copy", { title: "Copy Test", chains: ["hyperliquid"], sources: ["Hyperliquid"], every: 24 }, async rec => {
  const D = JSON.parse(readFileSync(file, "utf8")), end = D.from + e.COPY.days * DAY, to = Math.min(end, Math.floor(Date.now() / HOUR) * HOUR);
  if (to <= D.at) rec.skip = D.at >= end ? "The test is over" : "Already up to the last full hour";
  else {
    // Every trade seen since the last run. A trade in the final 2 minutes waits for the next run, because its price isn't known yet.
    const F = await many(D.who, async w => (await fills(w.a, w.seen + 1, to - 12e4 - 1)).filter(f => main(f.coin))), W = await many(D.who, async (w) => worth(await ask({ type: "portfolio", user: w.a })));
    const need = {}; F.flat().forEach(f => { const n = need[f.coin] ||= [1 / 0, 0]; n[0] = Math.min(n[0], f.time); n[1] = Math.max(n[1], f.time); });
    const min = {}, step = Date.now() - D.at > 3.2 * DAY ? ["5m", 3e5] : ["1m", 6e4];
    await many(Object.keys(need), async c => { const j = await ask({ type: "candleSnapshot", req: { coin: c, interval: step[0], startTime: need[c][0], endTime: Math.min(to, need[c][1] + 3 * step[1]) } }, 40); min[c] = new Map(j.map(x => [x.t, +x.c])); });
    // the price at the end of the next full candle; quiet coins have no candle some minutes, so take the last one before
    const price = (c, t) => { const a = (Math.floor(t / step[1]) + 1) * step[1]; for (let k = 0; k < 120; k++) { const p = min[c].get(a - k * step[1]); if (p) return p; } return null; };
    const held = [...new Set([...D.who.flatMap(w => Object.keys(w.S.pos)), ...Object.keys(need), "BTC"])], h = {}, r = {};
    await many(held, async c => { const j = await ask({ type: "candleSnapshot", req: { coin: c, interval: "1h", startTime: D.at - 2 * HOUR, endTime: to - 1 } }, 21); h[c] = new Map(j.map(x => [x.t + HOUR, +x.c])); r[c] = new Map(); for (let s = D.at; ;) { const z = await ask({ type: "fundingHistory", coin: c, startTime: s, endTime: to + 6e4 }, 25); z.forEach(x => r[c].set(Math.round(x.time / HOUR) * HOUR, +x.fundingRate)); if (z.length < 500) break; s = z.at(-1).time + 1; } });
    let lost = 0; D.who.forEach((w, i) => {
      const G = new Map(); for (const f of F[i]) { const k = f.coin + Math.floor(f.time / 6e4), g = G.get(k); if (g) { g.post = after(f); g.seen = f.time; } else G.set(k, { t: (Math.floor(f.time / step[1]) + 2) * step[1], seen: f.time, c: f.coin, pre: +f.startPosition, post: after(f) }); }
      const ev = [...G.values()].map(g => ({ ...g, px: price(g.c, g.seen), av: last(W[i], g.seen) })); for (const g of ev) if (!g.px || !g.av) lost++; const hours = []; for (let t = Math.floor(D.at / HOUR) * HOUR + HOUR; t <= to; t += HOUR) hours.push({ t, hour: 1 });
      for (const x of [...ev, ...hours].sort((p, q) => p.t - q.t || (p.hour || 0) - (q.hour || 0))) x.hour ? e.copyHour(w.S, x.t, Object.fromEntries(Object.keys(w.S.pos).map(c => [c, h[c].get(x.t)])), Object.fromEntries(Object.keys(w.S.pos).map(c => [c, r[c].get(x.t)]))) : e.copyFill(w.S, x);
      w.seen = to - 12e4 - 1;
    });
    D.btc[1] = h.BTC.get(to) || D.btc[1]; D.at = to; const s = e.copyStats(D); D.hist.push([to, s.top.avg, s.any.avg, s.hold].map((x, i) => i ? Math.round(x * 100) / 100 : x)); if (lost) console.log(lost, "trades skipped: no price"); writeFileSync(file, JSON.stringify(D)); rec.processed = rec.saved = D.who.length; rec.missing = lost; if (lost) rec.fail("Hyperliquid", `No price for ${lost} trades, so they were left out`);
  }
});
const D = JSON.parse(readFileSync(file, "utf8")), s = e.copyStats(D), u = x => "$" + x.toFixed(2);
console.log(`COPY TEST day ${s.day} of ${e.COPY.days}: winners average ${u(s.top.avg)} (${s.top.up} of ${s.top.n} up, middle ${u(s.top.mid)}) | random traders ${u(s.any.avg)} (${s.any.up} of ${s.any.n} up) | holding Bitcoin ${u(s.hold)} | luck check ${(s.p * 100).toFixed(0)}% | ${s.verdict}`);
console.log(D.who.map(w => `${w.name} ${u(e.copyNet(w.S))} ${w.S.n} orders`).join("; "));
