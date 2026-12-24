// Trading engine: indicators, 60 bots, and a fake-money account. No network, no real orders.
// A bot returns, for every 4-hour candle, how much of its money it wants in the coin (0 to 1).
// It decides at a candle's close and the account trades at the NEXT candle's open.
const COINS = ["BTC", "ETH", "SOL", "DOGE", "SHIB", "PEPE", "WIF", "BONK"];
const H4 = 4 * 3600e3, DAY = 6, STAKE = 100;
const START = Date.UTC(2026, 11, 24);          // live practice begins. Never move it.
const RECENT = START - 182 * 864e5;            // last 6 months before that = the "recent" test
const FAMILIES = ["Trend", "Breakout", "Buy the dip", "Volume", "Patterns & timing", "Money rules", "Made by Claude", "Yardsticks"];

// ---------- indicators ----------
const arr = (n, f) => { const o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = f(i); return o; };
function sma(x, n) { const o = new Float64Array(x.length).fill(NaN); let s = 0; for (let i = 0; i < x.length; i++) { s += x[i]; if (i >= n) s -= x[i - n]; if (i >= n - 1) o[i] = s / n; } return o; }
function ema(x, n) { const o = new Float64Array(x.length), k = 2 / (n + 1); o[0] = x[0]; for (let i = 1; i < x.length; i++) o[i] = o[i - 1] + k * (x[i] - o[i - 1]); return o; }
function wilder(x, n) { const o = new Float64Array(x.length); o[0] = x[0]; for (let i = 1; i < x.length; i++) o[i] = o[i - 1] + (x[i] - o[i - 1]) / n; return o; }
function sd(x, n) { const m = sma(x, n); return arr(x.length, i => { if (i < n - 1) return NaN; let s = 0; for (let j = i - n + 1; j <= i; j++) s += (x[j] - m[i]) ** 2; return Math.sqrt(s / n); }); }
function hi(x, n) { return arr(x.length, i => { let m = -Infinity; for (let j = Math.max(0, i - n + 1); j <= i; j++) if (x[j] > m) m = x[j]; return m; }); }
function lo(x, n) { return arr(x.length, i => { let m = Infinity; for (let j = Math.max(0, i - n + 1); j <= i; j++) if (x[j] < m) m = x[j]; return m; }); }
function rsi(x, n) { const d = arr(x.length, i => i ? x[i] - x[i - 1] : 0), u = wilder(d.map(v => Math.max(v, 0)), n), w = wilder(d.map(v => Math.max(-v, 0)), n); return arr(x.length, i => u[i] + w[i] ? 100 * u[i] / (u[i] + w[i]) : 50); }
function tr(b) { return arr(b.n, i => i ? Math.max(b.h[i] - b.l[i], Math.abs(b.h[i] - b.c[i - 1]), Math.abs(b.l[i] - b.c[i - 1])) : b.h[0] - b.l[0]); }
const atr = (b, n) => wilder(tr(b), n);
function wma(x, n) { const d = n * (n + 1) / 2; return arr(x.length, i => { if (i < n - 1) return x[i]; let s = 0; for (let j = 0; j < n; j++) s += x[i - j] * (n - j); return s / d; }); }
function adx(b, n) {
  const p = arr(b.n, i => { if (!i) return 0; const u = b.h[i] - b.h[i - 1], d = b.l[i - 1] - b.l[i]; return u > d && u > 0 ? u : 0; });
  const m = arr(b.n, i => { if (!i) return 0; const u = b.h[i] - b.h[i - 1], d = b.l[i - 1] - b.l[i]; return d > u && d > 0 ? d : 0; });
  const a = atr(b, n), P = wilder(p, n), M = wilder(m, n), pd = arr(b.n, i => a[i] ? P[i] / a[i] : 0), md = arr(b.n, i => a[i] ? M[i] / a[i] : 0);
  return { pd, md, x: wilder(arr(b.n, i => pd[i] + md[i] ? 100 * Math.abs(pd[i] - md[i]) / (pd[i] + md[i]) : 0), n) };
}
const roc = (x, n) => arr(x.length, i => i >= n ? x[i] / x[i - n] - 1 : 0);
// efficiency ratio: 1 = straight line, 0 = pure chop
function er(x, n) { let s = 0; return arr(x.length, i => { if (i) s += Math.abs(x[i] - x[i - 1]); if (i > n) s -= Math.abs(x[i - n] - x[i - n - 1]); return i >= n && s > 0 ? Math.abs(x[i] - x[i - n]) / s : 0; }); }
function noise(k) { let t = (k | 0) + 0x6D2B79F5; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }

