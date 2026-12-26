// Test an idea: builds a rule out of the Bot Lab's parts, tests it on the 8 coins, and tries to prove it was only luck.
// idea = { entry, filter, stop, take, max, fee }. Nothing here can change a live bot.
const IDEA_FEE = { fomo: ["FOMO app fees", FEES.fomo], ex: ["Exchange, 0.1% each way", n => n * .001], none: ["No costs", () => 0] }, shiftsFor = tries => Math.min(3000, Math.max(300, 30 * tries)), IDEA_MIN = 30;
const ideaKey = s => JSON.stringify([s.entry, s.filter, s.stop, s.take, s.max, s.fee]);
function ideaSignals(s, market, mood) { return COINS.map(c => { const E = labEntry(s.entry, market[c]), f = labFilter(s.filter, market[c], market.BTC, mood); return arr(E.length, i => E[i] && (!f || f[i]) ? 1 : 0); }); }
const ideaCosts = s => COINS.map(c => makeCosts(IDEA_FEE[s.fee][1], s.fee === "none" ? 0 : slip(c)));
// every trade from candle a up to z, oldest first. shift moves all signals by the same number of candles, wrapping around.
function ideaTrades(s, market, on, a, z, shift = 0, keep = "sell") {
  const C = ideaCosts(s), L = z - a;
  return COINS.flatMap((c, k) => simTrades(market[c], i => on[k][shift ? a + (i - a + shift) % L : i], s, { a, z, C: C[k], keep }).map(t => ({ c, i: t.i, x: t.out, buy: t.buy, sell: t.sell, pl: t.pl, why: t.why, open: t.open }))).sort((p, q) => p.i - q.i);
}
// tries = how many different ideas were tested so far, this one included. The more tries, the harder it gets to pass.
function testIdea(s, market, mood, a, z, tries) {
  const on = ideaSignals(s, market, mood), T = ideaTrades(s, market, on, a, z), cut = a + Math.round((z - a) * 2 / 3), N = shiftsFor(tries), avg = l => l.length ? meanOf(l.map(t => t.pl)) : null, mine = avg(T), L = z - a;
  // Luck: the same signals, moved to other moments. All coins move together, because real signals come in groups too.
  let beat = 0, sum = 0, runs = 0; if (T.length) for (let k = 0; k < N; k++) { const v = avg(ideaTrades(s, market, on, a, z, 42 + Math.floor(noise(k * 7919 + 13) * (L - 84)))); if (v === null) continue; runs++; sum += v; if (v >= mine) beat++; }
  const w = T.filter(t => t.pl > 0), won = w.reduce((x, t) => x + t.pl, 0), lost = T.filter(t => t.pl <= 0).reduce((x, t) => x - t.pl, 0), early = T.filter(t => t.i < cut), late = T.filter(t => t.i >= cut);
  const r = { n: T.length, avg: mine, win: T.length ? w.length / T.length : null, pf: lost ? won / lost : null, worst: T.length ? Math.min(...T.map(t => t.pl)) : null, early: avg(early), late: avg(late), nEarly: early.length, nLate: late.length, luck: runs ? sum / runs : null, p: runs ? (beat + 1) / (runs + 1) : null, days: new Set(T.map(t => Math.floor(t.i / 6))).size, tries, cut };
  return { ...r, verdict: ideaVerdict(r) };
}
function ideaVerdict(r) {
  if (r.n && r.avg <= 0) return "Losing"; if (r.n < IDEA_MIN) return "Too few trades"; if (!(r.early > 0 && r.late > 0)) return "Worked in one part only";
  return r.p > .05 / r.tries ? "Could be luck" : "Worth watching";
}
// Is this a rule we can test? Saved ideas come back from outside, so they get checked first.
const ideaOk = s => !!s && Array.isArray(s.entry) && LAB_ENTRY.some(e => String(e) === String(s.entry)) && LAB_FILTER.includes(s.filter) && LAB_STOP.includes(s.stop) && LAB_TAKE.includes(s.take) && LAB_MAX.includes(s.max) && Object.hasOwn(IDEA_FEE, s.fee);
const ideaId = s => ideaKey(s).replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");
// Two devices' lists become one. The same idea counts once, from the first time it was tested. Newest first.
function ideaMerge(a, b) { const m = new Map(); for (const x of [...a, ...b]) { if (!ideaOk(x?.s) || !Number.isFinite(x.at)) continue; const k = ideaKey(x.s), o = m.get(k); if (!o || x.at < o.at) m.set(k, o ? { ...x, r: o.r || x.r } : x); } return [...m.values()].sort((x, y) => y.at - x.at); }
