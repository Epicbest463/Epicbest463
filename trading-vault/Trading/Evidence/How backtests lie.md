---
tags: [trading, evidence]
updated: 2026-12-23
---

# How backtests lie

1. **Trying many methods.** Test 60 bots and one will look great by luck. Researchers built a correction for exactly this. ([1](https://papers.ssrn.com/abstract=2460551))
2. **Tuning.** Change the numbers until the past looks good, and you've memorized the past.
3. **Forgetting fees.** Many bots look fine at 0% and die at 2%.
4. **Only testing survivors.** Dead coins aren't in the data.
5. **Peeking.** Using information you wouldn't have had yet.
6. **Counting copies.** Eight coins crashing on one day is one event, not eight.

## What Bot Arena does about it
Real fees, a check that no bot sees the future, a comparison with the luckiest of 60 random traders, stress tests, and 8 weeks of live practice. It can't fix number 4.

See [[Bot Arena results]].

## Sources
1. [The Deflated Sharpe Ratio (Bailey, Lopez de Prado)](https://papers.ssrn.com/abstract=2460551)
