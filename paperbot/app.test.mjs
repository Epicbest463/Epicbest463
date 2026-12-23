import test from "node:test";
import assert from "node:assert/strict";
import { engine as e } from "./study.mjs";
const H = 4 * 3600e3;
let seed = 1; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647 - 0.5;
const closes = [100]; for (let i = 0; i < 1500; i++) closes.push(closes.at(-1) * (1 + rnd() * 0.06));

test("no strategy looks ahead", () => {
  for (const [k, s] of Object.entries(e.STRATEGIES)) {
    const full = s.rule(closes);
    assert.ok(full.includes(1) && full.includes(0), k);
    for (const n of [150, 400, 900]) assert.deepEqual(s.rule(closes.slice(0, n)), full.slice(0, n), k);
  }
});
test("round trip pays fee and slippage twice", () => {
  const r = e.trade([[0, 1, 1], [1, 1, 1], [2, 1, 1]], [1, 0, 0], 1, 3);
  assert.equal(r.orders.length, 2);
  assert.ok(Math.abs(r.net - 100 * 0.996 / 1.002 * 0.998 * 0.996) < 1e-9);
});
test("past orders never change as new candles arrive", () => {
  const start = e.STRATEGIES.dip.start, bars = closes.map((c, i) => [start + (i - 1000) * H, i ? closes[i - 1] : c, c]);
  for (const k of Object.keys(e.STRATEGIES)) {
    const a = e.study(bars.slice(0, 1250), k).live.orders, b = e.study(bars, k).live.orders;
    assert.deepEqual(b.slice(0, a.length), a, k);
    assert.ok(b.every(o => o.t >= start));
  }
});
