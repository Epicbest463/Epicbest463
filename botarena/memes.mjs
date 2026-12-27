// The meme coin race. node memes.mjs = finish every batch that is 12 hours old, then pick a new batch.
// node memes.mjs hour = the hourly update: see what every open coin is worth right now, finish batches that are due, and pick
// a new batch once the last one is 12 hours old, so there is always one open (same picking rules).
// node memes.mjs past = test every graduated coin it can find from 13 to 60 hours ago. Results are kept in memes.json.
// The free price service allows about 30 requests a minute, so this waits between requests.
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import e from "./engine.mjs";
import { job } from "./job.mjs";
const run = promisify(execFile), file = new URL("memes.json", import.meta.url), wait = ms => new Promise(r => setTimeout(r, ms));
// Only a missing file may start empty. A broken one stops here, so the history is never replaced by nothing.
const db = (() => { let s; try { s = readFileSync(file, "utf8"); } catch (x) { if (x.code !== "ENOENT") throw x; return { batches: [], past: null }; } return JSON.parse(s); })();
// Written beside the real file and then swapped in, so stopping halfway can't leave half a file.
const half = new URL("memes.json.tmp", import.meta.url), save = () => { writeFileSync(half, JSON.stringify(db)); renameSync(half, file); };
let next = 0, R = { processed: 0, saved: 0, missing: 0, fail() {} };   // R = the record of this job, see job.mjs
async function get(path) {
  for (let i = 0; i < 6; i++) {
    await wait(Math.max(0, next - Date.now())); next = Date.now() + 2300;
    const { stdout } = await run("curl", ["-sS", "-m", "20", "-w", "\n%{http_code}", "https://api.geckoterminal.com/api/v2/networks/solana/" + path], { maxBuffer: 1 << 26 }).catch(() => ({ stdout: "\n0" }));
    const k = stdout.lastIndexOf("\n"), code = +stdout.slice(k + 1);
    if (code === 200) return JSON.parse(stdout.slice(0, k)).data;
    if (code === 404) return null;
    next = Date.now() + 13e3;
  }
  throw Object.assign(new Error("Kept refusing: " + path.split("?")[0].replace(/multi\/.*/, "multi")), { provider: "GeckoTerminal" });
}
const chunk = (a, n) => a.length ? [a.slice(0, n), ...chunk(a.slice(n), n)] : [], id = (p, k) => p.relationships[k].data.id.replace(/^solana_/, "");
const candles = async (pool, end, limit = 160) => ((await get(`pools/${pool}/ohlcv/minute?aggregate=5&before_timestamp=${Math.floor(end / 1000)}&limit=${limit}&currency=usd&token=base`))?.attributes.ohlcv_list || []).map(r => [r[0] * 1000, ...r.slice(1)]).reverse();
const launches = async list => { const out = {}; for (const c of chunk([...new Set(list)], 30)) for (const t of await get(`tokens/multi/${c}`) || []) out[t.attributes.address] = t.attributes.launchpad_details || {}; return out; };
const RUDE = /n[i1]gg|f[a4]g|retard|rape|porn|cock|dick|puss|cum\b|sex|hitler|nazi|jew|kike|tits|slut|whore|fuck|shit|cunt/i;
const shape = p => { const a = p.attributes, n = a.name.split(" / ")[0].slice(0, 16), h = a.transactions.h1; return { n: RUDE.test(n) ? "(rude name)" : n, token: id(p, "base_token"), pair: a.address, dex: id(p, "dex"), price: +a.base_token_price_usd, pool: Math.round(+a.reserve_in_usd || 0), size: Math.round(+a.fdv_usd || 0), born: Date.parse(a.pool_created_at), day: +a.price_change_percentage.h24 || 0, trades: a.transactions.h24.buys + a.transactions.h24.sells, hour: h.buys + h.sells }; };
const pages = async (path, n) => { const out = []; for (let i = 1; i <= n; i++) out.push(...(await get(`${path}${path.includes("?") ? "&" : "?"}page=${i}`) || [])); return out.map(shape); };

