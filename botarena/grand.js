// ---------- Grand Strategy: Claude's best single idea, one entry per version ----------
// Each version is written once, scored once on the 1,000 tests, then judged only on days after its `since` date.
// Never edit an old version. Add a new one with a new id and a `since` that has not happened yet.
const GRAND = [
  { id: "grand1", name: "Grand Strategy 1", family: "Made by Claude", icon: "sparkles", since: START,
    about: "Waits in cash most of the time and only buys in two situations: right after a panic, or in a calm rise while Bitcoin is healthy.",
    why: ["Fees beat most strategies, so it trades rarely.", "Buying after crashes lost the least of the ideas that trade often enough to judge.", "Most coins follow Bitcoin, so it won't chase a rise while Bitcoin is weak.", "Calm rises hurt less than wild ones when they fail."],
    buy: ["After a panic: the coin fell more than 15% in one day within the last 2 days, on more than 2.5 times its normal volume, and a candle has now closed at least 1% up", "Or in a calm rise: Bitcoin is above its 50-day average, the coin closes above its 20-day high and above a rising 200-candle average, and its price swings are calmer than usual"],
    sell: ["Panic buy: up 15%, down 10%, or after 10 days", "Calm rise: 15% below its highest close, or Bitcoin closes 2% below its 50-day average"],
    sig: (b, m) => {
      const r = arr(b.n, i => i ? Math.log(b.c[i] / b.c[i - 1]) : 0), f = sd(r, 30), s = sd(r, 180), fall = lo(roc(b.c, 6), 12), v = sma(b.v, 60), burst = hi(arr(b.n, i => i && v[i - 1] > 0 ? b.v[i] / v[i - 1] : 0), 12);
      const q = m.BTC.c, qa = sma(q, 300), a = sma(b.c, 200), h = hi(b.h, 120); let mode = 0, px = 0, top = 0, at = 0;
      return arr(b.n, i => {
        if (i < 300) return 0; const c = b.c[i];
        if (mode) { top = Math.max(top, c); if (mode === 1 ? c > px * 1.15 || c < px * .9 || i - at >= 60 : c < top * .85 || q[i] < qa[i] * .98) mode = 0; }
        else { mode = fall[i] < -.15 && burst[i] > 2.5 && c > b.o[i] * 1.01 ? 1 : q[i] > qa[i] && c > h[i - 1] && c > a[i] && a[i] > a[i - 30] && f[i] < s[i] ? 2 : 0; if (mode) { px = top = c; at = i; } }
        return mode ? 1 : 0;
      });
    } },
];
