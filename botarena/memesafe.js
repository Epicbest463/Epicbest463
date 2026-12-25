// Do danger signs really predict losses? The signs were fixed on December 25, 2026, before any coin with this data had a result.
// Don't change a limit later to make a sign look better. safe = what GoPlus said within the hour the coin was picked.
const MEME_SIGNS = [
  { id: "pool", name: "Pool under $10,000", bad: c => c.pool < 1e4 },
  { id: "few", name: "Fewer than 100 holders", bad: c => c.safe && c.safe.holders !== null ? c.safe.holders < 100 : null },
  { id: "whale", name: "One wallet owns over 10%", bad: c => c.safe && c.safe.top !== null ? c.safe.top > .1 : null },
  { id: "top10", name: "10 wallets own over 30%", bad: c => c.safe && c.safe.top10 !== null ? c.safe.top10 > .3 : null },
  { id: "power", name: "Maker can print or freeze coins", bad: c => c.safe && c.safe.mint !== null && c.safe.freeze !== null ? !!(c.safe.mint || c.safe.freeze) : null },
];
const SIGN_MIN = 30;   // finished coins needed on both sides before a sign means anything
// One coin's GoPlus answer, made small. Wallets that are the coin's own pool don't count as owners. null = GoPlus didn't say.
function memeSafe(g, pools, at) {
  const own = Array.isArray(g.holders) && g.holders.length ? g.holders.filter(h => !pools.includes(h.account)).map(h => +h.percent).sort((a, b) => b - a) : null, flag = x => x?.status === undefined ? null : +(x.status === "1"), n = parseInt(g.holder_count);
  return { at, holders: Number.isFinite(n) ? n : null, top: own ? +(own[0] || 0).toFixed(4) : null, top10: own ? +own.slice(0, 10).reduce((a, b) => a + b, 0).toFixed(4) : null, mint: flag(g.mintable), freeze: flag(g.freezable) };
}
function signStats(coins, way = "h12") {
  return MEME_SIGNS.map(s => { const side = v => memeStats(coins.filter(c => s.bad(c) === v), way), yes = side(true), no = side(false); return { ...s, yes, no, enough: yes.n >= SIGN_MIN && no.n >= SIGN_MIN, seen: coins.filter(c => s.bad(c) === true).length }; });
}
