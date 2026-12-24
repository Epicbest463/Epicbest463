// Runs the experiments behind the "Other experiments" numbers on 24 past rounds and writes notes.json: node notes.mjs
import { writeFileSync } from "node:fs";
import e from "./engine.mjs";
import { allCandles } from "./prices.mjs";
const m = e.align(await allCandles(e.COINS, e.START - 830 * 864e5)), sig = e.signals100(m, e.signals(m)), s = e.windows(m.BTC.t).live[0], mood = e.moods(m), avg = a => a.reduce((x, y) => x + y, 0) / a.length;
const all = g => { const M = {}; return Array.from({ length: 24 }, (_, k) => e.wallet(m, c => M[c] ||= g(c), s - (k + 1) * 180, s - k * 180).net); };
const ids = e.HUNDRED.filter(b => b.id !== "dca").map(b => b.id), solo = Object.fromEntries(ids.map(id => [id, all(c => sig(id, c))]));
const out = { to: e.START, calm: 0, wild: 0, of: ids.length, teams: [], bets: [] };
for (const id of ids) {
  const [c, w] = [0, 1].map(k => avg(all(x => e.gated(sig(id, x), mood.wild, k))));
  if (c > w + .5) out.calm++; else if (w > c + .5) out.wild++;
}
let r = 5; const rnd = () => (r = r * 48271 % 2147483647) / 2147483647, N = 150;
for (const need of [2, 3, 4]) {
  let team = 0, one = 0, mid = 0, top = 0;
  for (let q = 0; q < N; q++) {
    const t = []; while (t.length < 4) { const x = ids[Math.floor(rnd() * ids.length)]; if (!t.includes(x)) t.push(x); }
    const v = avg(all(c => e.voted(t.map(x => sig(x, c)), need))), a = t.map(x => avg(solo[x]));
    team += v / N; one += avg(a) / N; if (v > avg(a)) mid++; if (v > Math.max(...a)) top++;
  }
  out.teams.push({ need, team: +team.toFixed(2), solo: +one.toFixed(2), mid, top, of: N });
}
for (const z of [1, .5, .25]) {
  const v = ids.map(id => all(c => sig(id, c).map(x => x * z))), f = v.flat();
  out.bets.push({ z, avg: +avg(f).toFixed(2), up: +(f.filter(x => x > 100).length / f.length * 100).toFixed(1), bad: +(f.filter(x => x < 80).length / f.length * 100).toFixed(1), over: v.filter(x => avg(x) > 100).length });
}
// The newer 12 rounds only: the fair test for the Team of Four, Calm Bot and Wild Bot
const T = all(c => e.voted(e.TEAM.map(x => sig(x, c)), 3)), mk = (id, k) => avg(all(c => e.gated(sig(id, c), mood.wild, k)).slice(0, 12));
out.four = { members: e.TEAM.map(x => +avg(solo[x].slice(0, 12)).toFixed(2)), team: +avg(T.slice(0, 12)).toFixed(2) };
out.moodNew = [mk(e.CALM, 0), mk(e.WILD, 1)].map(x => +x.toFixed(2));
writeFileSync(new URL("notes.json", import.meta.url), JSON.stringify(out));
console.log(JSON.stringify(out));