// In/out state machine. stop, take and trail are fractions; max is candles held.
function run(b, enter, exit, { stop, take, trail, max } = {}) {
  let on = false, px = 0, top = 0, at = 0;
  return arr(b.n, i => {
    if (i < 1) return 0;
    const c = b.c[i];
    if (on) {
      top = Math.max(top, c);
      if ((exit && exit(i, px, at)) || (stop && c < px * (1 - stop)) || (take && c > px * (1 + take)) || (trail && c < top * (1 - trail)) || (max && i - at >= max)) on = false;
    } else if (i >= 200 && enter(i)) { on = true; px = top = c; at = i; }
    return on ? 1 : 0;
  });
}
const when = (b, f) => arr(b.n, i => i >= 200 && f(i) ? 1 : 0);
const up = (x, y, i) => x[i] > y[i] && x[i - 1] <= y[i - 1];

// ---------- the bots: [id, name, family, icon, what it does, signal(b, market, coin, get)] ----------
const T = "Trend", B = "Breakout", D = "Buy the dip", V = "Volume", P = "Patterns & timing", M = "Money rules", C = "Made by Claude", Y = "Yardsticks";
const BOTS = [
  ["golden", "Golden Cross", T, "sunrise", "Holds while the 50-candle average is above the 200-candle average.", b => { const f = sma(b.c, 50), s = sma(b.c, 200); return when(b, i => f[i] > s[i]); }],
  ["fastcross", "Fast Cross", T, "zap", "Holds while a quick average is above a slower one. Reacts sooner, gets faked out more.", b => { const f = ema(b.c, 12), s = ema(b.c, 48); return when(b, i => f[i] > s[i]); }],
  ["macd", "MACD Rider", T, "waves", "Buys when momentum (MACD) crosses up above zero, sells when it crosses back down.", b => { const x = ema(b.c, 12), y = ema(b.c, 26), m = arr(b.n, i => x[i] - y[i]), s = ema(m, 9); return run(b, i => m[i] > 0 && up(m, s, i), i => m[i] < s[i]); }],
  ["supertrend", "Supertrend", T, "rocket", "Follows price with a safety line based on how wild the coin is. Sells when the line breaks.", b => { const a = atr(b, 10); let line = 0, on = false; return arr(b.n, i => { const mid = (b.h[i] + b.l[i]) / 2; if (on) { line = Math.max(line, mid - 3 * a[i]); if (b.c[i] < line) { on = false; line = mid + 3 * a[i]; } } else { line = line ? Math.min(line, mid + 3 * a[i]) : mid + 3 * a[i]; if (b.c[i] > line) { on = true; line = mid - 3 * a[i]; } } return on && i >= 200 ? 1 : 0; }); }],
  ["psar", "Parabolic Dots", T, "ellipsis", "Parabolic SAR: a trailing stop that speeds up the longer a move lasts.", b => { let on = true, s = b.l[0], e = b.h[0], f = .02; return arr(b.n, i => { if (!i) return 0; s += f * (e - s); if (on) { if (b.l[i] < s) { on = false; s = e; e = b.l[i]; f = .02; } else if (b.h[i] > e) { e = b.h[i]; f = Math.min(.2, f + .02); } } else if (b.h[i] > s) { on = true; s = e; e = b.h[i]; f = .02; } else if (b.l[i] < e) { e = b.l[i]; f = Math.min(.2, f + .02); } return on && i >= 200 ? 1 : 0; }); }],
  ["ichimoku", "Cloud Walker", T, "cloud", "Ichimoku: holds while price is above the 'cloud' and the fast line leads the slow one.", b => { const mid = n => { const h = hi(b.h, n), l = lo(b.l, n); return arr(b.n, i => (h[i] + l[i]) / 2); }, t = mid(9), k = mid(26), s = mid(52); return run(b, i => b.c[i] > Math.max((t[i - 26] + k[i - 26]) / 2, s[i - 26]) && t[i] > k[i], i => b.c[i] < Math.min((t[i - 26] + k[i - 26]) / 2, s[i - 26])); }],
  ["adx", "Strong Trend Only", T, "dumbbell", "Uses ADX to join only strong uptrends and sit out the weak ones.", b => { const a = adx(b, 14); return run(b, i => a.x[i] > 25 && a.pd[i] > a.md[i], i => a.pd[i] < a.md[i]); }],
  ["hull", "Smooth Turn", T, "spline", "Hull average: buys when a very smooth line bends up, sells when it bends down.", b => { const n = 55, x = wma(b.c, 27), y = wma(b.c, n), h = wma(arr(b.n, i => 2 * x[i] - y[i]), 7); return when(b, i => h[i] > h[i - 2]); }],
  ["stack", "Triple Stack", T, "layers", "Needs three averages lined up in order: fast above medium above slow.", b => { const x = ema(b.c, 10), y = ema(b.c, 30), z = ema(b.c, 90); return run(b, i => x[i] > y[i] && y[i] > z[i], i => y[i] < z[i] || b.c[i] < z[i]); }],
  ["kama", "Chameleon", T, "palette", "Kaufman average: moves fast in clean trends and slows down in choppy markets.", b => { const e = er(b.c, 10); let k = b.c[0]; const l = arr(b.n, i => k += (e[i] * (2 / 3 - 2 / 31) + 2 / 31) ** 2 * (b.c[i] - k)); return run(b, i => b.c[i] > l[i] * 1.01 && l[i] > l[i - 3], i => b.c[i] < l[i] * .99); }],
  ["slope", "Line of Best Fit", T, "trending-up", "Draws a straight line through the last 10 days and holds while it points clearly up.", b => { const n = 60, mx = (n - 1) / 2, d = n * (n * n - 1) / 12; const s = arr(b.n, i => { if (i < n) return 0; let q = 0; for (let j = 0; j < n; j++) q += (j - mx) * b.c[i - n + 1 + j]; return q / d / b.c[i]; }); return run(b, i => s[i] > .0015, i => s[i] < 0); }],

  ["turtle", "Turtle", B, "turtle", "The famous 1980s rule: buy a new 20-day high, sell a new 10-day low.", b => { const h = hi(b.h, 120), l = lo(b.l, 60); return run(b, i => b.c[i] > h[i - 1], i => b.c[i] < l[i - 1]); }],
  ["hare", "Hare", B, "rabbit", "The Turtle's impatient cousin: 5-day highs and 2-day lows.", b => { const h = hi(b.h, 30), l = lo(b.l, 15); return run(b, i => b.c[i] > h[i - 1], i => b.c[i] < l[i - 1]); }],
  ["keltner", "Channel Surfer", B, "sailboat", "Buys when price pushes out the top of a channel built from average candle size, sells at the middle.", b => { const m = ema(b.c, 30), a = atr(b, 20); return run(b, i => b.c[i] > m[i] + 2 * a[i], i => b.c[i] < m[i]); }],
  ["squeeze", "Coiled Spring", B, "shell", "Waits until the coin is unusually quiet, then buys if it breaks upward.", b => { const m = sma(b.c, 20), s = sd(b.c, 20), w = arr(b.n, i => s[i] / m[i] || 0), q = lo(w, 120); return run(b, i => { let quiet = false; for (let j = 1; j <= 6; j++) quiet ||= w[i - j] <= q[i - j] * 1.1; return quiet && b.c[i] > m[i] + 1.8 * s[i]; }, i => b.c[i] < m[i], { stop: .08 }); }],
  ["opening", "Early Bird", B, "bird", "Buys when price beats the high of the day's first 4 hours, out by the end of the day.", b => { let h = Infinity; return run(b, i => { const k = b.t[i] / H4 % 6; if (!k) h = b.h[i]; return k > 0 && k < 4 && b.c[i] > h * 1.01; }, i => b.t[i] / H4 % 6 === 5); }],
  ["jump", "Jump Rider", B, "flame", "Buys right after a candle far bigger than normal and trails a stop behind it.", b => { const a = atr(b, 30); return run(b, i => b.c[i] - b.o[i] > 2.2 * a[i - 1], null, { trail: .1, max: 60 }); }],

  ["rsi", "RSI Classic", D, "gauge", "Buys when the coin looks oversold (RSI under 30), sells once it recovers past 55.", b => { const r = rsi(b.c, 14); return run(b, i => r[i] < 30, i => r[i] > 55, { stop: .15 }); }],
  ["rsi2", "Quick Snap", D, "magnet", "Buys a sharp 1-day drop, but only inside a long-term uptrend.", b => { const r = rsi(b.c, 3), s = sma(b.c, 200); return run(b, i => r[i] < 10 && b.c[i] > s[i], i => r[i] > 65, { stop: .1 }); }],
  ["bandbounce", "Rubber Band", D, "activity", "Buys below the lower Bollinger band, sells back at the average.", b => { const m = sma(b.c, 20), s = sd(b.c, 20); return run(b, i => b.c[i] < m[i] - 2.2 * s[i], i => b.c[i] > m[i], { stop: .12 }); }],
  ["stoch", "Bottom Feeder", D, "fish", "Stochastic: buys near the bottom of the recent range as price starts turning up.", b => { const h = hi(b.h, 21), l = lo(b.l, 21), k = sma(arr(b.n, i => h[i] > l[i] ? 100 * (b.c[i] - l[i]) / (h[i] - l[i]) : 50), 3); return run(b, i => k[i - 1] < 20 && k[i] >= 20, i => k[i] > 80, { stop: .1 }); }],
  ["threered", "Three Reds", D, "traffic-cone", "Buys after four falling candles in a row, sells on the second green one.", b => { return run(b, i => [0, 1, 2, 3].every(j => b.c[i - j] < b.o[i - j]), (i, p, at) => i - at >= 2 && b.c[i] > b.o[i] && b.c[i - 1] > b.o[i - 1], { stop: .1, max: 18 }); }],
  ["crash", "Crash Catcher", D, "umbrella", "Buys only after a brutal drop of 15% in a day and aims for a 12% bounce.", b => { const r = roc(b.c, 6); return run(b, i => r[i] < -.15, null, { take: .12, stop: .12, max: 42 }); }],
  ["zscore", "Stretch Meter", D, "ruler", "Measures how far price is from its 2-week average and buys at extreme lows.", b => { const m = sma(b.c, 84), s = sd(b.c, 84); return run(b, i => b.c[i] < m[i] - 2.3 * s[i], i => b.c[i] > m[i] - .3 * s[i], { stop: .18 }); }],
  ["fib", "Golden Pullback", D, "shrink", "In an uptrend, buys when price gives back 50 to 62% of its last climb (Fibonacci).", b => { const h = hi(b.h, 60), l = lo(b.l, 60), s = sma(b.c, 150); return run(b, i => { const r = h[i] - l[i], g = (h[i] - b.c[i]) / r; return r / l[i] > .1 && s[i] > s[i - 20] && g > .5 && g < .62; }, null, { take: .12, stop: .07, max: 60 }); }],
  ["dipup", "Dip in Uptrend", D, "mountain", "Buys small dips to the 30-candle average while the big trend is up.", b => { const f = ema(b.c, 30), s = ema(b.c, 150); return run(b, i => f[i] > s[i] * 1.02 && b.l[i] < f[i] && b.c[i] > f[i], i => b.c[i] < s[i], { trail: .1 }); }],

  ["obv", "Crowd Counter", V, "users", "On-balance volume: holds while more volume comes on up candles than down ones.", b => { let q = 0; const o = arr(b.n, i => q += i ? Math.sign(b.c[i] - b.c[i - 1]) * b.v[i] : 0), f = ema(o, 20), s = ema(o, 80); return when(b, i => f[i] > s[i] && b.c[i] > b.c[i - 20]); }],
  ["mfi", "Money Flow", V, "banknote", "RSI mixed with volume: buys when money has been pouring out and starts to return.", b => { const t = arr(b.n, i => (b.h[i] + b.l[i] + b.c[i]) / 3), p = sma(arr(b.n, i => i && t[i] > t[i - 1] ? t[i] * b.v[i] : 0), 14), n = sma(arr(b.n, i => i && t[i] < t[i - 1] ? t[i] * b.v[i] : 0), 14), m = arr(b.n, i => p[i] + n[i] ? 100 * p[i] / (p[i] + n[i]) : 50); return run(b, i => m[i - 1] < 20 && m[i] >= 20, i => m[i] > 70, { stop: .12 }); }],
  ["vwap", "Fair Price", V, "scale", "Holds while price is above the average price everyone paid this week (VWAP).", b => { const a = sma(arr(b.n, i => b.c[i] * b.v[i]), 42), v = sma(b.v, 42); return run(b, i => b.c[i] > a[i] / v[i] * 1.02, i => b.c[i] < a[i] / v[i] * .98); }],
  ["whale", "Whale Spotter", V, "fish-symbol", "Buys when volume is 3x normal and price closes strongly up. Trails a stop.", b => { const v = sma(b.v, 60); return run(b, i => b.v[i] > 3 * v[i - 1] && b.c[i] > b.o[i] * 1.02 && b.c[i] > (b.h[i] + b.l[i]) / 2, null, { trail: .09, max: 72 }); }],
  ["cmf", "Quiet Buyers", V, "ear", "Chaikin flow: looks for steady buying before the price has moved much.", b => { const f = sma(arr(b.n, i => b.h[i] > b.l[i] ? (2 * b.c[i] - b.h[i] - b.l[i]) / (b.h[i] - b.l[i]) * b.v[i] : 0), 30), v = sma(b.v, 30), r = roc(b.c, 30); return run(b, i => f[i] / v[i] > .1 && Math.abs(r[i]) < .08, i => f[i] / v[i] < -.05, { stop: .1 }); }],

  ["engulf", "Big Green", P, "chart-candlestick", "Buys when one green candle swallows the red one before it, after a fall.", b => run(b, i => b.c[i - 1] < b.o[i - 1] && b.c[i] > b.o[i - 1] && b.o[i] <= b.c[i - 1] * 1.001 && b.c[i] < b.c[i - 12], null, { take: .1, stop: .06, max: 30 })],
  ["hammer", "Hammer", P, "hammer", "Buys a candle with a long lower tail: sellers pushed down and lost.", b => { const l = lo(b.l, 20); return run(b, i => { const body = Math.abs(b.c[i] - b.o[i]), low = Math.min(b.c[i], b.o[i]) - b.l[i], top = b.h[i] - Math.max(b.c[i], b.o[i]); return low > 2 * body && low > 2 * top && b.l[i] <= l[i] && low / b.c[i] > .012; }, null, { take: .1, stop: .06, max: 30 }); }],
  ["weekend", "Weekender", P, "tree-palm", "Holds only from Friday night to Sunday night (UTC).", b => when(b, i => { const d = new Date(b.t[i] + H4).getUTCDay(); return d === 6 || d === 0; })],
  ["night", "Weekday Worker", P, "briefcase", "The opposite: holds Monday to Friday and skips weekends.", b => when(b, i => { const d = new Date(b.t[i] + H4).getUTCDay(); return d > 0 && d < 6; })],

  ["dca", "Drip Buyer", M, "droplets", "Puts in a tenth of its money each week and never sells. No predicting.", b => { return arr(b.n, i => 0); }],
  ["grid", "Grid Trader", M, "grid-3x3", "Splits money in four. Buys one part per step down in the 30-day range, sells per step up.", b => { const h = hi(b.h, 180), l = lo(b.l, 180); let q = 0; return arr(b.n, i => { if (i < 200) return 0; const p = (b.c[i] - l[i]) / (h[i] - l[i] || 1), w = Math.max(0, Math.min(1, 1 - p)); if (Math.abs(w - q) >= .3) q = Math.round(w * 4) / 4; return q; }); }],
  ["voltarget", "Steady Hand", M, "anchor", "Holds more when the coin is calm and less when it is wild.", b => { const r = arr(b.n, i => i ? Math.log(b.c[i] / b.c[i - 1]) : 0), s = sd(r, 90); let q = 0; return arr(b.n, i => { if (i < 200) return 0; const w = Math.min(1, .5 / (s[i] * Math.sqrt(2190))); if (Math.abs(w - q) >= .2) q = Math.round(w * 5) / 5; return q; }); }],
  ["martingale", "Double Down", M, "dices", "Buys more each time price drops 8%. Feels great until it doesn't: a known trap.", b => { let q = 0, px = 0, avg = 0; return arr(b.n, i => { if (i < 200) return 0; const c = b.c[i]; if (!q) { q = .125; px = avg = c; } else if (c > avg * 1.06) q = 0; else if (q < 1 && c < px * .92) { avg = (avg + c) / 2; q = Math.min(1, q * 2); px = c; } return q; }); }],

  ["council", "The Council", C, "landmark", "Seven classic bots vote. Buys when five agree, sells when three or fewer do.", (b, m, k, get) => { const s = ["golden", "supertrend", "turtle", "ichimoku", "obv", "vwap", "slope"].map(x => get(x, k)); let on = 0; return arr(b.n, i => { let v = 0; for (const x of s) v += x[i]; return on = v >= 5 ? 1 : v <= 3 ? 0 : on; }); }],
  ["shifter", "Gear Shifter", C, "cog", "Checks if the market is trending or choppy, then trades trends in one and dips in the other.", b => { const e = er(b.c, 60), f = ema(b.c, 20), s = ema(b.c, 100), m = sma(b.c, 20), d = sd(b.c, 20); let mode = 0; return arr(b.n, i => { if (i < 200) return 0; const c = b.c[i]; if (mode === 1 && f[i] < s[i]) mode = 0; else if (mode === 2 && (c > m[i] + d[i] || c < s[i] * .85)) mode = 0; if (!mode) { if (e[i] > .25 && f[i] > s[i] && c > f[i]) mode = 1; else if (e[i] < .15 && c < m[i] - 2 * d[i]) mode = 2; } return mode ? 1 : 0; }); }],
  ["shadow", "Bitcoin's Shadow", C, "moon", "When Bitcoin jumps and this coin has not moved yet, buys the coin and waits for it to catch up.", (b, m) => { const x = roc(m.BTC.c, 12), y = roc(b.c, 12); return run(b, i => x[i] > .035 && y[i] < x[i] * 1.2, null, { take: .12, stop: .06, max: 36 }); }],
  ["healer", "Crash Healer", C, "heart-pulse", "After a crash, does nothing until the panic halves and price climbs again. Then buys.", b => { const r = arr(b.n, i => i ? Math.abs(Math.log(b.c[i] / b.c[i - 1])) : 0), v = ema(r, 6), p = hi(v, 60), h = hi(b.h, 60), m = ema(b.c, 20); return run(b, i => b.c[i] < h[i] * .8 && v[i] < p[i] * .5 && up(b.c, m, i), null, { trail: .12, take: .3, max: 120 }); }],
  ["crown", "King of the Hill", C, "crown", "Ranks all 8 coins by 2-week strength. Holds a coin only while it is near the top and rising.", (b, m, k) => { const l = COINS.includes(k) ? COINS : [...COINS, k], r = l.map(x => roc(m[x].c, 84)), me = l.indexOf(k); let on = 0; return arr(b.n, i => { if (i < 200) return 0; let rank = 0; for (const x of r) if (x[i] > r[me][i]) rank++; return on = r[me][i] > .05 && rank < 2 ? 1 : r[me][i] < 0 || rank > 3 ? 0 : on; }); }],
  ["miser", "Fee Miser", C, "piggy-bank", "Knows each trade costs about 4% round trip. Buys only big, clean trends and holds on a long time.", b => { const h = hi(b.h, 240), s = sma(b.c, 200), e = er(b.c, 120); return run(b, i => b.c[i] > h[i - 1] && e[i] > .15 && s[i] > s[i - 30], i => b.c[i] < s[i] * .95, { trail: .3 }); }],
  ["zoom", "Zoom Out", C, "telescope", "Month, week and day charts must all point up before it buys. Leaves when the week turns.", b => { const x = roc(b.c, 180), y = roc(b.c, 42), z = roc(b.c, 6); return run(b, i => x[i] > .05 && y[i] > .03 && z[i] > 0, i => y[i] < -.03); }],
  ["brake", "Momentum + Brakes", C, "car", "Rides strong moves, but leaves the moment the coin turns twice as wild as usual.", b => { const r = arr(b.n, i => i ? Math.log(b.c[i] / b.c[i - 1]) : 0), f = sd(r, 12), s = sd(r, 120), m = roc(b.c, 60); return run(b, i => m[i] / (s[i] * Math.sqrt(60)) > .8 && f[i] < s[i] * 1.5, i => m[i] < 0 || (f[i] > s[i] * 2 && b.c[i] < b.c[i - 3])); }],
  ["learner", "The Student", C, "graduation-cap", "Every week, copies whichever of six bots did best over the last 60 days, after fees. Cash if none made money.", (b, m, k, get) => { const s = ["supertrend", "turtle", "rsi", "zscore", "council", "whale"].map(x => get(x, k)), p = s.map(x => { let q = 0; return arr(b.n, i => q += i > 1 ? x[i - 2] * Math.log(b.c[i] / b.c[i - 1]) - .02 * Math.abs(x[i - 1] - x[i - 2]) : 0); }); let pick = -1; return arr(b.n, i => { if (i < 560) return 0; if (Math.floor(b.t[i] / H4) % 42 === 0) { pick = -1; let best = .02; p.forEach((x, j) => { const g = x[i] - x[i - 360]; if (g > best) { best = g; pick = j; } }); } return pick < 0 ? 0 : s[pick][i]; }); }],

  // Added before live practice began. Written once from the idea, not tuned to the results.
  ["monthly", "Monthly Check", T, "calendar-check", "Looks at the chart only once a month. Holds if price is above its 100-day average.", b => { const s = sma(b.c, 600); let on = 0; return arr(b.n, i => { if (i < 599) return 0; if (i === 599 || Math.floor(b.t[i] / H4) % 180 === 0) on = b.c[i] > s[i] ? 1 : 0; return on; }); }],
  ["guard", "Bitcoin Bodyguard", T, "shield", "Holds only when both Bitcoin and this coin are above their 50-day averages.", (b, m) => { const s = sma(b.c, 300), q = sma(m.BTC.c, 300); return run(b, i => b.c[i] > s[i] * 1.02 && m.BTC.c[i] > q[i] * 1.01, i => b.c[i] < s[i] * .97 || m.BTC.c[i] < q[i] * .98); }],
  ["half", "Half Off", M, "scissors", "Buys a 20-day high, sells half after a 15% gain, and lets the rest run with a trailing stop.", b => { const h = hi(b.h, 120); let q = 0, px = 0, top = 0; return arr(b.n, i => { if (i < 200) return 0; const c = b.c[i]; if (!q) { if (c > h[i - 1]) { q = 1; px = top = c; } } else { top = Math.max(top, c); if (c < top * .85 || c < px * .9) q = 0; else if (q === 1 && c > px * 1.15) q = .5; } return q; }); }],
  ["locker", "Profit Locker", M, "lock", "Holds, sells after a 20% gain, then waits for a 10% dip before buying again.", b => { let on = true, px = b.c[0]; return arr(b.n, i => { const c = b.c[i]; if (on && c > px * 1.2) { on = false; px = c; } else if (!on && c < px * .9) { on = true; px = c; } return on ? 1 : 0; }); }],
  ["ladder", "Fear Ladder", M, "hand-coins", "Buys a third at 30%, 45% and 60% below the 100-day high. Sells when most of the fall is recovered.", b => { const h = hi(b.h, 600); let q = 0; return arr(b.n, i => { if (i < 200) return 0; const d = 1 - b.c[i] / h[i]; if (d < .15) q = 0; else q = Math.max(q, d > .6 ? 1 : d > .45 ? 2 / 3 : d > .3 ? 1 / 3 : 0); return q; }); }],
  ["panic", "Panic Button", C, "siren", "Buys only when at least half of all 8 coins fell 10% in a day. Aims for 15% within 10 days.", (b, m) => { const r = COINS.map(x => roc(m[x].c, 6)); return run(b, i => r.filter(x => x[i] < -.1).length >= 4, null, { take: .15, stop: .15, max: 60 }); }],
  ["second", "Second Chance", C, "repeat-2", "After a 20% fall, skips the first bounce and buys if price returns to the low and holds it.", b => { const l = lo(b.l, 60), h = hi(b.h, 60); return run(b, i => { let k = i; for (let j = i - 59; j <= i; j++) if (b.l[j] === l[i]) { k = j; break; } let top = 0; for (let j = k; j <= i; j++) top = Math.max(top, b.c[j]); return l[i] < h[i] * .8 && i - k >= 6 && top > l[i] * 1.08 && b.c[i] < l[i] * 1.04 && b.c[i] > b.o[i]; }, null, { take: .15, stop: .07, max: 90 }); }],
  ["catchup", "Catch-Up", C, "git-compare", "Compares this coin with Bitcoin. Buys when it has fallen unusually far behind.", (b, m, k) => { const x = arr(b.n, i => Math.log(b.c[i] / (k === "BTC" ? (m.ETH.c[i]) : m.BTC.c[i]))), a = sma(x, 180), s = sd(x, 180); return run(b, i => x[i] < a[i] - 2.2 * s[i], i => x[i] > a[i], { stop: .2, max: 180 }); }],
  ["breadth", "Team Spirit", C, "signal", "Buys when 6 of the 8 coins are above their 20-day averages. Leaves when only 3 are.", (b, m) => { const s = COINS.map(x => [m[x].c, sma(m[x].c, 120)]), n = i => s.filter(([c, a]) => c[i] > a[i]).length; return run(b, i => n(i) >= 6, i => n(i) <= 3); }],
  ["calm", "Calm Waters", C, "leaf", "Buys rising coins only while they are unusually calm. Leaves when the water gets rough.", b => { const r = arr(b.n, i => i ? Math.log(b.c[i] / b.c[i - 1]) : 0), f = sd(r, 30), s = sd(r, 180), a = sma(b.c, 200); return run(b, i => b.c[i] > a[i] && a[i] > a[i - 30] && f[i] < s[i] * .7, i => b.c[i] < a[i] * .97 || f[i] > s[i] * 1.6); }],

  ["hold", "Just Hold", Y, "gem", "Buys once and never sells. Any bot that can't beat this isn't worth the effort.", b => arr(b.n, () => 1)],
  ["coin", "Coin Flip", Y, "coins", "Flips a coin every 2 days. Any bot that can't beat this has no skill.", (b, m, k) => { const z = COINS.indexOf(k) * 7919; return arr(b.n, i => noise(Math.floor(b.t[i] / H4 / 12) * 31 + z) < .5 ? 0 : 1); }],
].map(([id, name, family, icon, about, sig]) => ({ id, name, family, icon, about, sig }));

