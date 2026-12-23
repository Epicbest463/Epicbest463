// Gives every bot the same 100 tests: one coin for one 30-day stretch, no overlap within a coin.
// 50 tests are from the older half of the data and 50 from the newer half.
// Usage: node research/hundred-tests.mjs <folder with raw-COIN.json 4h candles>
import e from "../botarena/engine.mjs"; import { readFileSync } from "node:fs";
const raw = Object.fromEntries(e.COINS.map(c => [c, JSON.parse(readFileSync(`${process.argv[2]}/raw-${c}.json`))])), m = e.align(raw), get = e.signals(m), W = e.windows(m.BTC.t);
let seed = 7; const rnd = () => (seed = seed * 48271 % 2147483647) / 2147483647, shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const starts = []; for (let i = 600; i + 180 <= W.recent[1]; i += 180) starts.push(i);
const mid = Math.floor(starts.length / 2), pick = l => shuffle(l.flatMap(s => e.COINS.map(c => [c, s]))).slice(0, 50), tests = [...pick(starts.slice(0, mid)), ...pick(starts.slice(mid))];
const day = i => new Date(m.BTC.t[i]).toISOString().slice(0, 10); console.log(`${starts.length} months from ${day(600)}; halves split at ${day(starts[mid])}`);
const run = (sigOf, fee, drip) => { const r = tests.map(([c, s]) => e.account(m[c], sigOf(c), c, s, s + 180, fee, drip).net - 50), up = a => a.filter(x => x > 1e-9).length; return { up: up(r), flat: r.filter(x => Math.abs(x) < 1e-9).length, old: up(r.slice(0, 50)), new: up(r.slice(50)), avg: r.reduce((a, b) => a + b) / 100, r }; };
const bots = e.BOTS.filter(b => b.family !== "Yardsticks");
const monkeys = Array.from({ length: 100 }, (_, k) => { const len = 6 + Math.floor(rnd() * 150), sig = Object.fromEntries(e.COINS.map(c => { let v = 0; return [c, Float64Array.from({ length: m[c].n }, (_, i) => { if (i % len === 0) v = rnd() < .5 ? 0 : 1; return v; })]; })); return { name: `random ${k}`, sig }; });
for (const fee of ["fomo", "major", "none"]) {
  const a = bots.map(b => ({ name: b.name, ...run(c => get(b.id, c), fee, b.id === "dca") })).sort((x, y) => y.up - x.up), z = monkeys.map(k => run(c => k.sig[c], fee)).sort((x, y) => y.up - x.up), hold = run(c => get("hold", c), fee);
  console.log(`\n== fee ${fee}: hold ${hold.up}/100 (avg ${hold.avg.toFixed(2)}) | best random ${z[0].up}, typical random ${z[50].up} | bots at 80+: ${a.filter(x => x.up >= 80).length}, at 50+: ${a.filter(x => x.up >= 50).length} | avg profit > 0: ${a.filter(x => x.avg > 0).length} of ${a.length}`);
  for (const x of a.slice(0, 7)) console.log(`${x.name}: ${x.up}/100 up, ${x.flat} no trade, avg ${x.avg.toFixed(2)} | older ${x.old}/50 newer ${x.new}/50`);
  const best = [...a].sort((x, y) => y.avg - x.avg).slice(0, 4); console.log("best avg:", best.map(x => `${x.name} ${x.avg.toFixed(2)} (${x.up} up, ${x.flat} flat)`).join("; "));
  const top = [...a].sort((x, y) => y.old - x.old).slice(0, 5); console.log("top 5 in older half -> newer half:", top.map(x => `${x.name} ${x.old}->${x.new}`).join("; "));
  const cc = a.find(x => x.name === "Crash Catcher"), md = a.find(x => x.name === "Double Down"); console.log("crash", cc.up, cc.flat, cc.avg.toFixed(2), "| double down", md?.up, md?.avg.toFixed(2), md && Math.min(...md.r).toFixed(2));
}
