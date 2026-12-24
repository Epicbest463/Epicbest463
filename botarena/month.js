// The 30-Day Race. Every strategy gets ONE fake $100 and the whole pot goes into each trade, so gains and losses
// are traded again. Fixed before the first live round began. Never change these rules or RACE_FROM.
//  - One coin at a time, from the same 8 coins, with small-trade FOMO fees and price slip.
//  - With no trade open, it buys the coin whose buy signal is newest. A tie goes to the first coin on the list.
//  - It sells when its own rule says so, then the full pot is free for the next trade.
//  - After 30 days the round ends and everyone starts again with $100.
const RACE_FROM = START + 864e5, RACE_ROUNDS = 24;
function wallet(market, sigOf, a, z, fee = "fomo", drip = false) {
  const F = FEES[fee], sigs = COINS.map(sigOf), curve = [STAKE100], trail = [];
  let cash = STAKE100, j = -1, q = 0, last = 0, s = 0, fees = 0, at = 0, from = STAKE100;
  const worth = p => { const g = q * p * (1 - s); return cash + (g > 0 ? Math.max(0, g - F(g)) : 0); };
  const want = (k, i) => drip ? (k ? 0 : Math.min(1, Math.floor((i - a) / (7 * DAY)) * .1 + .1)) : i ? sigs[k][i - 1] : 0;
  const trade = (i, w) => {
    const o = market[COINS[j]].o[i], move = drip ? Math.min(cash, STAKE100 * (w - last)) : w * (cash + q * o) - q * o;
    if (move > .5) { const spend = Math.min(move, cash), f = Math.min(spend, F(spend)); q += (spend - f) / (o * (1 + s)); cash -= spend; fees += f; }
    else if (move < -.5 || (w === 0 && q > 0)) { const part = w === 0 ? 1 : Math.min(1, -move / (q * o)), g = q * part * o * (1 - s), f = Math.min(g, F(g)); cash += g - f; fees += f; q = part === 1 ? 0 : q * (1 - part); }
    last = w;
  };
  for (let i = a; i < z; i++) {
    if (j >= 0) { const w = want(j, i); if (w !== last) trade(i, w); if (w === 0) { trail.push({ c: COINS[j], in: at, out: i, from, to: cash }); j = -1; } }
    if (j < 0) {
      let best = -1, age = Infinity;
      COINS.forEach((c, k) => { if (!(want(k, i) > 0)) return; let n = 1; if (!drip) while (n < age && i - 1 - n >= 0 && sigs[k][i - 1 - n] > 0) n++; if (n < age) { age = n; best = k; } });
      if (best >= 0) { j = best; s = fee === "none" ? 0 : slip(COINS[j]); last = 0; at = i; from = cash; trade(i, want(j, i)); }
    }
    curve.push(j < 0 ? cash : worth(market[COINS[j]].c[i]));
  }
  return { net: curve.at(-1), curve, trail, fees, open: j < 0 ? null : { c: COINS[j], in: at, from, p: market[COINS[j]].o[at] } };
}
// One round for everybody. a..z are candle numbers.
function raceRound(market, sig, a, z, size = 1) {
  const rows = HUNDRED.map(b => ({ b, ...wallet(market, c => sig(b.id, c), a, z, "fomo", b.id === "dca") })).sort((x, y) => y.net - x.net);
  const hs = COINS.map(c => account(market[c], sig("hold", c), c, a, z, "fomo", false, STAKE100).curve), hold = hs[0].map((_, i) => hs.reduce((s, h) => s + h[i], 0) / hs.length);
  let luck = 0; for (let k = 0; k < 100; k++) { const len = 6 + Math.floor(noise(k + 7e5) * 150), r = COINS.map((c, j) => { const v = new Float64Array(z); for (let i = Math.max(0, a - 1); i < z; i++) v[i] = noise(Math.floor(i / len) * 977 + k * 13007 + j * 101 + 8e6) < .5 ? 0 : size; return v; }); luck = Math.max(luck, wallet(market, c => r[COINS.indexOf(c)], a, z).net); }
  return { a, z, rows, hold: { net: hold.at(-1), curve: hold }, luck };
}
// past = the 24 finished 30-day blocks before live practice, newest first. live = every live round, newest first.
function races(market, get) {
  const sig = signals100(market, get), t = market.BTC.t, s = windows(t).live[0], n = t.length, first = s + 6, live = [];
  const past = Array.from({ length: RACE_ROUNDS }, (_, k) => raceRound(market, sig, s - (k + 1) * MONTH, s - k * MONTH));
  for (let a = first, r = 1; a < n; a += MONTH, r++) live.unshift({ r, ...raceRound(market, sig, a, Math.min(n, a + MONTH)) });
  return { past, live };
}
const winner = r => r.rows[0].net > STAKE100 + 1e-9 ? r.rows[0] : null;   // nobody wins a round where nobody made money
// How each strategy did over many rounds, and what last round's winner did next.
function raceForm(past) {
  const old = [...past].reverse(), net = (r, id) => r.rows.find(x => x.b.id === id).net;
  const bots = HUNDRED.map(b => { const v = old.map(r => net(r, b.id)); return { b, up: v.filter(x => x > STAKE100 + 1e-9).length, avg: v.reduce((x, y) => x + y, 0) / v.length, best: Math.max(...v), worst: Math.min(...v), firsts: old.filter(r => winner(r)?.b.id === b.id).length }; }).sort((x, y) => y.avg - x.avg);
  const next = old.slice(0, -1).map((r, i) => ({ w: winner(r), n: old[i + 1] })).filter(x => x.w).map(({ w, n }) => ({ b: w.b, won: w.net, then: net(n, w.b.id) }));
  return { bots, next, hold: past.reduce((x, r) => x + r.hold.net, 0) / past.length };
}