// ---------- the account ----------
// FOMO's fee tiers for small Solana trades as published by third-party guides (see README).
const FEES = {
  fomo: n => n < 5 ? .1 : n < 47.5 ? n * .02 : n < 190 ? .95 : n * .005,
  major: n => n * .0005,
  none: () => 0,
};
const slip = coin => ({ BTC: .0005, ETH: .0005, SOL: .001 })[coin] || .003;
// Trades $100 from candle a up to (not including) candle z.
function account(b, sig, coin, a, z, fee, drip, stake = STAKE) {
  const F = FEES[fee], s = fee === "none" ? 0 : slip(coin);
  let cash = stake, q = 0, last = 0, peak = stake, dd = 0, fees = 0, cost = 0, wins = 0, done = 0, since = a;
  const step = z - a > 500 ? DAY : 1, curve = [stake], marks = [], trips = [], worth = p => { const g = q * p * (1 - s); return cash + (g > 0 ? Math.max(0, g - F(g)) : 0); };
  for (let i = a; i < z; i++) {
    const o = b.o[i], want = drip ? Math.min(1, Math.floor((i - a) / (7 * DAY)) * .1 + .1) : i ? sig[i - 1] : 0;
    if (want !== last) {
      const eq = cash + q * o, move = drip ? Math.min(cash, stake * (want - last)) : want * eq - q * o;
      if (move > .5) {
        const spend = Math.min(move, cash), f = Math.min(spend, F(spend));
        if (!q) { cost = 0; since = i; }
        q += (spend - f) / (o * (1 + s)); cash -= spend; cost += spend; fees += f; marks.push([i, 1, o]);
      } else if (move < -.5 || (want === 0 && q > 0)) {
        const part = want === 0 ? 1 : Math.min(1, -move / (q * o)), g = q * part * o * (1 - s), f = Math.min(g, F(g));
        cash += g - f; fees += f; cost -= g - f; q = part === 1 ? 0 : q * (1 - part); marks.push([i, 0, o]);
        if (!q) { done++; if (cost < 0) wins++; trips.push([since, i, -cost]); }
      }
      last = want;
    }
    const w = worth(b.c[i]); peak = Math.max(peak, w); dd = Math.max(dd, 1 - w / peak);
    if ((i - a) % step === step - 1 || i === z - 1) curve.push(w);
  }
  return { net: curve[curve.length - 1], dd, fees, done, wins, curve, marks, trips, on: q > 0 };
}

