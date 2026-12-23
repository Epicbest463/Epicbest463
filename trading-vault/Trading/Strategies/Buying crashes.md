---
tags: [trading, strategy]
updated: 2026-12-23
evidence: mixed
---

# Buying crashes

**Idea:** after a huge one-day drop, scared sellers push the price too low and it bounces.

## Evidence
- One study found Bitcoin tends to reverse after big drops, at several sizes and time frames. ([1](https://www.aijmr.com/papers/2026/4/1493.pdf))
- Another found a small average bounce, about 0.48% within two hours. ([2](https://www.tandfonline.com/doi/full/10.1080/15140326.2022.2151253)) That's far less than FOMO's small-trade fees.
- A third found the opposite: big moves kept going until the end of the day. ([3](https://link.springer.com/article/10.1007/s11408-020-00357-1))

## In my tests: Crash Catcher
Buys after a 15% drop in a day. Sells at +12%, at −12%, or after 7 days.

| | Past 18 months | Last 6 months |
|---|---|---|
| Normal | $53.15 | $52.06 |
| Trigger at 12% instead | $30.10 | $48.20 |
| Trades 4 hours late | $48.70 | $51.80 |

> [!warning] It may be luck
> 60 trades sounds like a lot, but they came from only about 25 days. Coins crash together, so it's closer to 25 bets.

Also see: [[How backtests lie]]

## Sources
1. [Reversals after extreme Bitcoin moves (AIJMR)](https://www.aijmr.com/papers/2026/4/1493.pdf)
2. [Intraday Bitcoin price shocks](https://www.tandfonline.com/doi/full/10.1080/15140326.2022.2151253)
3. [Momentum after one-day abnormal returns](https://link.springer.com/article/10.1007/s11408-020-00357-1)