async function finish(b) {
  const end = b.at + e.MEME_HOURS * 3600e3, open = b.coins.filter(c => !c.res), now = {};
  if (!open.length) return;
  for (const c of chunk(open.map(c => c.pair), 30)) for (const p of await get(`pools/multi/${c}`) || []) now[p.attributes.address] = +p.attributes.reserve_in_usd || 0;
  const up = await launches(open.filter(c => c.dex === "pump-fun").map(c => c.token));
  for (const c of open) {
    const l = up[c.token], left = l?.completed && Date.parse(l.completed_at) < end ? Date.parse(l.completed_at) : 0;
    let k = (await candles(c.pair, end)).filter(x => x[0] >= b.at - 3e5);
    if (left) k = k.filter(x => x[0] < left).concat((await candles(l.migrated_destination_pool_address, end)).filter(x => x[0] >= left));
    // A launch-site coin can always be sold back to the site, so only normal pools can be emptied.
    const rugged = c.dex !== "pump-fun" && now[c.pair] !== undefined && now[c.pair] < 500;
    c.res = Object.fromEntries(e.MEME_WAYS.map(w => [w.id, e.memeTrade(c, k, b.at, w, rugged)])); c.rug = rugged || undefined; c.left = !!left || undefined; R.processed++; R.saved++; if (!k.length) R.missing++; c.top = +(Math.max(c.price, ...k.filter(x => x[0] >= b.at).map(x => x[2])) / c.price).toFixed(2);
    save();
  }
}
async function pick() {
  const at = Math.ceil(Date.now() / 3e5) * 3e5, major = new Set([...e.COINS100, "USDC", "USDT", "USDG", "JUP", "JLP", "CBBTC", "WBTC", "JITOSOL", "MSOL", "PYTH", "RAY", "ORCA"]), seen = new Set(), coins = [];
  const fresh = await pages("new_pools", 3), curve = await pages("dexes/pump-fun/pools?sort=h24_tx_count_desc", 2), swap = await pages("dexes/pumpswap/pools?sort=h24_tx_count_desc", 3), hot = await pages("trending_pools?duration=24h", 4);
  const info = await launches([...curve, ...swap.filter(p => at - p.born < 864e5)].map(p => p.token)), age = p => at - p.born, D = 864e5;
  // Same rules every time, taken in the order the site lists them. 8 of each type.
  const live = p => p.price > 0 && p.pool >= 1000 && !major.has(p.n.toUpperCase().replace(/^\$/, "")), rules = {
    new: fresh.filter(p => p.dex === "pump-fun" && age(p) < 36e5),
    almost: curve.filter(p => { const l = info[p.token]; return l && !l.completed && l.graduation_percentage >= 40 && p.hour > 0; }),
    grad: swap.filter(p => info[p.token]?.completed && at - Date.parse(info[p.token].completed_at) < D && p.pool >= 3000),
    trend: hot.filter(p => age(p) >= D && age(p) < 30 * D && p.pool >= 5000),
    old: hot.filter(p => age(p) >= 30 * D && p.pool >= 5000),
  };
  for (const t of e.MEME_TYPES) { let n = 0; for (const p of rules[t.id].filter(live)) if (n < 8 && !seen.has(p.token)) { seen.add(p.token); n++; coins.push({ type: t.id, ...p }); } }
  const young = swap.filter(p => age(p) < D);
  db.batches.push({ at, coins, empty: [young.filter(p => p.pool < 500).length, young.length] }); save(); R.processed += coins.length; R.saved += coins.length;
}
// Safety facts from GoPlus, saved once, while the batch is under an hour old. Later would be hindsight, so then it stays empty.
async function safety(b) {
  for (let pass = 0; pass < 3; pass++) for (const c of b.coins) {   // the free service skips some, so ask again
    if (c.safe || Date.now() - b.at > 36e5) continue;
    const { stdout } = await run("curl", ["-sS", "-m", "15", "https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=" + c.token]).catch(() => ({ stdout: "{}" })); let g; try { g = JSON.parse(stdout).result?.[c.token]; } catch {}
    if (g) { c.safe = e.memeSafe(g, [c.pair, ...(g.dex || []).map(d => d.id)], Date.now()); save(); } await wait(2100);
  }
  if (Date.now() - b.at < 36e5) { const n = b.coins.filter(c => !c.safe).length; R.missing += n; if (n) R.fail("GoPlus", `No safety facts for ${n} coins`); }
  console.log("Safety facts:", b.coins.filter(c => c.safe).length, "of", b.coins.length, "coins");
}
// Is each picked coin still alive? Asked once a day for two weeks. DexScreener lists every market a coin still has.
async function alive() {
  const now = Date.now(), list = db.batches.filter(b => now - b.at > 6 * 36e5 && now - b.at < 15 * 864e5).flatMap(b => b.coins).filter(c => !c.life || now - c.life.at(-1)[0] > 18 * 36e5); let n = 0;
  for (const g of chunk(list, 30)) {
    const { stdout } = await run("curl", ["-sSf", "-m", "20", "--retry", "2", "https://api.dexscreener.com/tokens/v1/solana/" + g.map(c => c.token).join(",")], { maxBuffer: 1 << 26 }).catch(() => ({ stdout: "" })); let j; try { j = JSON.parse(stdout); } catch { } if (!Array.isArray(j)) { R.fail("DexScreener", "No usable answer for a group of coins"); R.missing += g.length; continue; }
    for (const c of g) { const p = j.filter(x => x.baseToken?.address === c.token), q = p.filter(x => x.liquidity), sum = f => p.reduce((s, x) => s + (f(x) || 0), 0); (c.life ||= []).push([now, !p.length ? -1 : q.length ? Math.round(Math.max(...q.map(x => x.liquidity.usd || 0))) : null, Math.round(sum(x => x.volume?.h24)), sum(x => (x.txns?.h24?.buys || 0) + (x.txns?.h24?.sells || 0))]); n++; } await wait(400);
  }
  R.processed += list.length; R.saved += n; save(); const s = e.survival(db.batches); console.log(`STILL ALIVE: checked ${n} now; ${s.checked - s.dead} of ${s.checked} picked coins are alive |`, s.types.filter(t => t.n).map(t => `${t.name} ${t.n - t.dead} of ${t.n}`).join(", "));
}
// What each open $100 would be worth if it was sold right now. Uses the same selling math as the real result.
async function watch() {
  const now = Date.now(); let n = 0; for (const b of db.batches.filter(b => now < b.at + e.MEME_HOURS * 36e5 && now > b.at && b.coins.some(c => !c.res))) {
    for (const g of chunk(b.coins, 30)) for (const p of await get(`pools/multi/${g.map(c => c.pair).join(",")}`) || []) { const c = b.coins.find(c => c.pair === p.attributes.address), price = +p.attributes.base_token_price_usd, pool = +p.attributes.reserve_in_usd || 0; if (!c || !(price > 0)) continue; c.now = [now, c.dex !== "pump-fun" && pool < 500 ? -e.MEME_STAKE : e.memeTrade(c, [[b.at, 0, 0, 0, price, 0]], b.at, { hours: e.MEME_HOURS }, false)]; n++; }
    const have = b.coins.filter(c => c.now?.[0] === now); R.processed += b.coins.length; R.saved += have.length; R.missing += b.coins.length - have.length; if (have.length) (b.line ||= []).push([now, Math.round(have.reduce((s, c) => s + c.now[1], 0) / have.length * 100) / 100, have.length]);
  }
  save(); console.log("HOURLY: checked", n, "open coins");
}
// Coins that graduated 13 to 60 hours ago, found on the launch site's own list, so dead ones are included.
async function past() {
  const now = Date.now(), all = []; for (const s of ["h24_volume_usd_desc", "h24_tx_count_desc"]) all.push(...await pages("dexes/pump-fun/pools?sort=" + s, 10));
  const info = await launches(all.map(p => p.token)), names = Object.fromEntries(all.map(p => [p.token, p])), done = Object.entries(info).filter(([, l]) => l.completed && l.migrated_destination_pool_address && now - Date.parse(l.completed_at) > 13 * 36e5 && now - Date.parse(l.completed_at) < 60 * 36e5).slice(0, 60);
  db.past = { at: now, coins: [] }; console.log("graduates found:", done.length);
  for (const [token, l] of done) {
    const at = Math.ceil(Date.parse(l.completed_at) / 3e5) * 3e5, k = (await candles(l.migrated_destination_pool_address, at + 12 * 36e5)).filter(x => x[0] >= at);
    if (!k.length) continue;
    // A pool starts with about $10,000 when a coin graduates.
    const c = { n: names[token].n, token, price: k[0][1], pool: 10000, at }; c.res = Object.fromEntries(e.MEME_WAYS.map(w => [w.id, e.memeTrade(c, k, at, w, false)])); c.top = +(Math.max(...k.map(x => x[2])) / c.price).toFixed(2); db.past.coins.push(c); save();
  }
}
const mode = process.argv[2];
await job(mode === "past" ? "memes-past" : "memes", { title: "Meme coins", chains: ["solana"], sources: ["GeckoTerminal", "DexScreener", "GoPlus"], every: 1 }, async r => { R = r;
if (mode === "past") await past();
else if (mode === "alive") await alive();
else if (mode === "hour") {
  await watch(); for (const b of db.batches) if (Date.now() > b.at + (e.MEME_HOURS + .2) * 36e5) { await finish(b); for (const c of b.coins) delete c.now; delete b.line; }
  if (Date.now() - db.batches.at(-1).at > (e.MEME_HOURS - .5) * 36e5) await pick();
  await safety(db.batches.at(-1)); await alive();
}
else {
  for (const b of db.batches) if (Date.now() > b.at + (e.MEME_HOURS + .2) * 3600e3) await finish(b);
  if (!db.batches.length || Date.now() - db.batches.at(-1).at > 6 * 3600e3) await pick();
  await safety(db.batches.at(-1)); await alive();
}
if (!r.processed && !r.errors.length) r.skip = "Nothing was due";
});
const say = (name, coins) => { for (const w of e.MEME_WAYS) { const s = e.memeStats(coins, w.id); if (s.n) console.log(`${name}, ${w.name}: ${s.avg.toFixed(2)} per $100, ${s.won}/${s.n} won, ${s.half} lost half or more, best ${s.best}, worst ${s.worst}`); } };
if (db.past) say("Past graduates", db.past.coins);
const all = db.batches.flatMap(b => b.coins); for (const t of e.MEME_TYPES) say(t.name, all.filter(c => c.type === t.id)); say("All meme coins", all);
for (const s of e.signStats(all)) if (s.yes.n || s.no.n) console.log(`Sign "${s.name}": with it ${s.yes.n ? s.yes.avg.toFixed(2) : "none"} per $100 (${s.yes.n} coins), without it ${s.no.n ? s.no.avg.toFixed(2) : "none"} (${s.no.n} coins)${s.enough ? "" : ", too early"}`);
const b = db.batches.at(-1); if (b) console.log("Newest batch:", new Date(b.at).toISOString(), e.MEME_TYPES.map(t => `${t.name} ${b.coins.filter(c => c.type === t.id).length}`).join(", "), `| ${db.batches.length} batches on ${new Set(db.batches.map(b => Math.floor(b.at / 864e5))).size} days`, "| busiest day-old pools that are empty:", b.empty.join(" of "));
