// Everything a strategy's profile shows, worked out from its real simulated trades. No rules of its own and nothing estimated.
const BIG3 = ["BTC", "ETH", "SOL"], MEME5 = COINS.filter(c => !BIG3.includes(c));
const fallsOf = v => { let top = v[0]; return v.map(x => { top = Math.max(top, x); return top > 0 ? x / top - 1 : 0; }); };
// $100 on each coin, averaged into one line per day, from the first old price to now. Each trade's result is a share of what its account had.
function profileOf(market, sig, id, mood, coins = COINS) {
  const W = windows(market.BTC.t), a = W.past[0], z = W.live[1], A = coins.map(c => account(market[c], sig(id, c), c, a, z, "fomo", id === "dca", 100));
  const curve = A[0].curve.map((_, i) => meanOf(A.map(q => q.curve[i]))), when = curve.map((_, i) => i ? Math.min(z, a + i * DAY) : a), T = market.BTC.t;
  const trades = A.flatMap((q, k) => { let pot = 100; return q.trips.map(([i, o, pl]) => { const r = pot > 0 ? pl / pot : 0; pot += pl; return { c: coins[k], in: i, out: o, r, part: o < W.recent[0] ? 0 : o < W.live[0] ? 1 : 2 }; }); }).sort((x, y) => x.out - y.out);
  const at = i => i < T.length ? T[i] : T.at(-1) + H4, months = []; let from = curve[0];
  curve.forEach((v, i) => { const d = new Date(at(when[i]) - 1), key = d.getUTCFullYear() * 12 + d.getUTCMonth(); if (!i) return; const m = months.at(-1); if (m && m.key === key) { m.to = v; m.days++; } else { months.push({ key, from, to: v, days: 1 }); } from = v; });
  for (const m of months) { m.y = Math.floor(m.key / 12); m.m = m.key % 12; m.r = m.from > 0 ? m.to / m.from - 1 : 0; }
  const cut = i => when.findIndex(x => x >= i), parts = [[W.past[0], W.recent[0]], [W.recent[0], W.live[0]], [W.live[0], z]].map(([x, y], k) => { const i = cut(x), j = y >= z ? curve.length - 1 : cut(y), t = trades.filter(q => q.part === k); return { from: at(x), to: at(y), i, j, r: j > i && curve[i] > 0 ? curve[j] / curve[i] - 1 : null, n: t.length, avg: t.length ? meanOf(t.map(q => q.r)) : null }; });
  const btc = market.BTC, up = labFilter("btcup", btc, btc, mood), kind = [["Bitcoin going up", i => up[i]], ["Bitcoin going down", i => !up[i]], ["Calm market", i => !mood.wild[i]], ["Wild market", i => mood.wild[i]]].map(([n, f]) => { const t = trades.filter(q => f(Math.max(0, q.in - 1))); return { n, k: t.length, avg: t.length ? meanOf(t.map(q => q.r)) : null, won: t.filter(q => q.r > 0).length }; });
  const fall = fallsOf(curve); let under = 0, run = 0; for (const f of fall) { run = f < -1e-9 ? run + 1 : 0; under = Math.max(under, run); }
  const daily = curve.slice(1).map((v, i) => curve[i] > 0 ? v / curve[i] - 1 : 0), busy = trades.reduce((s, q) => s + q.out - q.in, 0) / ((z - a) * coins.length);
  return { curve, when, fall, trades, months, parts, kind, under, worstDay: Math.min(0, ...daily), busy, fees: meanOf(A.map(q => q.fees)), fade: fading(trades) };
}
// Are the last 6 months worse than the 18 before? Only a gap that is big for its own noise counts.
const FADE_MIN = 10;
function fading(trades) {
  const g = k => trades.filter(q => q.part === k).map(q => q.r), a = g(0), b = g(1); if (a.length < FADE_MIN || b.length < FADE_MIN) return { say: "Too few trades", was: a.length ? meanOf(a) : null, now: b.length ? meanOf(b) : null };
  const v = x => { const m = meanOf(x); return x.reduce((s, q) => s + (q - m) ** 2, 0) / (x.length - 1) / x.length; }, was = meanOf(a), now = meanOf(b), t = (now - was) / Math.sqrt(v(a) + v(b) || 1e-12);
  return { say: t < -2 ? "Getting worse" : t > 2 ? "Getting better" : "No clear change", was, now, t };
}
// How trade results are spread out. Edges are shares of the account.
const SPREAD = [-Infinity, -.2, -.1, -.05, 0, .05, .1, .2, Infinity], SPREAD_NAME = ["Lost over 20%", "Lost 10 to 20%", "Lost 5 to 10%", "Lost up to 5%", "Won up to 5%", "Won 5 to 10%", "Won 10 to 20%", "Won over 20%"];
const spreadOf = trades => SPREAD_NAME.map((n, i) => ({ n, k: trades.filter(q => i < 4 ? q.r > SPREAD[i] && q.r <= SPREAD[i + 1] : q.r > SPREAD[i] && q.r <= SPREAD[i + 1]).length }));
// The same report card on only some of the coins
function cardsOn(market, sig, coins, list = HUNDRED) { const W = windows(market.BTC.t); return Object.fromEntries(list.map(b => { const A = coins.map(c => account(market[c], sig(b.id, c), c, W.past[0], W.recent[1], "fomo", b.id === "dca", 100)), q = evaluate(A[0].curve.map((_, i) => meanOf(A.map(x => x.curve[i]))), A.flatMap(x => x.trips.map(t => t[2]))); return [b.id, { n: q.n, win: q.win, pf: q.pf, sharpe: q.sharpe, year: q.year, dd: q.dd, net: q.net }]; })); }
// What all strategies hold right now: dollars per coin, out of the $100 each of them has
function exposure(market, sig, list = HUNDRED) {
  const W = windows(market.BTC.t).live, out = Object.fromEntries(COINS.map(c => [c, { usd: 0, bots: 0 }])); let worth = 0, inn = 0; if (W[1] <= W[0]) return { coins: out, worth: 0, invested: 0 };
  for (const b of list) for (const c of COINS) { const r = account(market[c], sig(b.id, c), c, ...W, "fomo", b.id === "dca", 100), w = r.net / 8, s = r.on ? Math.min(1, b.id === "dca" ? Math.floor((W[1] - 1 - W[0]) / (7 * DAY)) * .1 + .1 : W[1] - 2 >= 0 ? sig(b.id, c)[W[1] - 2] : 0) : 0; worth += w; if (s > 0) { out[c].usd += w * s; out[c].bots++; inn += w * s; } }
  return { coins: out, worth, invested: inn };
}
// The value of a practice account over time: the same account, looked at from up to 60 earlier moments.
function practiceLine(orders, market, old, points = 60) {
  const first = Math.min(...orders.map(o => o.t)), T = market.BTC.t, k0 = Math.max(1, T.findIndex(t => t + H4 > first)); if (!orders.length || k0 < 1 || T.length - k0 < 2) return null;
  const step = Math.max(1, Math.ceil((T.length - k0) / points)), out = []; for (let k = T.length; k >= k0; k -= step) { const cut = Object.fromEntries(COINS.map(c => [c, { ...market[c], n: k }])), end = T[k - 1] + H4, S = practice(orders.filter(o => o.t < end), cut, old); out.unshift({ t: end, v: S.cash + Object.keys(S.pos).reduce((x, c) => { const g = S.pos[c].q * market[c].c[k - 1] * (1 - slip(c)); return x + g - Math.min(g, FEES.fomo(g)); }, 0) }); }
  return out;
}
// ---------- are picked meme coins still alive? Rules fixed December 26 2026 ----------
// life = [[time, dollars in the pool or null, dollars traded in 24 hours, trades in 24 hours]], one row per daily check. pool -1 = no market left.
const DEAD = { trades: 10, pool: 500 };
const lifeDead = l => l[1] === -1 || l[3] < DEAD.trades || (l[1] !== null && l[1] < DEAD.pool);
const lifeFlags = L => { const l = L.at(-1), p = L.at(-2), out = []; if (lifeDead(l)) return out; if (l[1] > 0 && l[2] > 100 * l[1]) out.push("Traded over 100 times its pool in a day, so the volume may be fake"); if (p && !lifeDead(p) && p[2] > 0 && l[2] < p[2] * .1) out.push("Trading fell over 90% since the last check"); if (p && p[1] > 0 && l[1] !== null && l[1] < p[1] * .5) out.push("Over half the pool is gone since the last check"); if (l[1] !== null && l[1] < 1e4) out.push("Pool under $10,000, so selling moves the price a lot"); return out; };
function survival(batches) {
  const ages = [[0, 1.5, "About 1 day"], [1.5, 3.5, "2 to 3 days"], [3.5, 7.5, "4 to 7 days"], [7.5, 15, "1 to 2 weeks"]], all = batches.flatMap(b => b.coins.filter(c => c.life?.length).map(c => ({ c, at: b.at })));
  return { checked: all.length, dead: all.filter(x => lifeDead(x.c.life.at(-1))).length, types: MEME_TYPES.map(t => { const l = all.filter(x => x.c.type === t.id); return { ...t, n: l.length, dead: l.filter(x => lifeDead(x.c.life.at(-1))).length }; }), ages: ages.map(([a, z, name]) => { const l = all.map(x => x.c.life.filter(q => { const d = (q[0] - x.at) / 864e5; return d >= a && d < z; }).at(-1)).filter(Boolean); return { name, n: l.length, dead: l.filter(lifeDead).length }; }).filter(x => x.n), flags: all.map(x => ({ n: x.c.n, type: x.c.type, f: lifeFlags(x.c.life) })).filter(x => x.f.length) };
}
