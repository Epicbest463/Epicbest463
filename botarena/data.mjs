// The data layer: downloads candles of any size for every USDT coin Binance listed, delisted ones included, into a folder.
//   node data.mjs <folder> <1h|4h|1d> <from, like 2022-01-01>      It skips coins it already has, so it can be stopped and restarted.
// Each coin is one .bin file: 6 columns of 4-byte numbers (candle number since `from`, open, high, low, close, dollars traded).
// _manifest.json records where the data came from, when, a checksum for each coin, and every problem found in it.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { promisify } from "node:util";
export const SIZE = { "1h": 36e5, "4h": 144e5, "1d": 864e5 }, END = Date.UTC(2026, 11, 24);
// Not coins: dollar and euro tokens, gold, wrapped coins, 3x tokens
const NOT = new Set("USDC BUSD TUSD PAX USDP USDS USDSB USDSOLD DAI FDUSD UST USTC SUSD AEUR EUR EURI GBP AUD PAXG XAUT USD1 USDE USDD PYUSD XUSD BFUSD RLUSD USDG U WBTC WBETH BNSOL TRY BRL".split(" ")), X3 = /^.{2,}(UP|DOWN|BULL|BEAR)$/;
// What is wrong with these rows? [candle number, o, h, l, c, v]. Problems are reported, never repaired quietly.
export function check(rows, size) {
  const out = { rows: rows.length, holes: 0, missing: 0, bad: 0, order: 0, jumps: 0, flat: 0 };
  rows.forEach(([i, o, h, l, c, v], k) => {
    if (!(o > 0 && h > 0 && l > 0 && c > 0) || h < Math.max(o, c) * (1 - 1e-6) || l > Math.min(o, c) * (1 + 1e-6) || !(v >= 0)) out.bad++;
    if (!v) out.flat++; if (!k) return; const p = rows[k - 1], d = i - p[0];
    if (d <= 0) out.order++; else if (d > 1) { out.holes++; out.missing += d - 1; }
    const r = o / p[4]; if (r > 3 || r < 1 / 3) out.jumps++;   // the price can't triple between two candles: a coin swap or bad data
  });
  return out;
}
export const pack = rows => { const n = rows.length, f = new Float32Array(n * 6); rows.forEach((r, i) => r.forEach((x, k) => f[k * n + i] = x)); return Buffer.from(f.buffer); };
export const unpack = buf => { const f = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)), n = f.length / 6; return { n, i: f.subarray(0, n), o: f.subarray(n, 2 * n), h: f.subarray(2 * n, 3 * n), l: f.subarray(3 * n, 4 * n), c: f.subarray(4 * n, 5 * n), v: f.subarray(5 * n) }; };
export const sha = b => createHash("sha256").update(b).digest("hex");
// Puts a coin on a full clock of N candles. A small hole is filled flat; a hole of a day or more starts a new "life" (coin swap, relisting),
// so no trade can run across it. born[i] = where this life started (-1: no price), last[i] = where it ends.
export function timeline(buf, N, gap) {
  const r = unpack(buf), b = { n: N, born: new Int32Array(N).fill(-1), last: new Int32Array(N) }; for (const k of "ohlcv") b[k] = new Float64Array(N);
  let prev = -1e9, born = 0;
  for (let j = 0; j < r.n; j++) { const i = r.i[j]; if (i < 0 || i >= N) continue; if (i - prev >= gap) born = i; else for (let k = prev + 1; k < i; k++) { b.o[k] = b.h[k] = b.l[k] = b.c[k] = b.c[prev]; b.born[k] = born; } for (const k of "ohlcv") b[k][i] = r[k][j]; b.born[i] = born; prev = i; }
  let end = -1; for (let i = N - 1; i >= 0; i--) { if (b.born[i] < 0) { end = -1; continue; } if (end < 0 || b.born[i] !== b.born[end]) end = i; b.last[i] = end; } return b;
}
if (process.argv[1]?.endsWith("data.mjs")) {
  const [, , dir, size, day] = process.argv, ms = SIZE[size], from = Date.parse(day), API = "https://data-api.binance.vision/api/v3/", run = promisify(execFile);
  if (!dir || !ms || !from) throw new Error("node data.mjs <folder> <1h|4h|1d> <from>"); mkdirSync(dir, { recursive: true });
  const get = async u => JSON.parse((await run("curl", ["-sSf", "-m", "40", "--retry", "4", "--retry-delay", "5", API + u], { maxBuffer: 1 << 27 })).stdout);
  const all = (await get("exchangeInfo?permissions=SPOT&showPermissionSets=false")).symbols.filter(s => s.quoteAsset === "USDT" && !NOT.has(s.baseAsset) && !X3.test(s.baseAsset));
  const mf = dir + "/_manifest.json", M = existsSync(mf) ? JSON.parse(readFileSync(mf, "utf8")) : { source: API + "klines", size, from, to: END, coins: {} }, todo = all.filter(s => !M.coins[s.baseAsset]), t0 = Date.now(); let calls = 0;
  const keep = () => writeFileSync(mf, JSON.stringify(M)), slow = async () => { calls++; const w = calls / 42 * 1000 - (Date.now() - t0); if (w > 0) await new Promise(r => setTimeout(r, w)); };   // stay under the limit
  await Promise.all(Array.from({ length: 24 }, async () => {
    for (let s; (s = todo.pop());) {
      const rows = []; for (let at = from; ;) { await slow(); const j = await get(`klines?symbol=${encodeURIComponent(s.symbol)}&interval=${size}&limit=1000&startTime=${at}&endTime=${END - 1}`); for (const r of j) rows.push([Math.round((r[0] - from) / ms), +r[1], +r[2], +r[3], +r[4], +r[7]]); if (j.length < 1000) break; at = j.at(-1)[0] + 1; }
      // from June 2026, names ending in B are company stocks, not coins
      const stock = /B$/.test(s.baseAsset) && rows.length && from + rows[0][0] * ms >= Date.UTC(2026, 5, 1), b = pack(rows);
      if (rows.length && !stock) writeFileSync(`${dir}/${s.baseAsset}.bin`, b); M.coins[s.baseAsset] = { status: s.status, at: Date.now(), sha: sha(b), ...(stock ? { skip: "stock" } : {}), ...check(rows, ms) }; keep();
    }
  }));
  const C = Object.values(M.coins).filter(c => c.rows && !c.skip), sum = k => C.reduce((a, c) => a + c[k], 0); console.log(size, C.length, "coins", sum("rows"), "candles", "| holes", sum("holes"), "missing", sum("missing"), "bad", sum("bad"), "order", sum("order"), "jumps", sum("jumps"), "|", calls, "downloads", Math.round((Date.now() - t0) / 1000), "seconds");
}
