// Downloads 4-hour candles since 2019 for every USDT coin Binance ever listed, delisted ones included, into a folder:
// node history.mjs <folder>     About 5 minutes. It skips coins that are already there, so it can be stopped and restarted.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
const run = promisify(execFile), dir = process.argv[2], API = "https://data-api.binance.vision/api/v3/", TO = Date.UTC(2026, 11, 24);
if (!dir) throw new Error("Give a folder"); mkdirSync(dir, { recursive: true });
const get = async u => JSON.parse((await run("curl", ["-sSf", "-m", "40", "--retry", "4", "--retry-delay", "5", API + u], { maxBuffer: 1 << 27 })).stdout);
// Not coins: dollar and euro tokens, gold, wrapped coins, 3x tokens, and tokenized stocks
const STABLE = new Set("USDC BUSD TUSD PAX USDP USDS USDSB USDSOLD DAI FDUSD UST USTC SUSD AEUR EUR EURI GBP AUD PAXG XAUT USD1 USDE USDD PYUSD XUSD BFUSD RLUSD USDG U WBTC WBETH BNSOL TRY BRL".split(" "));
const all = (await get("exchangeInfo?permissions=SPOT&showPermissionSets=false")).symbols.filter(s => s.quoteAsset === "USDT" && !STABLE.has(s.baseAsset) && !/^.{2,}(UP|DOWN|BULL|BEAR)$/.test(s.baseAsset));
writeFileSync(dir + "/_coins.json", JSON.stringify(all.map(s => [s.baseAsset, s.status])));
const todo = all.filter(s => !existsSync(`${dir}/${s.baseAsset}.json`)), t0 = Date.now(); let calls = 0;
const slow = async () => { calls++; const wait = calls / 40 * 1000 - (Date.now() - t0); if (wait > 0) await new Promise(r => setTimeout(r, wait)); };   // stay under the limit
await Promise.all(Array.from({ length: 16 }, async () => {
  for (let s; (s = todo.pop());) {
    const out = [];
    for (let from = Date.UTC(2019, 0, 1); ;) {
      await slow(); const j = await get(`klines?symbol=${encodeURIComponent(s.symbol)}&interval=4h&limit=1000&startTime=${from}&endTime=${TO - 1}`);
      for (const r of j) out.push([r[0], +r[1], +r[2], +r[3], +r[4], Math.round(+r[7])]);
      if (j.length < 1000) break; from = j.at(-1)[0] + 1;
    }
    writeFileSync(`${dir}/${s.baseAsset}.json`, JSON.stringify(out));
  }
}));
console.log(all.length, "coins,", all.filter(s => s.status !== "TRADING").length, "of them delisted,", calls, "downloads,", Math.round((Date.now() - t0) / 1000), "seconds");
