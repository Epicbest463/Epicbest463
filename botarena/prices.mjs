// Downloads 4-hour candles from Binance's public data. curl is used because it honours proxies.
import { execFileSync } from "node:child_process";
export function candles(coin, from) {
  const out = [];
  for (let s = from; ;) {
    const j = JSON.parse(execFileSync("curl", ["-sSf", "-m", "30", `https://data-api.binance.vision/api/v3/klines?symbol=${coin}USDT&interval=4h&limit=1000&startTime=${s}`]));
    out.push(...j.map(r => [r[0], +r[1], +r[2], +r[3], +r[4], +r[7]]));
    if (j.length < 1000) return out;
    s = j.at(-1)[0] + 1;
  }
}
