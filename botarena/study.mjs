// Prints the scoreboard as text from fresh prices: node study.mjs [fomo|major|none]
import e from "./engine.mjs";
import { candles } from "./prices.mjs";
const fee = process.argv[2] || "fomo", raw = Object.fromEntries(e.COINS.map(c => [c, candles(c, e.START - 830 * 864e5)]));
const m = e.align(raw), get = e.signals(m), W = e.windows(m.BTC.t);
const res = (id, w) => e.pool(e.COINS.map(c => e.account(m[c], get(id, c), c, ...W[w], fee, id === "dca")));
const bar = { past: e.luck(m, W.past, fee), recent: e.luck(m, W.recent, fee) }, $ = x => "$" + x.toFixed(2).padStart(6);
console.log(new Date().toISOString(), "fees:", fee, "| from", new Date(m.BTC.t[W.past[0]]).toISOString(), "| luckiest random bot", $(bar.past), $(bar.recent));
const rows = e.BOTS.map(b => ({ b, p: res(b.id, "past"), r: res(b.id, "recent"), l: W.live[1] > W.live[0] ? res(b.id, "live") : null }));
rows.sort((x, y) => y.p.net * y.r.net - x.p.net * x.r.net);
for (const { b, p, r, l } of rows) console.log(b.name.padEnd(19), "past", $(p.net), `${p.up}/8 coins up`, `${p.done} trades`.padStart(11), " recent", $(r.net), `${r.up}/8`, ` live ${l ? $(l.net) + ` ${l.done} trades` : "not started"}`);