// ---------- market data ----------
// raw: { COIN: [[t,o,h,l,c,v], ...] } -> every coin on Bitcoin's clock, gaps filled flat
function align(raw) {
  const first = Math.max(...COINS.map(c => raw[c][0][0])), t = raw.BTC.map(r => r[0]).filter(x => x >= first), m = {};
  for (const c of COINS) {
    const map = new Map(raw[c].map(r => [r[0], r])), b = { n: t.length, t }; let prev = raw[c][0][4];
    for (const k of "ohlcv") b[k] = new Float64Array(t.length);
    t.forEach((x, i) => { const r = map.get(x) || [x, prev, prev, prev, prev, 0]; b.o[i] = r[1]; b.h[i] = r[2]; b.l[i] = r[3]; b.c[i] = prev = r[4]; b.v[i] = r[5]; });
    m[c] = b;
  }
  return m;
}
// Adds newer candles (same raw shape) and refreshes the unfinished one.
function extend(market, raw) {
  const from = market.BTC.t[0], old = Object.fromEntries(COINS.map(c => { const b = market[c], cut = raw[c].length ? raw[c][0][0] : Infinity; return [c, b.t.map((t, i) => [t, b.o[i], b.h[i], b.l[i], b.c[i], b.v[i]]).filter(r => r[0] < cut).concat(raw[c])]; }));
  const end = Math.min(...COINS.map(c => old[c].at(-1)[0]));
  for (const c of COINS) old[c] = old[c].filter(r => r[0] >= from && r[0] <= end);
  return align(old);
}
function signals(market) {
  const memo = {}, get = (id, coin) => memo[id + coin] ||= BOTS.find(x => x.id === id).sig(market[coin], market, coin, get);
  for (const x of BOTS) for (const c of COINS) get(x.id, c);
  return get;
}
function windows(t) {
  const at = x => { const i = t.findIndex(v => v >= x); return i < 0 ? t.length : i; }, r = at(RECENT), s = at(START);
  return { past: [600, r], recent: [r, s], live: [s, t.length] };
}
// The five checks a bot must pass. r = { past, recent, live } results, h = same for Just Hold, bar = luck bars.
const TRIAL_DAYS = 56, TRIAL_TRADES = 10;
function judge(r, h, bar, days) {
  const live = days >= TRIAL_DAYS && r.live.done >= TRIAL_TRADES;
  const checks = [r.past.net > STAKE, r.recent.net > STAKE, r.past.net > h.past.net && r.recent.net > h.recent.net, r.past.net > bar.past && r.recent.net > bar.recent, live ? r.live.net > STAKE && r.live.net > h.live.net : null];
  const old = checks.slice(0, 4).every(Boolean);
  return { checks, status: !old ? "failed" : checks[4] === null ? "trial" : checks[4] ? "passed" : "failed" };
}
// Two generic stress tests over past + recent: act one candle (4 hours) late, and drop the bot's best coin.
function stress(market, get, id, W, fee, cs) {
  const net = (f, keep = cs) => ["past", "recent"].map(w => pool(keep.map(c => account(market[c], f(c), c, ...W[w], fee, id === "dca"))).net);
  const late = net(c => { const s = get(id, c); return arr(s.length, i => i ? s[i - 1] : 0); }), norm = c => get(id, c);
  const total = c => ["past", "recent"].reduce((x, w) => x + account(market[c], norm(c), c, ...W[w], fee, id === "dca").net, 0), best = [...cs].sort((a, b) => total(b) - total(a))[0];
  return { late, best, without: net(norm, cs.filter(c => c !== best)) };
}
// Averages one bot's 8 accounts into a single $100 result.
function pool(rs) {
  const avg = f => rs.reduce((x, r) => x + f(r), 0) / rs.length, sum = f => rs.reduce((x, r) => x + f(r), 0);
  return { net: avg(r => r.net), dd: avg(r => r.dd), fees: avg(r => r.fees), done: sum(r => r.done), wins: sum(r => r.wins), up: rs.filter(r => r.net > STAKE).length, of: rs.length, curve: rs[0].curve.map((_, i) => avg(r => r.curve[i])) };
}
// Daily winners. curves = { botId: live curve }, bars = candles in the live window, now = clock time.
// 1st place is the biggest percent gain over one full UTC day. Exact ties share it. No gain, no winner.
function podium(curves, bars, now) {
  const days = Math.max(0, Math.floor(Math.min(bars, (now - START) / H4) / DAY)), k = bars > 500 ? 1 : DAY, wins = {}, log = [];
  for (let d = 0; d < days; d++) {
    const top = Object.entries(curves).map(([id, c]) => ({ id, gain: c[(d + 1) * k] / c[d * k] - 1 })).sort((a, b) => b.gain - a.gain), first = top.filter(x => x.gain > 1e-9 && top[0].gain - x.gain < 1e-9).map(x => x.id);
    for (const id of first) wins[id] = (wins[id] || 0) + 1;
    log.push({ t: START + d * 864e5, top: top.filter(x => x.gain > 1e-9).slice(0, Math.max(3, first.length)), first });
  }
  return { days, log, wins };
}
// The luck bar: as many random bots as there are real ones. A real method should beat the luckiest.
function luck(market, [a, z], fee, cs = COINS) {
  if (z <= a) return STAKE;
  let best = 0;
  for (let k = 0; k < BOTS.length; k++) {
    const len = 6 + Math.floor(noise(k + 5e5) * 150);
    best = Math.max(best, cs.reduce((x, c, j) => x + account(market[c], arr(market[c].n, i => noise(Math.floor(i / len) * 977 + k * 13007 + j * 101) < .5 ? 0 : 1), c, a, z, fee).net, 0) / cs.length);
  }
  return best;
}
