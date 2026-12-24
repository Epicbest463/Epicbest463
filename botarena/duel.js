// Challengers: extra bots that trade the 30-day rounds next to the 100, from RACE_FROM. Never change them after that.
//  - Calm Bot and Wild Bot start trades only in a calm or only in a wild market. Each uses the method that did best at
//    that in the OLDER 12 of the 24 past rounds, so only the newer 12 are a fair test.
//  - Team of Four: the 4 best solo strategies of the older 12 rounds. It holds a coin while at least 3 of them do.
//  - Lab finalists: the winners of lab.mjs.
const CALM = "crown", WILD = "whale", TEAM = ["weekly", "guard", "crash", "miser"], LAB_FROM = RACE_FROM;
const challengers = lab => [
  { id: "calmbot", name: "Calm Bot", icon: "moon", about: "Uses King of the Hill, but only starts trades while the market is calm." },
  { id: "wildbot", name: "Wild Bot", icon: "zap", about: "Uses Whale Spotter, but only starts trades while the market is wild." },
  { id: "team", name: "Team of Four", icon: "users", about: "Four bots share one $100 pot and vote. It holds a coin only while at least 3 of them agree." },
  ...lab.final.map((s, i) => ({ id: "lab" + i, name: s.name, icon: "telescope", about: labText(s), spec: s })),
].map(b => ({ ...b, family: "Made by Claude", special: true }));
// keeps a trade only if it started in the wanted mood, then follows the bot's own exit
function gated(g, wild, m) { const o = new Float64Array(g.length); let on = false; for (let i = 1; i < g.length; i++) { if (!(g[i] > 0)) { on = false; continue; } if (!(g[i - 1] > 0)) on = wild[i] === m; o[i] = on ? g[i] : 0; } return o; }
function voted(S, need) { return Float64Array.from({ length: S[0].length }, (_, i) => S.reduce((a, q) => a + (q[i] > 0 ? 1 : 0), 0) >= need ? 1 : 0); }
function challengerSignals(market, sig, mood, list) {
  const memo = {};
  return (id, c) => memo[id + c] ||= id === "calmbot" ? gated(sig(CALM, c), mood.wild, 0) : id === "wildbot" ? gated(sig(WILD, c), mood.wild, 1) : id === "team" ? voted(TEAM.map(x => sig(x, c)), 3) : labSignal(list.find(b => b.id === id).spec, market[c], market.BTC, mood);
}
// The same race with a smaller bet: size .5 puts half the pot into each trade and keeps the other half as cash.
function sizedRaces(market, get, size, old) {
  const S = signals100(market, get), memo = {}, sig = (id, c) => id === "hold" ? S(id, c) : memo[id + c] ||= S(id, c).map(v => v * size), f = x => ({ ...raceRound(market, sig, x.a, x.z, size), r: x.r });
  return { past: old.past.map(f), live: old.live.map(f) };
}
// How bad it got: the deepest fall inside one round, the worst ending, and the most losing trades in a row (oldest round first).
function risk(rounds) {
  let fall = 0, from = 100, to = 100, run = 0, streak = 0; const low = [];
  for (const r of [...rounds].reverse()) {
    let top = 100, min = 100; for (const v of r.curve) { top = Math.max(top, v); min = Math.min(min, v); if (1 - v / top > fall) { fall = 1 - v / top; from = top; to = v; } } low.push(min);
    for (const t of [...r.trail, ...(r.open ? [{ from: r.open.from, to: r.net }] : [])]) { run = t.to < t.from ? run + 1 : 0; streak = Math.max(streak, run); }
  }
  return { fall, from, to, streak, low, worst: Math.min(...rounds.map(r => r.net)) };
}
