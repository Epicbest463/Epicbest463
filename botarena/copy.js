// ---------- the Copy Test: does copying the best public traders work? ----------
// Rules fixed on December 26 2026, before any result. Never change them while the test runs. Fake money only.
// Every trader gets their own copier with a fake $100. The copier sees a trade 1 to 2 minutes late, keeps the same share of its money
// in a coin as the trader has, never borrows past 3 times its money, and can't place an order under $10 (the exchange's own minimum).
const COPY = { days: 56, n: 20, stake: 100, lev: 3, min: 10, fee: .00045, slip: { BTC: .0002, ETH: .0002, SOL: .0002 }, slipElse: .001, dead: .025 };
const copyCost = c => COPY.fee + (COPY.slip[c] ?? COPY.slipElse), copyNew = () => ({ cash: COPY.stake, pos: {}, n: 0, fees: 0, fund: 0, bust: 0, last: [] });
const copyEq = S => S.cash + Object.values(S.pos).reduce((x, h) => x + h.q * h.p, 0), copyNet = S => S.bust ? 0 : Math.max(0, copyEq(S) - Object.entries(S.pos).reduce((x, [c, h]) => x + Math.abs(h.q * h.p) * copyCost(c), 0));
function copyDead(S, t) { const big = Object.values(S.pos).reduce((x, h) => x + Math.abs(h.q * h.p), 0); if (big && copyEq(S) <= big * COPY.dead) { S.bust = t; S.cash = 0; S.pos = {}; } }
// e = { t, c, px, pre, post, av }: the trader went from pre to post coins with av dollars in the account; px is the price the copier gets
function copyFill(S, e) {
  if (S.bust || !(e.av > 0) || !(e.px > 0)) return; const h = S.pos[e.c] || { q: 0, k: 0, p: e.px }; h.p = e.px; if (S.pos[e.c]) copyDead(S, e.t); if (S.bust) return;
  const eq = copyEq(S), add = e.pre * e.post < 0 || Math.abs(e.post) > Math.abs(e.pre); let to;
  if (add) {
    const rest = Object.entries(S.pos).reduce((x, [c, o]) => c === e.c ? x : x + Math.abs(o.q * o.p), 0), room = Math.max(0, COPY.lev * eq - rest) / e.px;
    to = e.post / e.av * eq; if (Math.abs(to) > room) to = Math.sign(to) * room;
  } else { to = h.k * e.post; if (Math.abs(to) > Math.abs(h.q)) to = h.q; }   // the trader sold some: sell the same share
  const d = to - h.q, usd = Math.abs(d * e.px); if (!usd || usd < COPY.min && to) return;
  const f = usd * copyCost(e.c); S.cash -= d * e.px + f; S.fees += f; S.n++; S.last = [{ t: e.t, c: e.c, buy: d > 0 ? 1 : 0, usd: Math.round(usd * 100) / 100, px: e.px }, ...S.last].slice(0, 5);
  if (to) S.pos[e.c] = { q: to, k: add ? to / e.post : h.k, p: e.px }; else delete S.pos[e.c]; copyDead(S, e.t);
}
// Once an hour: new prices, and the fee that people who bet up or down pay each other
function copyHour(S, t, px, rate) { if (S.bust) return; for (const [c, h] of Object.entries(S.pos)) { if (px[c] > 0) h.p = px[c]; const f = h.q * h.p * (rate[c] || 0); S.cash -= f; S.fund += f; } copyDead(S, t); }
// Repeatable random numbers, so anyone who reruns this gets the same answer
const copyRand = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
// How often a random split of the same 40 results gives a gap this big
function copyLuck(a, b, n = 4000) { const all = [...a, ...b], gap = meanOf(a) - meanOf(b), r = copyRand(77); let k = 0; for (let i = 0; i < n; i++) { const x = [...all]; for (let j = x.length - 1; j > 0; j--) { const q = Math.floor(r() * (j + 1)); [x[j], x[q]] = [x[q], x[j]]; } if (meanOf(x.slice(0, a.length)) - meanOf(x.slice(a.length)) >= gap - 1e-12) k++; } return (k + 1) / (n + 1); }
function copyStats(D) {
  const g = k => D.who.filter(w => w.g === k).map(w => copyNet(w.S)), top = g("top"), any = g("any"), day = Math.min(COPY.days, Math.floor((D.at - D.from) / 864e5) + 1), done = D.at >= D.from + COPY.days * 864e5, mid = x => { const s = [...x].sort((p, q) => p - q), h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; }, sum = x => ({ avg: meanOf(x), mid: mid(x), up: x.filter(v => v > COPY.stake).length, n: x.length });
  const p = copyLuck(top, any), T = sum(top), A = sum(any), c = copyCost("BTC");
  return { top: T, any: A, hold: COPY.stake * (1 - c) * (1 - c) * D.btc[1] / D.btc[0], day, done, p, verdict: !done ? "Too early" : T.avg <= COPY.stake ? "Lost money" : p < .05 ? "Worth watching" : "Could be luck" };
}
