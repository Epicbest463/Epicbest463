// The Idea Factory's rules: how a new idea sees prices, how it is tested and when it counts as a spark.
// Fixed on December 26 2026, before the first idea was tested. Don't change them to let an idea pass.
import e from "./engine.mjs";
export const H4 = 144e5, WARM = 200, STAKE = 100, SPLIT = Date.UTC(2025, 0, 1), LIVE_NEED = 30;
// Two sets of costs: FOMO's small-trade fees with 0.3% slip, and a cheap exchange with 0.1% fee and 0.1% slip, each way.
export const COST = { fomo: e.makeCosts(e.FEES.fomo, .003), ex: e.makeCosts(n => n * .001, .001) };
export const LEVEL = ["No spark", "Small spark", "Spark", "Strong spark"];
// What an idea may look at, for one coin. Everything at candle i only uses candles up to i. high(n) and low(n) look at the n candles before i.
export function view(b, btc, market) {
  const memo = {}, keep = (k, f) => memo[k] ||= f(), n = b.c.length, over = (src, m, f, s) => { const o = new Float64Array(n).fill(NaN), q = []; for (let i = 0; i < n; i++) { if (i) { while (q.length && f(src[i - 1], src[q.at(-1)])) q.pop(); q.push(i - 1); } while (q.length && q[0] < i - m) q.shift(); if (i >= m) o[i] = src[q[0]]; } return o; };
  const avg = (src, m) => { const o = new Float64Array(n); let s = 0; for (let i = 0; i < n; i++) { s += src[i]; if (i >= m) s -= src[i - m]; o[i] = s / Math.min(m, i + 1); } return o; };
  const x = { ...b, n, market, btc: null, sma: m => keep("s" + m, () => avg(b.c, m)), vol: m => keep("v" + m, () => avg(b.v, m)), ema: m => keep("e" + m, () => { const o = new Float64Array(n), k = 2 / (m + 1); o[0] = b.c[0]; for (let i = 1; i < n; i++) o[i] = o[i - 1] + k * (b.c[i] - o[i - 1]); return o; }),
    rsi: m => keep("r" + m, () => { const o = new Float64Array(n).fill(50); let g = 0, l = 0; for (let i = 1; i < n; i++) { const d = b.c[i] - b.c[i - 1]; g += (Math.max(d, 0) - g) / Math.min(m, i); l += (Math.max(-d, 0) - l) / Math.min(m, i); o[i] = g + l ? 100 * g / (g + l) : 50; } return o; }),
    high: m => keep("h" + m, () => over(b.h, m, (p, q) => p >= q)), low: m => keep("l" + m, () => over(b.l, m, (p, q) => p <= q)), swing: m => keep("w" + m, () => avg(b.h.map((h, i) => b.l[i] > 0 ? h / b.l[i] - 1 : 0), m)),
    ret: (i, m) => b.c[i] / b.c[i - m] - 1, hour: i => new Date(b.t[i] + H4).getUTCHours(), weekday: i => new Date(b.t[i] + H4 - 1).getUTCDay() };   // hour the candle ends; 0 = Sunday
  if (btc) x.btc = btc === b ? x : view(btc, null, market); return x;
}
export const unpack = idea => ({ ...idea, enter: typeof idea.enter === "function" ? idea.enter : new Function("return (" + idea.enter + ")")() });
export const cutBars = (b, a, z) => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, v.subarray ? v.subarray(a, z) : v.slice(a, z)]));
// Does the idea peek at the future? Its answer for candle i must stay the same when everything after i is taken away.
export function peeks(idea, b, btc, market) {
  const full = idea.enter(view(b, btc, market)); for (let k = 1; k <= 12; k++) { const i = Math.floor(WARM + (b.c.length - WARM - 1) * k / 13), z = i + 1, part = idea.enter(view(cutBars(b, 0, z), cutBars(btc, 0, z), cutBars(market, 0, z))); for (let j = Math.max(WARM, i - 60); j <= i; j++) if (!!full(j) !== !!part(j)) return true; } return false;
}
// All trades on one coin. ok(i): may it be bought at candle i? The coin's last candle is where a delisted coin gets sold.
export function trades(idea, x, ok, o = {}) {
  const on = idea.enter(x), warm = Math.max(WARM, idea.warm || 0); return e.simTrades(x, i => i >= warm && ok(i) && !!on(i), idea, { a: o.a || 0, z: x.n, C: COST.fomo, keep: o.keep || "sell", late: o.late || 0 });
}
const mean = l => l.length ? l.reduce((p, q) => p + q, 0) / l.length : null, r2 = v => v === null ? null : Math.round(v * 100) / 100;
export const pay = (g, how) => e.roundTrip(COST[how], 1, Math.max(g, 0), STAKE);
// T = every trade { t, g = price sold / price bought, late = the same when bought 4 hours late, up = was Bitcoin in an uptrend, c }, R = the random twins { t, g }
export function judge(T, R, tries) {
  const f = l => mean(l.map(q => pay(q.g, "fomo"))), x = l => mean(l.map(q => pay(q.g, "ex"))), old = q => q.t < SPLIT, neu = q => q.t >= SPLIT, pl = T.map(q => pay(q.g, "fomo")), avg = mean(pl);
  // Trades in the same week rise and fall together, so weeks count, not trades.
  const W = {}; T.forEach((q, i) => (W[Math.floor(q.t / 6048e5)] ||= []).push(pl[i])); const weeks = Object.values(W), dev = Math.sqrt(weeks.reduce((s, w) => s + w.reduce((p, q) => p + q - avg, 0) ** 2, 0)), p = T.length && dev ? 1 - e.phi(avg * T.length / dev) : 1;
  const best = new Set([...weeks].sort((a, b) => b.reduce((p, q) => p + q, 0) - a.reduce((p, q) => p + q, 0)).slice(0, 3)), rest = weeks.filter(w => !best.has(w)).flat(), win = pl.filter(v => v > 0), lose = pl.filter(v => v <= 0), sum = l => l.reduce((a, b) => a + b, 0), L = T.filter(q => q.late !== null), Y = {}; T.forEach((q, i) => (Y[new Date(q.t).getUTCFullYear()] ||= []).push(pl[i]));
  const r = { n: T.length, weeks: weeks.length, coins: new Set(T.map(q => q.c)).size, avg: r2(avg), ex: r2(x(T)), win: T.length ? Math.round(win.length / T.length * 1000) / 1000 : null, pf: lose.length && sum(lose) ? r2(-sum(win) / sum(lose)) : null, worst: r2(T.length ? pl.reduce((a, b) => Math.min(a, b)) : null), old: r2(f(T.filter(old))), new: r2(f(T.filter(neu))), rnd: r2(x(R)), rndOld: r2(x(R.filter(old))), rndNew: r2(x(R.filter(neu))), exOld: r2(x(T.filter(old))), exNew: r2(x(T.filter(neu))), late: r2(mean(L.map(q => pay(q.late, "fomo")))), no3: r2(mean(rest)), up: r2(f(T.filter(q => q.up))), down: r2(f(T.filter(q => !q.up))), years: Object.entries(Y).map(([y, l]) => [+y, l.length, r2(mean(l))]), p: Math.round(p * 1e5) / 1e5, tries };
  return { ...r, level: levelOf(r), why: whyOf(r) };
}
const enough = r => r.n >= 100 && r.weeks >= 30, beats = r => r.exOld !== null && r.exNew !== null && r.exOld > r.rndOld && r.exNew > r.rndNew;
export function levelOf(r) {
  if (!enough(r) || !(r.ex > 0) || !beats(r)) return 0; if (!(r.avg > 0)) return 1;
  return r.old > 0 && r.new > 0 && r.late > 0 && r.no3 > 0 && r.p < .05 / r.tries ? 3 : 2;
}
export function whyOf(r) {
  if (!enough(r)) return "It traded too little to judge."; if (!(r.ex > 0)) return "It lost money, even with cheap fees."; if (!beats(r)) return "Buying the same coins at random times did as well or better in one of the two periods."; if (!(r.avg > 0)) return "It only makes money with cheap exchange fees. FOMO's fees eat the profit.";
  const miss = [!(r.old > 0 && r.new > 0) && "it lost in one of the two periods", !(r.late > 0) && "buying 4 hours late kills it", !(r.no3 > 0) && "3 lucky weeks made all the profit", !(r.p < .05 / r.tries) && "it could still be luck"].filter(Boolean); return miss.length ? `It made money after all fees, but ${miss.join(", and ")}.` : "It passed every test on old prices. Only new prices can prove it.";
}
// A spark on new prices, from the day it was invented. W = { coin: bars }, all on the same clock.
export function liveTrades(idea, W, market, from) {
  const it = unpack(idea), btc = W.BTC, warm = Math.max(WARM, it.warm || 0), a = btc.t.findIndex(t => t >= Math.max(from, idea.at)); if (a < 0) return [];
  return Object.entries(W).flatMap(([c, b]) => { const x = view(b, btc, market), q = x.vol(6); return trades({ ...it, warm }, x, i => i + 1 >= a && q[i] * 6 >= 1e6, { a: a - 1, keep: "open" }).map(t => ({ c, t: b.t[t.i], at: t.buy, pl: r2(pay(t.sell / t.buy, "fomo")), ex: r2(pay(t.sell / t.buy, "ex")), open: t.open })); }).sort((p, q) => q.t - p.t);
}
// Dropped: 30 finished live trades and no money made, not even with cheap fees.
export const liveState = T => { const D = T.filter(t => !t.open); return { done: D.length, open: T.length - D.length, avg: r2(mean(D.map(t => t.pl))), ex: r2(mean(D.map(t => t.ex))), state: D.length < LIVE_NEED ? "Testing" : mean(D.map(t => t.ex)) > 0 ? "Still alive" : "Dropped" }; };
// The mood of all coins together: breadth = share above their 200-candle average, day and week = average change of all coins.
export function marketOf(list, t) { const n = t.length, m = { above: new Float64Array(n), k: new Float64Array(n), day: new Float64Array(n), week: new Float64Array(n) }; for (const [b, at] of list) addMarket(m, b, at); return closeMarket(m); }
export const newMarket = n => ({ above: new Float64Array(n), k: new Float64Array(n), day: new Float64Array(n), week: new Float64Array(n) });
export function addMarket(m, b, at = 0) { const x = view(b, null, null), s = x.sma(200), q = x.vol(6); for (let i = WARM; i < x.n; i++) { if (q[i] * 6 < 1e6) continue; m.k[at + i]++; if (b.c[i] > s[i]) m.above[at + i]++; m.day[at + i] += b.c[i] / b.c[i - 6] - 1; m.week[at + i] += b.c[i] / b.c[i - 42] - 1; } }
export const closeMarket = m => ({ breadth: m.above.map((v, i) => m.k[i] ? v / m.k[i] : .5), day: m.day.map((v, i) => m.k[i] ? v / m.k[i] : 0), week: m.week.map((v, i) => m.k[i] ? v / m.k[i] : 0) });
