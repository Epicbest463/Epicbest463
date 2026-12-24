// Prints the scoreboard as text from fresh prices: node study.mjs [fomo|major|none]
import { readFileSync } from "node:fs";
import e from "./engine.mjs";
import { allCandles } from "./prices.mjs";
const fee = process.argv[2] || "fomo", raw = await allCandles(e.COINS, e.START - 830 * 864e5);
const m = e.align(raw), get = e.signals(m), W = e.windows(m.BTC.t);
const res = (id, w) => e.pool(e.COINS.map(c => e.account(m[c], get(id, c), c, ...W[w], fee, id === "dca")));
const bar = { past: e.luck(m, W.past, fee), recent: e.luck(m, W.recent, fee) }, $ = x => "$" + x.toFixed(2).padStart(6);
console.log(new Date().toISOString(), "fees:", fee, "| from", new Date(m.BTC.t[W.past[0]]).toISOString(), "| luckiest random bot", $(bar.past), $(bar.recent));
const rows = e.BOTS.map(b => ({ b, p: res(b.id, "past"), r: res(b.id, "recent"), l: W.live[1] > W.live[0] ? res(b.id, "live") : null }));
rows.sort((x, y) => y.p.net * y.r.net - x.p.net * x.r.net);
for (const { b, p, r, l } of rows) console.log(b.name.padEnd(19), "past", $(p.net), `${p.up}/8 coins up`, `${p.done} trades`.padStart(11), " recent", $(r.net), `${r.up}/8`, ` live ${l ? $(l.net) + ` ${l.done} trades` : "not started"}`);
if (W.live[1] > W.live[0]) {
  const name = id => e.BOTS.find(b => b.id === id).name, d = e.podium(Object.fromEntries(rows.filter(x => x.b.family !== "Yardsticks").map(x => [x.b.id, x.l.curve])), W.live[1] - W.live[0], Date.now());
  console.log("\nDAILY WINNERS (biggest gain that UTC day)");
  for (const x of d.log) console.log(new Date(x.t).toISOString().slice(0, 10), x.top.map(t => `${name(t.id)} +${(t.gain * 100).toFixed(2)}%`).join(", ") || "nobody made money");
  console.log("MOST 1ST PLACES:", Object.entries(d.wins).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${name(id)} ${n}`).join(", ") || "none yet");
}
if (e.fullDays(Date.now())) {
  const D = await e.daily100(await allCandles(e.COINS100, e.DAILY_FROM), Date.now()), name = id => id === "hold" ? "Just Hold" : e.HUNDRED.find(b => b.id === id).name, sum = a => a.reduce((x, y) => x + y, 0), ids = Object.keys(D.res).filter(id => e.HUNDRED.some(b => b.id === id)), d = D.days - 1;
  const last = id => `${name(id)} ${D.res[id].won[d]}/100 coins up, ${D.res[id].sat[d]} no change, ${D.res[id].gain[d].toFixed(2)} avg`, all = id => `${name(id)} ${sum(D.res[id].won)}/${D.days * 100}, ${sum(D.res[id].gain).toFixed(2)} avg total`;
  console.log(`\nDAILY 100 (100 coins, new prices), day ${D.days}: ${ids.sort((a, b) => D.res[b].won[d] - D.res[a].won[d] || D.res[b].gain[d] - D.res[a].gain[d]).slice(0, 5).map(last).join("; ")} | ${last("hold")}`);
  if (D.days >= 7) { const T = JSON.parse(readFileSync(new URL("./thousand.json", import.meta.url))), w = e.weekly(D, e.HUNDRED.map(b => ({ b, avg: 0 })))[0]; console.log(`THE 1,000 TEST, week ${w.week} five: ${w.picks.map(p => `${name(p.id)} (live ${p.gain.toFixed(2)}, 1,000 tests ${T.res[p.id].avg.toFixed(2)} avg, ${T.res[p.id].won} won)`).join("; ")} | ${e.GRAND.map(g => `${g.name} live ${sum(D.res[g.id].gain).toFixed(2)}`).join("; ")}`); }
  console.log(`DAILY 100, all days: ${ids.sort((a, b) => sum(D.res[b].won) - sum(D.res[a].won)).slice(0, 5).map(all).join("; ")} | most money: ${ids.sort((a, b) => sum(D.res[b].gain) - sum(D.res[a].gain)).slice(0, 3).map(all).join("; ")} | ${all("hold")}`);
}
const h = e.hundred(m, get, fee), line = r => `${r.b.name} (${r.won}/100 tests, ${r.avg.toFixed(2)} avg, live $${r.live.toFixed(2)})`;
console.log(`\nTHE 100 TEST ($100 each): best past ${[...h.rows].sort((a, b) => b.won - a.won).slice(0, 5).map(line).join("; ")} | luckiest random ${h.luck}/100 | Just Hold ${line(h.hold)} | made money on average: ${h.rows.filter(r => r.avg > 0).map(line).join("; ") || "none"}`);
if (h.began) console.log("THE 100 TEST LIVE, top 5:", [...h.rows].sort((a, b) => b.live - a.live).slice(0, 5).map(line).join("; "), "| above $100:", h.rows.filter(r => r.live > 100).length, "of 100");

const R = e.races(m, get), rl = R.live[0], F = e.raceForm(R.past), pot = x => `${x.b.name} $${x.net.toFixed(2)} (${x.trail.map(t => `${t.c} $${t.from.toFixed(0)}>$${t.to.toFixed(0)}`).join(", ") || "no finished trades"}${x.open ? `, holds ${x.open.c}` : ""})`;
console.log(`\n30-DAY RACE (one $100 pot, all of it traded again): ${rl ? `live round ${rl.r}, day ${Math.min(30, Math.ceil((rl.z - rl.a) / 6))} of 30: ${rl.rows.slice(0, 3).map(pot).join("; ")} | above $100: ${rl.rows.filter(x => x.net > 100).length} of 100 | Just Hold $${rl.hold.net.toFixed(2)} | luckiest random $${rl.luck.toFixed(2)}` : `first live round starts ${new Date(e.RACE_FROM).toISOString()}`}`);
console.log(`30-DAY RACE, past winners the month after: ${F.next.filter(x => x.then > 100).length} of ${F.next.length} made money`);
