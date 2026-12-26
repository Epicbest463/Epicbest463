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
// One report card per strategy: its 8 accounts of $100 (one per coin) over all the old prices, from the first test to the live start.
function reportCards(market, sig, list = HUNDRED) {
  const W = windows(market.BTC.t), a = W.past[0], z = W.recent[1], cards = Object.fromEntries(list.map(b => { const A = COINS.map(c => account(market[c], sig(b.id, c), c, a, z, "fomo", b.id === "dca", 100)); return [b.id, evaluate(A[0].curve.map((_, i) => meanOf(A.map(q => q.curve[i]))), A.flatMap(q => q.trips.map(t => t[2])))]; }));
  // How far worthless strategies spread by chance alone over this many days. The real spread is much wider, but that comes from
  // fees draining the busy ones, not from luck, and would set the bar unfairly high.
  const bar = luckySharpe(list.length, 1 / Math.sqrt(Object.values(cards)[0].days));
  for (const q of Object.values(cards)) q.chance = chanceReal(q, bar);
  return { from: market.BTC.t[a], to: market.BTC.t[z - 1] + H4, tries: list.length, bar: bar * Math.sqrt(DAYS_YEAR), cards };
}
function summarize(market, lab) {
  const get = signals(market), sig = signals100(market, get), W = windows(market.BTC.t), R = races(market, get), gang = challengers(lab), mood = moods(market), gs = challengerSignals(market, sig, mood, gang), by = (l, f) => Object.fromEntries(l.map(b => [b.id, f(b.id)]));
  const small = v => v.map(x => +x.toFixed(4)), slim = ({ b, ...q }) => ({ id: b.id, ...q, curve: small(q.curve) }), show = R.live.length ? R.live : [R.past[0]];
  const pots = Object.fromEntries(gang.map(b => [b.id, R.past.map(x => onePot(market, gs, b, x))])), f = raceForm(R.past);
  const old = [...R.past].reverse().map(r => Object.fromEntries(r.rows.map(q => [q.b.id, q.net]))), walk = [1, 3, 6, 12].map(back => { const w = walkForward(old, back); return { back, n: w.length, was: meanOf(w.map(x => x.was)), got: meanOf(w.map(x => x.got)), all: meanOf(w.map(x => x.all)), up: w.filter(x => x.got > 100).length }; });
  return {
    cards: reportCards(market, sig), walk, big: cardsOn(market, sig, BIG3), tiny: cardsOn(market, sig, MEME5), hold: exposure(market, sig), fade: by(HUNDRED, id => profileOf(market, sig, id, mood).fade),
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
