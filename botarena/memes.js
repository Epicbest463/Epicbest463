// The meme coin race. Every rule here was written before the first result came in. Don't edit rules: add a new way instead.
// A candle is [time ms, open, high, low, close, dollars traded], 5 minutes long.
const MEME_STAKE = 100, MEME_HOURS = 12;
const MEME_TYPES = [
  { id: "new", name: "Brand new", about: "Launched minutes ago. Anyone can make one for almost nothing." },
  { id: "almost", name: "Almost graduated", about: "At least 40% of the way to leaving the launch site." },
  { id: "grad", name: "Graduated", about: "Enough people bought it, so it moved to a normal exchange in the last 24 hours." },
  { id: "trend", name: "Trending", about: "On the trending list right now, and at least a day old." },
  { id: "old", name: "Survivors", about: "Trending, and older than 30 days. Most coins never get this far." },
];
const MEME_WAYS = [
  { id: "h1", name: "Sell after 1 hour", hours: 1 },
  { id: "h12", name: "Sell after 12 hours", hours: 12 },
  { id: "double", name: "Double or half", hours: 12, up: 2, down: .5, about: "Sell when it doubles or halves, or after 12 hours." },
  { id: "quick", name: "Quick 30%", hours: 12, up: 1.3, down: .85, about: "Sell at up 30% or down 15%, or after 12 hours." },
];
// What a sale of `value` dollars pays after moving the price in a pool holding `pool` dollars (half of it is real money).
const memeSell = (value, pool) => { const side = Math.max(pool, 0) / 2, got = side ? value * side / (side + value) : 0; return Math.max(0, got - FEES.fomo(got)); };
// One fake $100 trade. coin: { price, pool } when bought. rugged: the pool was empty by the end, so what is still held is worth nothing.
function memeTrade(coin, candles, at, way, rugged) {
  const put = MEME_STAKE - FEES.fomo(MEME_STAKE), side = coin.pool / 2, start = coin.price, worth = put * side / (side + put), end = at + way.hours * 3600e3;
  const out = p => +(memeSell(worth * p / start, coin.pool * Math.sqrt(p / start)) - MEME_STAKE).toFixed(2);
  let last = start;
  for (const [t, , h, l, c, v] of candles) {
    if (t < at) continue;
    if (t >= end) break;
    // The stop is checked first, and pays the worse of the stop and the close. Thin candles can't fill us.
    if (way.down && l <= start * way.down) return out(Math.min(start * way.down, c));
    if (way.up && h >= start * way.up && v >= MEME_STAKE * 5) return out(start * way.up);
    last = c;
  }
  return rugged && way.hours === MEME_HOURS ? -MEME_STAKE : out(last);
}
// Average result per $100 for one way over many coins, plus how often it won or lost at least half.
function memeStats(coins, way) { const r = coins.filter(c => c.res).map(c => c.res[way]); return { n: r.length, avg: r.length ? r.reduce((x, y) => x + y, 0) / r.length : 0, won: r.filter(x => x > 0).length, half: r.filter(x => x <= -MEME_STAKE / 2).length, best: Math.max(...r), worst: Math.min(...r) }; }
// Normal trading: the average change per $100 over all 100 strategies, per live day (daily.js gains are already per $100).
function normalPerDay(d) { const ids = Object.keys(d.res || {}).filter(k => HUNDRED.some(b => b.id === k)); return d.days && ids.length ? ids.reduce((s, k) => s + d.res[k].gain.reduce((x, y) => x + y, 0), 0) / ids.length / d.days : null; }
