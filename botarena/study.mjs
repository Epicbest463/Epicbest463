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
}
const R = e.races(m, get), rl = R.live[0], F = e.raceForm(R.past), pot = x => `${x.b.name} $${x.net.toFixed(2)} (${x.trail.map(t => `${t.c} $${t.from.toFixed(0)}>$${t.to.toFixed(0)}`).join(", ") || "no finished trades"}${x.open ? `, holds ${x.open.c}` : ""})`;
console.log(`\n30-DAY RACE (one $100 pot, all of it traded again): ${rl ? `live round ${rl.r}, day ${Math.min(30, Math.ceil((rl.z - rl.a) / 6))} of 30: ${rl.rows.slice(0, 3).map(pot).join("; ")} | above $100: ${rl.rows.filter(x => x.net > 100).length} of 100 | Just Hold $${rl.hold.net.toFixed(2)} | luckiest random $${rl.luck.toFixed(2)}` : `first live round starts ${new Date(e.RACE_FROM).toISOString()}`}`);
console.log(`30-DAY RACE, past winners the month after: ${F.next.filter(x => x.then > 100).length} of ${F.next.length} made money`);
const S100 = e.signals100(m, get), mood = e.moods(m), L = e.challengers(JSON.parse(readFileSync(new URL("lab.json", import.meta.url), "utf8"))), cs = e.challengerSignals(m, S100, mood, L);
console.log("\nCHALLENGERS (one $100 pot in the race round):", rl ? L.map(b => { const w = e.wallet(m, c => cs(b.id, c), rl.a, rl.z); return `${b.name} $${w.net.toFixed(2)} after ${w.trail.length} trades`; }).join(", ") : "start with the first live round", "| the market is", mood.wild.at(-1) ? "WILD" : "CALM");
if (rl) for (const z of [.5, .25]) { const x = e.raceRound(m, (id, c) => id === "hold" ? S100(id, c) : S100(id, c).map(v => v * z), rl.a, rl.z, z), mean = l => (l.reduce((p, q) => p + q.net, 0) / 100).toFixed(2); console.log(`BET SIZE ${z * 100}% of the pot: average $${mean(x.rows)}, all in: $${mean(rl.rows)}`); }
