// The one shared simulator for every new test. It knows nothing about candle size, coins or strategies: those come from outside.
// The old ones (account, wallet, labTrades) stay as they are until the live test ends, because the live bots run on them.
// arena.test.mjs checks that this file gives the same money as each of them.
//
// Costs: a fee per trade, plus slip (you buy a bit above the price and sell a bit below). slip is a fraction, for one side.
const makeCosts = (fee, slip) => ({
  buy(cash, p) { const f = Math.min(cash, fee(cash)); return { q: (cash - f) / (p * (1 + slip)), f }; },
  sell(q, p) { const g = q * p * (1 - slip), f = Math.min(g, fee(g)); return { cash: g - f, f }; },
});
// What a whole trade makes or loses on `stake`, if the price moves from `buy` to `sell`.
const roundTrip = (C, buy, sell, stake = 100) => C.sell(C.buy(stake, buy).q, sell).cash - stake;

// 1) Separate trades: the same stake every time, one open trade per coin.
//   enter(i): is there a buy signal at the close of candle i? The trade fills at the NEXT open. Selling works the same way.
//   rule: { stop, take, trail } as fractions of the signal's closing price, max = candles held, goal(i) = a price to sell at.
//   end(i): the last candle this coin has (it can be delisted). late: fill this many candles later than you should.
//   keep: what to do with a trade that is still open at the end. "sell" sells at the last price, "open" marks it.
function simTrades(b, enter, rule, { a = 0, z = b.c.length, C, stake = 100, late = 0, end = () => z - 1, keep = "open" }) {
  const out = [];
  for (let i = a; i < z - 1; i++) {
    if (!enter(i)) continue;
    const t = simTrade(b, rule, i, { late, last: Math.min(z - 1, end(i)) }); if (!t) continue;
    const cut = t.cut && keep === "open"; out.push({ ...t, open: cut, pl: roundTrip(C, t.buy, t.sell, stake) });
    if (cut) break; i = t.x;
  }
  return out;
}
function simTrade(b, rule, i, { late = 0, last }) {
  const p = b.c[i], goal = rule.goal ? rule.goal(i) : Infinity, at = i + 1 + late; if (at > last || !(b.o[at] > 0)) return null;
  let x = i + 1, top = p, why = "";
  for (; x <= last; x++) {
    const c = b.c[x]; top = Math.max(top, c);
    why = rule.stop && c < p * (1 - rule.stop) ? "stop" : rule.take && c > p * (1 + rule.take) ? "target" : c >= goal ? "target" : rule.trail && c < top * (1 - rule.trail) ? "trail" : x - i >= rule.max ? "time" : "";
    if (why) break;
  }
  const cut = x + 1 > last, sell = cut ? b.c[last] : b.o[x + 1];
  return { i: at, x: Math.min(x, last), out: Math.min(x + 1, last), buy: b.o[at], sell, why: cut ? "end" : why, cut };
}

// 2) One pot of money that follows signals, one coin at a time. sigs[k][i] = share of the pot (0 to 1) wanted in coin k after candle i.
//   With no trade open it takes the newest signal; a tie goes to the first coin. drip = put in a fixed 10% a week of the starting money.
//   An empty pot can't trade, so only real buys are counted. (The old race also counted tries with under 50 cents.)
//   With a single coin this is one bot's account on that coin.
function simPot(bars, sigs, costs, a, z, { stake = 100, week = 0 } = {}) {
  const curve = [stake], trades = []; let cash = stake, j = -1, q = 0, last = 0, fees = 0, at = 0, from = stake, bought = false;
  const want = (k, i) => week ? (k ? 0 : Math.min(1, Math.floor((i - a) / week) * .1 + .1)) : i ? sigs[k][i - 1] : 0;
  const shift = (i, w) => {
    const o = bars[j].o[i], move = week ? Math.min(cash, stake * (w - last)) : w * (cash + q * o) - q * o;
    if (move > .5) { const r = costs[j].buy(Math.min(move, cash), o); bought = true; q += r.q; cash -= Math.min(move, cash); fees += r.f; }
    else if (move < -.5 || (w === 0 && q > 0)) { const part = w === 0 ? 1 : Math.min(1, -move / (q * o)), r = costs[j].sell(q * part, o); cash += r.cash; fees += r.f; q = part === 1 ? 0 : q * (1 - part); }
    last = w;
  };
  for (let i = a; i < z; i++) {
    if (j >= 0) { const w = want(j, i); if (w !== last) shift(i, w); if (w === 0) { if (bought) trades.push({ k: j, in: at, out: i, from, to: cash }); j = -1; } }
    if (j < 0) {
      let best = -1, age = Infinity;
      sigs.forEach((s, k) => { if (!(want(k, i) > 0)) return; let n = 1; if (!week) while (n < age && i - 1 - n >= 0 && s[i - 1 - n] > 0) n++; if (n < age) { age = n; best = k; } });
      if (best >= 0) { j = best; last = 0; bought = false; at = i; from = cash; shift(i, want(j, i)); }
    }
    curve.push(cash + (q > 0 ? costs[j].sell(q, bars[j].c[i]).cash : 0));
  }
  return { net: curve.at(-1), curve, trades, fees, open: j < 0 || !bought ? null : { k: j, in: at, from } };
}
