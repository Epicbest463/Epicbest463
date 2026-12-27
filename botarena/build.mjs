// Downloads fresh prices and packs everything into one file you can open anywhere: node build.mjs
import { existsSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import e from "./engine.mjs";
import { allCandles } from "./prices.mjs";
import { quality } from "./quality.mjs";
import * as fac from "./factory-core.mjs";
const read = f => readFileSync(new URL(f, import.meta.url), "utf8"), H4 = 4 * 3600e3;
const raw = await allCandles(e.COINS, e.START - 830 * 864e5), m = e.align(raw), { t, n } = m.BTC, checked = await quality(raw, read);
if (t.at(-1) - t[0] !== (n - 1) * H4) throw new Error("Candles are missing, so the saved prices would be out of step");
const f = new Float32Array(e.COINS.length * 5 * n);
e.COINS.forEach((c, j) => [..."ohlcv"].forEach((k, q) => f.set(m[c][k], (j * 5 + q) * n)));
// The lab finalists' live test: every trade they would have made on the 100 coins since RACE_FROM, replayed from real prices.
const lab = JSON.parse(read("lab.json")), since = e.RACE_FROM - 200 * 864e5, wide = {};
for (let i = 0; i < 100; i += 25) Object.assign(wide, await allCandles(e.COINS100.slice(i, i + 25), since));
const wt = t.filter(x => x >= since), on = rows => { const q = new Map(rows.map(r => [r[0], r])), b = { n: wt.length, t: wt }; let prev = rows[0][4]; for (const k of "ohlcv") b[k] = new Float64Array(b.n); wt.forEach((x, i) => { const r = q.get(x) || [x, prev, prev, prev, prev, 0]; b.o[i] = r[1]; b.h[i] = r[2]; b.l[i] = r[3]; b.c[i] = r[4]; b.v[i] = r[5]; prev = r[4]; }); return b; };
const W = Object.fromEntries(e.COINS100.filter(c => wide[c]?.length > 400).map(c => [c, on(wide[c])])), mood = e.moods(W), a0 = wt.findIndex(x => x >= e.RACE_FROM);
const racers = [...lab.final, ...e.CRASH_LIVE];
lab.live = { at: Date.now(), t: racers.map(s => a0 < 0 ? [] : Object.keys(W).flatMap(c => e.labTrades(s, W[c], W.BTC, mood, c, a0, wt.length)).sort((x, y) => y.t - x.t)) };
for (const [i, s] of racers.entries()) { const T = lab.live.t[i], d = T.filter(x => !x.open); console.log(`LAB ${s.name}: ${d.length} of 30 live trades finished, ${T.length - d.length} open, average per $100 trade ${d.length ? (d.reduce((x, y) => x + y.pl, 0) / d.length).toFixed(2) : "none yet"}`); }
// The Idea Factory's sparks: the trades each one made on new prices since the day it was invented.
const factory = JSON.parse(read("factory.json")), wm = fac.marketOf(Object.values(W).map(b => [b, 0]), wt);
for (const q of factory.ideas) { if (q.res.level) { const T = fac.liveTrades(q, W, wm, 0); q.live = { ...fac.liveState(T), t: T.slice(0, 8) }; console.log(`SPARK ${q.name} (${fac.LEVEL[q.res.level]}): ${q.live.done} of ${fac.LIVE_NEED} live trades finished, ${q.live.open} open, average ${q.live.avg ?? "none yet"} with FOMO fees, ${q.live.ex ?? "none yet"} with cheap fees | ${q.live.state}`); } delete q.enter; }
// Read the prices back exactly as the page will, then do the slow sums here once.
const jobs = Object.fromEntries(readdirSync(new URL("jobs/", import.meta.url)).filter(f => f.endsWith(".json")).map(f => [f.slice(0, -5), JSON.parse(read("jobs/" + f))]));
const back = Object.fromEntries(e.COINS.map((c, j) => [c, { n, t, ...Object.fromEntries([..."ohlcv"].map((k, q) => [k, Float64Array.from(f.subarray((j * 5 + q) * n, (j * 5 + q + 1) * n))])) }])), pre = e.summarize(back, lab);
const icons = Object.entries(JSON.parse(read("icons.json"))).map(([k, v]) => `<symbol id="i-${k}" viewBox="0 0 24 24">${v}</symbol>`).join("\n");
writeFileSync(new URL("index.html", import.meta.url), read("page.html").replace("<!--ICONS-->", () => `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${icons}</svg>`).replace("//ENGINE", () => read("engine.js") + read("hundred.js") + read("lab.js") + read("month.js") + read("duel.js") + read("memes.js") + read("memesafe.js") + read("sim.js") + read("evaluate.js") + read("ideas.js") + read("ask.js") + read("coins.js") + read("copy.js") + read("market.js") + read("profile.js") + read("summary.js") + read("practice.js") + read("lessons.js"))
  .replace("//DATA", () => `const DATA = { at: ${Date.now()}, t0: ${t[0]}, n: ${n}, b64: "${Buffer.from(f.buffer).toString("base64")}" };\nconst THOUSAND = ${read("thousand.json")};\nconst MEMES = ${read("memes.json").replace(/</g, "\\u003c")};\nconst LAB = ${JSON.stringify(lab)};\nconst CRASH = ${read("crash.json")};\nconst HOURS = ${read("hours.json")};\nconst COSTS = ${read("costs.json")};\nconst JOURNAL = ${read("journal.json").replace(/</g, "\\u003c")};\nconst COPIED = ${read("copy.json").replace(/</g, "\\u003c")};\nconst FACTORY = ${JSON.stringify(factory).replace(/</g, "\\u003c")};\nconst CHECKED = ${JSON.stringify(checked)};\nconst PRE = ${JSON.stringify(pre)};\nconst JOBS = ${JSON.stringify(jobs).replace(/</g, "\\u003c")};\nconst MARKET = ${existsSync(new URL("market.json", import.meta.url)) ? read("market.json").replace(/</g, "\\u003c") : "null"};\nconst NOTES = ${read("notes.json")};`));
console.log("index.html built with prices up to", new Date(t.at(-1)).toISOString());
