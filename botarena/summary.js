// Everything the pages show that only depends on saved prices. build.mjs works it out once, so a phone does not have to.
// The numbers come from the same functions as before: this file adds no rules of its own.
// The 30-Day Race, but a past round is only worked out when somebody opens it. Same results as races().
function lazyRaces(market, sig, live) {
  const s = windows(market.BTC.t).live[0], n = market.BTC.n, first = s + 6;
  const past = Array.from({ length: RACE_ROUNDS }, (_, k) => { let r; const a = s - (k + 1) * MONTH, z = s - k * MONTH, full = () => r ||= raceRound(market, sig, a, z); return { a, z, get known() { return !!r; }, get rows() { return full().rows; }, get hold() { return full().hold; }, get luck() { return full().luck; } }; });
  if (!live) { live = []; for (let a = first, r = 1; a < n; a += MONTH, r++) live.unshift({ r, ...raceRound(market, sig, a, Math.min(n, a + MONTH)) }); }
  return { past, live };
}
// One bot's pot in one round, without working out the other 99.
function onePot(market, sigOf, b, x) { return { b, ...wallet(market, c => sigOf(b.id, c), x.a, x.z, "fomo", b.id === "dca") }; }
const eightOf = (market, sig, W, id, w, fee, stake) => COINS.map(c => account(market[c], sig(id, c), c, ...W[w], fee, id === "dca", stake));
const liveNet = (market, sig, W, id) => W.live[1] > W.live[0] ? eightOf(market, sig, W, id, "live", "fomo", 100).reduce((s, a) => s + a.net, 0) / 8 : 100;
const poolOf = (market, sig, W, id, w) => { const { curve, ...r } = pool(eightOf(market, sig, W, id, w, "fomo")); return r; };
// Finished trades over the last 6 months before live practice: $100 on each of the 8 coins, small-trade fees
function habitsOf(market, sig, W, id) {
  const sum = a => a.reduce((x, y) => x + y, 0), A = eightOf(market, sig, W, id, "recent", "fomo", 100), T = A.flatMap(a => a.trips), hrs = T.map(x => (x[1] - x[0]) * 4).sort((a, b) => a - b), win = T.filter(x => x[2] > 0), lose = T.filter(x => x[2] <= 0), avg = l => l.length ? sum(l.map(x => x[2])) / l.length : 0, aw = avg(win), al = -avg(lose);
  return { n: T.length, won: win.length, hold: hrs.length ? hrs[hrs.length >> 1] : null, aw, al, need: win.length && lose.length ? al / (aw + al) : null, net: sum(A.map(a => a.net)) / 8, raw: sum(eightOf(market, sig, W, id, "recent", "none", 100).map(a => a.net)) / 8 };
}
function summarize(market, lab) {
  const get = signals(market), sig = signals100(market, get), W = windows(market.BTC.t), R = races(market, get), gang = challengers(lab), mood = moods(market), gs = challengerSignals(market, sig, mood, gang), by = (l, f) => Object.fromEntries(l.map(b => [b.id, f(b.id)]));
  const small = v => v.map(x => +x.toFixed(4)), slim = ({ b, ...q }) => ({ id: b.id, ...q, curve: small(q.curve) }), show = R.live.length ? R.live : [R.past[0]];
  const pots = Object.fromEntries(gang.map(b => [b.id, R.past.map(x => onePot(market, gs, b, x))])), f = raceForm(R.past);
  return {
    n: market.BTC.n, live: R.live.length,
    res: by(BOTS, id => Object.fromEntries(["past", "recent", "live"].map(w => [w, poolOf(market, sig, W, id, w)]))),
    bar: { past: luck(market, W.past, "fomo", COINS), recent: luck(market, W.recent, "fomo", COINS) },
    now: by(HUNDRED, id => liveNet(market, sig, W, id)), habits: by(HUNDRED, id => habitsOf(market, sig, W, id)), wild: Array.from(mood.wild).join(""), swing: mood.swing.at(-1), mid: mood.mid.at(-1),
    risk: { ...by(HUNDRED, id => risk(R.past.map(r => r.rows.find(q => q.b.id === id)))), ...by(gang, id => risk(pots[id])) },
    form: { ...f, bots: f.bots.map(({ b, ...q }) => ({ id: b.id, ...q })), next: f.next.map(q => ({ id: q.b.id, won: q.won, then: q.then })) },
    rounds: show.map(x => ({ r: x.r, a: x.a, z: x.z, luck: x.luck, hold: { net: x.hold.net, curve: small(x.hold.curve) }, rows: [...x.rows, ...gang.map(b => onePot(market, gs, b, x))].map(slim) })),
  };
}
// Turns the saved rounds back into what raceRound() returns, with the challengers beside the 100.
function openRounds(pre, bot, special) {
  return pre.rounds.map(x => { const full = x.rows.map(({ id, ...q }) => ({ b: bot(id), ...q })); return { ...x, rows: full.filter(q => !special(q.b.id)), more: Object.fromEntries(full.filter(q => special(q.b.id)).map(q => [q.b.id, q])) }; });
}
