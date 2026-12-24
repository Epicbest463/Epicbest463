// The Bot Lab: builds thousands of bots out of parts (when to buy + market filter + when to sell).
// lab.mjs knocks them out round by round. Never change a part here: the finalists trade live with them.
const LAB_ENTRY = [];
for (const n of [1, 3, 6, 12, 18]) for (const p of [4, 7, 10, 15, 20]) LAB_ENTRY.push(["drop", n, p]);
for (const n of [1, 3, 6, 18, 42]) for (const p of [4, 8, 15, 25]) LAB_ENTRY.push(["jump", n, p]);
for (const n of [18, 42, 120, 330]) LAB_ENTRY.push(["high", n, 0]);
for (const [n, p] of [[6, 24], [12, 48], [20, 100], [50, 200]]) LAB_ENTRY.push(["cross", n, p]);
for (const n of [7, 14]) for (const p of [15, 20, 25, 30]) LAB_ENTRY.push(["rsi", n, p]);
for (const n of [3, 5, 8]) for (const p of [0, 1]) LAB_ENTRY.push(["volume", n, p]);
for (const p of [3, 4, 5]) LAB_ENTRY.push(["red", p, 0]);
const LAB_FILTER = ["any", "btcup", "btcdown", "up", "down", "calm", "wild"], LAB_STOP = [0, .05, .08, .12, .2], LAB_TAKE = [0, .05, .08, .12, .2, .35], LAB_MAX = [2, 6, 18, 42, 120];
const labHours = n => n * 4 < 48 ? `${n * 4} hours` : `${n / 6} days`;
// market mood: how far the 8 coins swing in 24 hours, against the middle of the last 90 days. 1 = wild, 0 = calm
function moods(market) {
  const B = COINS.map(c => market[c]), n = B[0].n, r = arr(n, i => { if (i < 6) return 0; let s = 0; for (const b of B) { let h = 0, l = Infinity; for (let k = i - 5; k <= i; k++) { h = Math.max(h, b.h[k]); l = Math.min(l, b.l[k]); } s += h / l - 1; } return s / B.length; });
  const mid = arr(n, i => { const w = Array.from(r.subarray(Math.max(6, i - 540), i + 1)).sort((x, y) => x - y); return w.length ? w[w.length >> 1] : 0; });
  return { swing: r, mid, wild: arr(n, i => r[i] > mid[i] ? 1 : 0) };
}
function labEntry([k, n, p], b) {
  const on = f => arr(b.n, i => i >= 330 && b.v[i] > 0 && f(i) ? 1 : 0), c = b.c;
  if (k === "drop") return on(i => c[i] < c[i - n] * (1 - p / 100));
  if (k === "jump") return on(i => c[i] > c[i - n] * (1 + p / 100));
  if (k === "high") { const h = hi(b.h, n); return on(i => c[i] > h[i - 1]); }
  if (k === "cross") { const x = ema(c, n), y = ema(c, p); return on(i => up(x, y, i)); }
  if (k === "rsi") { const r = rsi(c, n); return on(i => r[i] < p); }
  if (k === "volume") { const v = sma(b.v, 60); return on(i => b.v[i] > n * v[i - 1] && (p ? c[i] > b.o[i] : c[i] < b.o[i])); }
  return on(i => { for (let j = 0; j < n; j++) if (c[i - j] >= b.o[i - j]) return false; return true; });
}
function labFilter(f, b, btc, mood) {
  if (f === "any") return null; if (f === "calm") return arr(b.n, i => 1 - mood.wild[i]); if (f === "wild") return mood.wild;
  if (f === "btcfell7") return arr(b.n, i => i >= 6 && btc.c[i] <= btc.c[i - 6] * .93 ? 1 : 0);
  const x = f.startsWith("btc") ? btc : b, m = sma(x.c, 200), u = f.endsWith("up"); return arr(b.n, i => (x.c[i] > m[i]) === u ? 1 : 0);
}
// A finalist's buy/sell signal, in the same form as every other bot
function labSignal(s, b, btc, mood) { const e = labEntry(s.entry, b), f = labFilter(s.filter, b, btc, mood); return run(b, i => e[i] && (!f || f[i]), null, { stop: s.stop, take: s.take, max: s.max }); }
function labText(s) {
  const [k, n, p] = s.entry, w = { drop: `after a drop of more than ${p}% in ${labHours(n)}`, jump: `after a jump of more than ${p}% in ${labHours(n)}`, high: `at a new ${labHours(n)} high`, cross: `when the ${n}-candle average crosses above the ${p}-candle one`, rsi: `when RSI ${n} is below ${p}`, volume: `on a ${p ? "green" : "red"} candle with ${n}x normal volume`, red: `after ${n} red candles in a row` }[k];
  const f = { any: "", btcup: ", only while Bitcoin is in an uptrend", btcdown: ", only while Bitcoin is in a downtrend", up: ", only if the coin is in an uptrend", down: ", only if the coin is in a downtrend", calm: ", only in a calm market", wild: ", only in a wild market", btcfell7: ", only if Bitcoin fell 7% in 24 hours too" }[s.filter];
  return `Buys ${w}${f}. Sells ${[s.take && `at +${Math.round(s.take * 100)}%`, s.stop && `at −${Math.round(s.stop * 100)}%`, `after ${labHours(s.max)}`].filter(Boolean).join(", ").replace(/, ([^,]*)$/, " or $1")}.`;
}
// The two best new bots of the Crash Test (crash.mjs). They trade live next to the Lab finalists from RACE_FROM.
const CRASH_LIVE = [{ id: "bleed", name: "Slow Bleed", entry: ["drop", 42, 35], filter: "any", stop: .15, take: .2, max: 42 }, { id: "market", name: "Market Crash", entry: ["drop", 6, 15], filter: "btcfell7", stop: .12, take: 0, max: 18 }];
// Every trade a lab bot made on one coin, $100 each, from candle a up to z. "open" = still held at the end.
function labTrades(s, b, btc, mood, coin, a, z) {
  const E = labEntry(s.entry, b), f = labFilter(s.filter, b, btc, mood), sl = slip(coin), F = FEES.fomo, out = [];
  for (let i = a; i < z - 1; i++) {
    if (!E[i] || (f && !f[i])) continue;
    const p = b.c[i]; let x = i + 1, hit = false;
    for (; x < z; x++) { const c = b.c[x]; if ((s.stop && c < p * (1 - s.stop)) || (s.take && c > p * (1 + s.take)) || x - i >= s.max) { hit = true; break; } }
    const done = hit && x + 1 < z, g = (100 - F(100)) / (b.o[i + 1] * (1 + sl)) * (done ? b.o[x + 1] : b.c[z - 1]) * (1 - sl);
    out.push({ c: coin, t: b.t[i + 1], at: b.o[i + 1], pl: +(g - F(g) - 100).toFixed(2), open: !done }); i = done ? x : z;
  }
  return out;
}
