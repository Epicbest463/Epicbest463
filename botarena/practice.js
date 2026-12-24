// The practice account. Only the orders are saved. The balance is always worked out again from the orders and real prices, so
// a phone and a PC show the same thing. An order fills like a bot's: at the first price of the next 4-hour candle.
//   { id, t: time placed, side: "buy", c, usd, way }   { id, t, side: "sell", c, part, way }   { id, t, side: "reset" }
// old = an account saved by an earlier version of this page: { cash, pos, log, fees, start }. New orders carry on from it.
const nextOpen = t => (Math.floor(t / H4) + 1) * H4;
function practice(orders, market, old) {
  const L = [...orders].filter(o => o && Number.isFinite(o.t) && ["buy", "sell", "reset"].includes(o.side)).sort((a, b) => a.t - b.t || (a.id < b.id ? -1 : 1)), last = L.map(o => o.side).lastIndexOf("reset");
  const base = last < 0 && old ? old : { start: STAKE, cash: STAKE, pos: {}, log: [], fees: 0 }, S = { start: base.start, cash: base.cash, fees: base.fees, pos: JSON.parse(JSON.stringify(base.pos)), log: [], wait: [] };
  for (const o of L.slice(last + 1)) {
    if (o.side === "reset" || !market[o.c]) continue;
    const m = market[o.c], at = nextOpen(o.t), i = Math.round((at - m.t[0]) / H4);
    if (i >= m.n) { S.wait.push({ ...o, at }); continue; }
    const p = m.o[Math.max(0, i)], s = slip(o.c), row = { id: o.id, t: at, c: o.c, way: o.way || "", p };
    if (o.side === "buy") {
      const spend = Math.min(+o.usd || 0, S.cash); if (spend < 1) { S.log.push({ ...row, buy: 1, missed: "there was no cash left" }); continue; }
      const f = FEES.fomo(spend), h = S.pos[o.c] ||= { q: 0, cost: 0 }; h.q += (spend - f) / (p * (1 + s)); h.cost += spend; h.way = row.way; S.cash -= spend; S.fees += f; S.log.push({ ...row, buy: 1, usd: spend, f });
    } else {
      const h = S.pos[o.c], part = Math.min(1, Math.max(0, +o.part || 0)); if (!h || !part) { S.log.push({ ...row, buy: 0, missed: `there was no ${o.c} to sell` }); continue; }
      const g = h.q * part * p * (1 - s), f = Math.min(g, FEES.fomo(g)), cost = h.cost * part; S.cash += g - f; S.fees += f; S.log.push({ ...row, way: h.way, buy: 0, usd: g, f, gain: g - f - cost });
      if (part === 1) delete S.pos[o.c]; else { h.q -= h.q * part; h.cost -= cost; }
    }
  }
  S.log = [...S.log.reverse(), ...(last < 0 && old ? old.log : [])];
  S.free = Math.max(0, S.cash - S.wait.filter(o => o.side === "buy").reduce((x, o) => x + (+o.usd || 0), 0));
  return S;
}
