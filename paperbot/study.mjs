// Prints the app's scoreboard as text, using the app's own code: node study.mjs
import { readFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const code = html.match(/<script id="engine">([\s\S]*?)<\/script>/)[1];
// curl, because it honours proxy settings on every Node version
const fetch = async url => {
  const { stdout } = await promisify(execFile)("curl", ["-sSf", "-m", "30", url], { maxBuffer: 1e8 });
  return { ok: true, json: async () => JSON.parse(stdout) };
};
export const engine = new Function("fetch", code + "\nreturn { COINS, STRATEGIES, WARMUP, load, trade, study, chase };")(fetch);
if (import.meta.url === `file://${process.argv[1]}`) {
  console.log(new Date().toISOString());
  const loaded = await Promise.all(engine.COINS.map(c => engine.load(c)));
  for (const [i, coin] of engine.COINS.entries()) {
    const bars = loaded[i], { jumps, any } = engine.chase(bars), pc = v => (v * 100).toFixed(1) + "%";
    console.log(`${coin} chasing 15% jumps: won ${jumps.wins}/${jumps.n}, middle ${pc(jumps.mid)}, average ${pc(jumps.avg)} (any time: middle ${pc(any.mid)}, average ${pc(any.avg)})`);
    for (const key of Object.keys(engine.STRATEGIES)) {
      const r = engine.study(bars, key, coin);
      console.log(`${coin.padEnd(5)}${key.padEnd(9)} past $${r.past.toFixed(2).padStart(7)} (hold $${r.pastHold.toFixed(2)})  won ${r.wins}/${r.windows}` +
        `  practice $${r.live.net.toFixed(2)} (hold $${r.holdNet.toFixed(2)}), day ${Math.floor(r.days)}, ${r.done} done  ${r.verdict}`);
    }
  }
}
