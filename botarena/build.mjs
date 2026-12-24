// Downloads fresh prices and packs everything into one file you can open anywhere: node build.mjs
import { readFileSync, writeFileSync } from "node:fs";
import e from "./engine.mjs";
import { allCandles } from "./prices.mjs";
const read = f => readFileSync(new URL(f, import.meta.url), "utf8"), H4 = 4 * 3600e3;
const m = e.align(await allCandles(e.COINS, e.START - 830 * 864e5)), { t, n } = m.BTC;
if (t.at(-1) - t[0] !== (n - 1) * H4) throw new Error("Candles are missing, so the saved prices would be out of step");
const f = new Float32Array(e.COINS.length * 5 * n);
e.COINS.forEach((c, j) => [..."ohlcv"].forEach((k, q) => f.set(m[c][k], (j * 5 + q) * n)));
const now = Date.now(), daily = e.fullDays(now) ? await e.daily100(await allCandles(e.COINS100, e.DAILY_FROM), now) : { days: 0 };
const icons = Object.entries(JSON.parse(read("icons.json"))).map(([k, v]) => `<symbol id="i-${k}" viewBox="0 0 24 24">${v}</symbol>`).join("\n");
writeFileSync(new URL("index.html", import.meta.url), read("page.html").replace("<!--ICONS-->", () => `<svg width="0" height="0" style="position:absolute" aria-hidden="true">${icons}</svg>`).replace("//ENGINE", () => read("engine.js") + read("hundred.js") + read("grand.js") + read("daily.js") + read("month.js") + read("memes.js") + read("lessons.js"))
  .replace("//DATA", () => `const DATA = { at: ${Date.now()}, t0: ${t[0]}, n: ${n}, b64: "${Buffer.from(f.buffer).toString("base64")}" };\nconst THOUSAND = ${read("thousand.json")};\nconst MEMES = ${read("memes.json").replace(/</g, "\\u003c")};\nconst DAILY = ${JSON.stringify(daily, (k, v) => typeof v === "number" ? +v.toFixed(4) : v)};`));
console.log("index.html built with prices up to", new Date(t.at(-1)).toISOString());
