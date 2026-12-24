// Measures what it really costs to buy or sell $100 of a coin right now: walks the live order books on Binance, a few times.
//   node costs.mjs            Writes costs.json: the middle cost for one side, in percent of the price, by how busy the coin is.
// Limits: this is a normal moment. In a crash the gap between buyers and sellers gets wider, and nobody saved those books for free.
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
import e from "./engine.mjs";
const run = promisify(execFile), API = "https://data-api.binance.vision/api/v3/", get = async u => JSON.parse((await run("curl", ["-sSf", "-m", "20", "--retry", "2", API + u], { maxBuffer: 1 << 26 })).stdout);
export const BANDS = [[1e6, "$1 to 5 million a day"], [5e6, "$5 to 20 million"], [2e7, "$20 to 100 million"], [1e8, "over $100 million"]];
// average price paid for `usd` dollars, against the middle price. null = the book is too thin.
export function side(levels, mid, usd) { let left = usd, q = 0; for (const [p, n] of levels) { const take = Math.min(left, p * n); q += take / p; left -= take; if (left < 1e-9) return Math.abs(usd / q / mid - 1); } return null; }
if (process.argv[1]?.endsWith("costs.mjs")) {
  const STABLE = /^(USDC|FDUSD|TUSD|USD1|USDE|BFUSD|XUSD|RLUSD|EUR|EURI|AEUR|PAXG|XAUT|USDP|DAI|USDS|USDG|U|WBTC|WBETH|BNSOL|BUSD|USDSOLD)$/, day = (await get("ticker/24hr?type=MINI")).filter(x => x.symbol.endsWith("USDT") && (+x.quoteVolume >= 1e6 || e.COINS.includes(x.symbol.slice(0, -4)))).map(x => ({ c: x.symbol.slice(0, -4), v: +x.quoteVolume })).filter(x => !STABLE.test(x.c) && !/(UP|DOWN|BULL|BEAR)$/.test(x.c));
  // leave out company stocks: names ending in B that started after May 2026
  const start = Object.fromEntries(await Promise.all(day.filter(x => /B$/.test(x.c)).map(async x => [x.c, (await get(`klines?symbol=${encodeURIComponent(x.c)}USDT&interval=1d&limit=1&startTime=0`))[0][0]]))), L = day.filter(x => !(start[x.c] >= Date.UTC(2026, 5, 1))), S = L.map(() => []), ROUNDS = 4;
  for (let r = 0; r < ROUNDS; r++) { for (let i = 0; i < L.length; i += 25) await Promise.all(L.slice(i, i + 25).map(async (x, j) => { const d = await get(`depth?symbol=${encodeURIComponent(x.c)}USDT&limit=20`).catch(() => null); if (!d?.bids.length || !d.asks.length) return; const A = d.asks.map(q => q.map(Number)), B = d.bids.map(q => q.map(Number)), mid = (A[0][0] + B[0][0]) / 2, a = side(A, mid, 100), b = side(B, mid, 100); S[i + j].push(a === null || b === null ? .02 : (a + b) / 2); })); if (r < ROUNDS - 1) await new Promise(f => setTimeout(f, 3e3)); }
  const mid = (l, p = .5) => [...l].sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * p))], each = L.map((x, i) => ({ ...x, s: S[i].length ? mid(S[i]) : null })).filter(x => x.s !== null), r5 = x => +x.toFixed(6);
  const bands = BANDS.map(([from, name], k) => { const l = each.filter(x => x.v >= from && x.v < (BANDS[k + 1]?.[0] ?? Infinity)).map(x => x.s); return { from, name, coins: l.length, mid: r5(mid(l)), bad: r5(mid(l, .9)) }; });
  const eight = Object.fromEntries(e.COINS.map(c => [c, r5(each.find(x => x.c === c)?.s ?? NaN)]));
  writeFileSync(new URL("costs.json", import.meta.url), JSON.stringify({ at: Date.now(), source: API + "depth", usd: 100, rounds: ROUNDS, coins: each.length, bands, eight }));
  console.table(bands); console.log(each.length, "coins", eight, "we assume", Object.fromEntries(e.COINS.map(c => [c, e.slip(c)])));
}
