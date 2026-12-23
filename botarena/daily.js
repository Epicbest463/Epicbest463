// ---------- The daily 100: every strategy trades 100 coins, every day, at new prices ----------
// The 100 busiest Binance USDT coins with full history on 2026-12-23 (no stablecoins or stock tokens). Never change this list after START.
const COINS100 = ["BTC","ETH","SOL","DOGE","SHIB","PEPE","WIF","BONK","ZEC","XRP","BNB","NEAR","ENA","TRX","STRK","HOME","ADA","DIA","SUI","WLD","UNI","PUMP","TAO","LTC","TOWNS","ONDO","LINK","AVAX","AAVE","ARB","INJ","SKY","XPL","QNT","WLFI","ALGO","TRUMP","ASTER","FET","MMT","HBAR","MIRA","ZRO","RVN","XLM","GRAM","MEME","INIT","DASH","BCH","OPG","TLM","EDEN","ALLO","AERO","ICP","CHZ","FRAX","ETHFI","BMT","RENDER","OP","DOT","POL","FF","FIL","ARK","TIA","APT","JTO","KAITO","MARSCOIN","BANK","MUBARAK","PENGU","COOKIE","EGLD","NIGHT","RESOLV","ATOM","C","STX","VIRTUAL","MORPHO","ZK","LAYER","PROM","SEI","XEC","KAT","SOMI","ZAMA","PLUME","GALA","JST","EIGEN","SENT","ETC","AT","LDO"];
const DAILY_FROM = START - 650 * H4;           // fixed first candle, so every device gets the same answer
// Puts one coin's candles on Bitcoin's clock. A coin that stops trading stays at its last price.
function alignTo(t, rows) { const map = new Map(rows.map(r => [r[0], r])), b = { n: t.length, t }; let prev = rows[0][4]; for (const k of "ohlcv") b[k] = new Float64Array(t.length); t.forEach((x, i) => { const r = map.get(x) || [x, prev, prev, prev, prev, 0]; b.o[i] = r[1]; b.h[i] = r[2]; b.l[i] = r[3]; b.c[i] = prev = r[4]; b.v[i] = r[5]; }); return b; }
const fullDays = now => Math.max(0, Math.floor((now - START) / 864e5));
// raw: { COIN: rows from DAILY_FROM }. Each strategy keeps one $100 account per coin from START on. A coin is a win for the day
// if that account, valued after the fee to sell, grew that day. Days without a change count as sat out.
async function daily100(raw, now, step) {
  const days = Math.min(fullDays(now), Math.floor((raw.BTC.at(-1)[0] - START) / 864e5 + 1 / DAY)), t = raw.BTC.map(r => r[0]), a = t.indexOf(START), list = [...HUNDRED, ...GRAND, BOTS.find(b => b.id === "hold")];
  const out = { days, res: Object.fromEntries(list.map(b => [b.id, { won: Array(days).fill(0), sat: Array(days).fill(0), gain: Array(days).fill(0) }])) };
  if (days < 1 || a < 0) return { ...out, days: 0 };
  const cut = a + days * DAY, T = t.slice(0, cut), base = Object.fromEntries(COINS.map(c => [c, alignTo(T, raw[c])]));
  for (const [j, coin] of COINS100.entries()) {
    const b = base[coin] || alignTo(T, raw[coin]), market = { ...base, [coin]: b }, memo = {}, get = id => memo[id] ||= HUNDRED.concat(BOTS, GRAND).find(x => x.id === id).sig(b, market, coin, get);
    for (const s of list) {
      const r = out.res[s.id]; let was = STAKE100; const skip = Math.round(((s.since || START) - START) / 864e5); if (skip >= days) continue; const a2 = a + skip * DAY, curve = account(b, get(s.id), coin, a2, cut, "fomo", s.id === "dca", STAKE100).curve, k = cut - a2 > 500 ? 1 : DAY;
      for (let d = skip; d < days; d++) { const w = curve[(d + 1 - skip) * k], g = w - was; was = w; r.gain[d] += g / 100; if (g > 1e-9) r.won[d]++; else if (g > -1e-9) r.sat[d]++; }
    }
    if (step) await step(j + 1);
  }
  return out;
}
// The weekly five for The 1,000 Test. Week 0 = most money per test in the first 100 tests. After each full week of live days:
// most money so far across the daily 100. Picked on live results, then checked against 1,000 separate past tests.
function weekly(days100, rows) {
  const top = f => [...HUNDRED].sort((a, b) => f(b.id) - f(a.id)).slice(0, 5).map(b => ({ id: b.id, gain: f(b.id) })), avg = Object.fromEntries(rows.map(r => [r.b.id, r.avg])), out = [{ week: 0, picks: top(id => avg[id]) }];
  for (let w = 1; w * 7 <= days100.days; w++) out.push({ week: w, picks: top(id => days100.res[id].gain.slice(0, w * 7).reduce((x, y) => x + y, 0)) });
  return out.reverse();
}
