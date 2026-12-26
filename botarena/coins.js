// How alike the coins move: the correlation of their daily changes over the last `days` finished days. 1 = always together, 0 = no link.
function coinMap(market, days = 90) {
  const t = market.BTC.t, k = lastFullDay(t), idx = Array.from({ length: days + 1 }, (_, i) => k - (days - i) * 6).filter(i => i >= 0), r = COINS.map(c => idx.slice(1).map((i, j) => market[c].c[i] / market[c].c[idx[j]] - 1));
  const corr = (x, y) => { const a = meanOf(x), b = meanOf(y); let s = 0, p = 0, q = 0; x.forEach((v, i) => { s += (v - a) * (y[i] - b); p += (v - a) ** 2; q += (y[i] - b) ** 2; }); return p && q ? s / Math.sqrt(p * q) : 0; };
  const m = r.map(x => r.map(y => corr(x, y))), pairs = m.flatMap((l, i) => l.slice(i + 1)), avg = meanOf(pairs), n = COINS.length;
  // 8 coins that move alike protect you like this many coins that don't
  return { m, avg, bets: n / (1 + (n - 1) * Math.max(0, avg)), to: t[k] + H4, change: COINS.map(c => [6, 42, 180, 540].map(b => k - b < 0 ? null : market[c].c[k] / market[c].c[k - b] - 1)) };
}
// the last candle that ends a full UTC day and is finished (the newest candle may still be moving)
function lastFullDay(t) { let k = t.length - 2; while (k > 0 && (t[k] + H4) % 864e5) k--; return k; }
