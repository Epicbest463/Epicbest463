// Downloads 4-hour candles from Binance's public data, all coins at once. curl is used because it honours proxies.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
async function candles(coin, from) {
  const out = [];
  for (let s = from; ;) {
    const { stdout } = await run("curl", ["-sSf", "-m", "30", "--retry", "2", `https://data-api.binance.vision/api/v3/klines?symbol=${coin}USDT&interval=4h&limit=1000&startTime=${s}`], { maxBuffer: 1 << 26 });
    const j = JSON.parse(stdout);
    out.push(...j.map(r => [r[0], +r[1], +r[2], +r[3], +r[4], +r[7]]));
    if (j.length < 1000) return out;
    s = j.at(-1)[0] + 1;
  }
}
export const allCandles = async (coins, from) => Object.fromEntries(await Promise.all(coins.map(async c => [c, await candles(c, from)])));
