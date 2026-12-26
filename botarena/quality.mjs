// The data check: looks for problems in every set of data the site uses, each time it is built. It reports problems and never hides them.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { check } from "./data.mjs";
const run = promisify(execFile), H4 = 144e5;
export async function quality(raw, read, now = Date.now()) {
  let mids = null; try { mids = JSON.parse((await run("curl", ["-sSf", "-m", "15", "-H", "content-type: application/json", "-d", '{"type":"allMids"}', "https://api.hyperliquid.xyz/info"], { maxBuffer: 1 << 26 })).stdout); } catch {}
  const coins = Object.entries(raw).map(([c, r]) => { const q = check(r.map(x => [Math.round((x[0] - r[0][0]) / H4), ...x.slice(1)]), "4h"), k = mids?.[c] || (mids?.["k" + c] ? mids["k" + c] / 1000 : null), last = r.at(-1); return { c, rows: q.rows, missing: q.missing, bad: q.bad + q.order, flat: q.flat, jumps: q.jumps, from: r[0][0], age: now - last[0], other: k ? k / last[4] - 1 : null }; });
  const M = JSON.parse(read("memes.json")), C = JSON.parse(read("copy.json")), J = JSON.parse(read("journal.json")), b = M.batches.at(-1), all = M.batches.flatMap(x => x.coins);
  return { at: now, coins, meme: { at: b.at, coins: all.length, safe: all.filter(c => c.safe).length, life: all.filter(c => c.life).length }, copy: { at: C.at }, journal: J.length };
}
