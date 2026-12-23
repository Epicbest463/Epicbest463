// Prints the app's scoreboard as text, using the app's own code: node study.mjs
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
const html = readFileSync(new URL("./app.html", import.meta.url), "utf8");
const code = html.match(/<script id="engine">([\s\S]*?)<\/script>/)[1];
// curl, because it honours proxy settings on every Node version
const fetch = async url => {
  const out = execFileSync("curl", ["-sSf", "-m", "30", url], { encoding: "utf8", maxBuffer: 1e8 });
  return { ok: true, json: async () => JSON.parse(out) };
};
export const engine = new Function("fetch", code + "\nreturn { COINS, STRATEGIES, WARMUP, load, trade, study };")(fetch);
if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(new Date().toISOString());
  for (const coin of engine.COINS) {
    const bars = await engine.load(coin);
    for (const key of Object.keys(engine.STRATEGIES)) {
      const r = engine.study(bars, key);
      console.log(`${coin.padEnd(5)}${key.padEnd(9)} past $${r.past.toFixed(2).padStart(7)} (hold $${r.pastHold.toFixed(2)})  won ${r.wins}/${r.windows}` +
        `  practice $${r.live.net.toFixed(2)} (hold $${r.holdNet.toFixed(2)}), day ${Math.floor(r.days)}, ${r.done} done  ${r.verdict}`);
    }
  }
}
