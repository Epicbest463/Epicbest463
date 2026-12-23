---
tags: [trading, evidence, my-test]
updated: 2026-12-23
evidence: my test
---

# TJR model test

**My test**, December 23, 2026. I wrote the rules before seeing any result and ran them once.

## Rules
- BTC, ETH and SOL, 5-minute candles, June 2025 to December 2026, weekdays only
- Levels: yesterday's high and low, plus the Asia and London session highs and lows
- 9:30 to 11:00 AM New York time: wait for a sweep, then a break of structure, then a fair value gap
- Enter when price returns to the gap. Stop past the sweep, target 2-to-1, out by 4 PM
- Buys and shorts, one trade a day at most

## Results
| | Trades | Won | Average per trade |
|---|---|---|---|
| TJR-style rules | 305 | **32.8%** | −0.07R |
| Random entries, same stops and targets | 6,100 | **36.3%** | −0.02R |

By coin: BTC −0.21R, ETH −0.02R, SOL +0.04R. The difference from random is small enough to be chance, so the fair reading is **"no edge found"**, not "worse than random".

## After fees
The typical stop was only 0.58% away. FOMO's small-trade round trip of about 3.9% is **more than six times the whole amount you're risking**. This style can't work there, even with a real edge. Even a 0.1% round trip made the average −0.27R.

> [!note] What this doesn't prove
> He mostly teaches index futures, not crypto. He also makes judgment calls that strict rules can't copy, and I built this from write-ups, not his videos.

The code is `research/sweep-model-test.mjs` in the project. Related: [[TJR]] · [[Smart money concepts]]
