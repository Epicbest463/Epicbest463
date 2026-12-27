// Judges results. Every number here is worked out from real trades or real account curves; when there is too little data it says null.
const DAYS_YEAR = 365;   // coins trade every day (stocks: about 252)
const meanOf = a => a.reduce((x, y) => x + y, 0) / a.length;
// daily = what the account was worth at the end of each day, starting with the starting money. trades = profit or loss of each finished trade.
function evaluate(daily, trades, perYear = DAYS_YEAR) {
  const r = [], n = trades.length, wins = trades.filter(x => x > 0), losses = trades.filter(x => x <= 0), gain = wins.reduce((a, b) => a + b, 0), loss = -losses.reduce((a, b) => a + b, 0); let top = daily[0], dd = 0, ddUsd = 0;
  for (let i = 1; i < daily.length; i++) { r.push(daily[i] / daily[i - 1] - 1); top = Math.max(top, daily[i]); dd = Math.max(dd, 1 - daily[i] / top); ddUsd = Math.max(ddUsd, top - daily[i]); }
  const m = r.length ? meanOf(r) : 0, s = Math.sqrt(r.length > 1 ? r.reduce((a, x) => a + (x - m) ** 2, 0) / (r.length - 1) : 0), mo = k => meanOf(r.map(x => ((x - m) / s) ** k)), net = daily.at(-1) - daily[0], blocks = [];
  for (let i = 0; i + 30 < daily.length; i += 30) blocks.push(daily[i + 30] / daily[i] - 1);
  return {
    n, days: r.length, net, win: n ? wins.length / n : null, pf: loss > 0 ? gain / loss : null, exp: n ? (gain - loss) / n : null,
    sharpe: s > 0 ? m / s * Math.sqrt(perYear) : null, dd, rec: ddUsd > 0 ? net / ddUsd : null, year: r.length >= 90 ? (daily.at(-1) / daily[0]) ** (perYear / r.length) - 1 : null,
    steady: blocks.length ? blocks.filter(x => x > 1e-9).length / blocks.length : null, blocks: blocks.length, sr: s > 0 ? m / s : null, skew: s > 0 ? mo(3) : 0, kurt: s > 0 ? mo(4) : 3,
  };
}
// The normal curve and its reverse
function phi(x) { const t = 1 / (1 + .3275911 * Math.abs(x) / Math.SQRT2), y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - .284496736) * t + .254829592) * t * Math.exp(-(x * x) / 2); return x >= 0 ? (1 + y) / 2 : (1 - y) / 2; }
function unphi(p) { let a = -9, b = 9; for (let i = 0; i < 80; i++) { const m = (a + b) / 2; if (phi(m) < p) a = m; else b = m; } return (a + b) / 2; }
// The Sharpe ratio the best of `tries` worthless strategies would reach by luck, when their Sharpe ratios spread by `spread`.
// Bailey and Lopez de Prado, "The Deflated Sharpe Ratio" (2014).
function luckySharpe(tries, spread) { const g = .5772156649; return tries < 2 ? 0 : spread * ((1 - g) * unphi(1 - 1 / tries) + g * unphi(1 - 1 / (tries * Math.E))); }
// The chance that a strategy's Sharpe ratio is really above the bar, given how long and how wild its record is. All per day.
function chanceReal(q, bar) { if (q.sr === null || q.days < 30) return null; const v = 1 - q.skew * q.sr + (q.kurt - 1) / 4 * q.sr ** 2; return phi((q.sr - bar) * Math.sqrt(q.days - 1) / Math.sqrt(Math.max(v, 1e-9))); }
// A strategy's label. The order matters: a strategy has to get past each line to reach the next.
const MIN_TRADES = 30, SURE = .95;
function verdict(q, chance, livePassed) {
  if (q.net <= 0 || (q.exp !== null && q.exp <= 0)) return "Losing";
  if (q.n < MIN_TRADES) return "Too few trades";
  if (chance === null || chance < SURE) return "Could be luck";
  return livePassed ? "Validated" : "Candidate";
}
// Walk-forward: at the start of each round, take the strategy that did best over the `back` rounds before it, and trade only the new round.
// rounds: oldest first, each { id: money at the end of a $100 round }.
// When several are tied for best, we follow all of them and take the average. Taking one would need a rule that could peek.
function walkForward(rounds, back) {
  const out = []; for (let i = back; i < rounds.length; i++) { const seen = rounds.slice(i - back, i), ids = Object.keys(rounds[i]), score = id => seen.reduce((s, r) => s + r[id], 0), top = Math.max(...ids.map(score)), tied = ids.filter(id => score(id) > top - 1e-9), pick = tied[0]; out.push({ pick, was: top / back, got: meanOf(tied.map(id => rounds[i][id])), all: meanOf(ids.map(id => rounds[i][id])) }); }
  return out;
}
