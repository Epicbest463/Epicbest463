---
tags: [trading, strategy]
updated: 2026-12-23
evidence: mixed
---

# Trend following

**Idea:** buy what is already going up, hold while it lasts, get out when it turns.

## Evidence for
- Liu and Tsyvinski found that crypto returns show momentum: strength tended to continue. ([1](https://ideas.repec.org/a/oup/rfinst/v34y2021i6p2689-2727..html))
- A study using breakouts over many time lengths on the top 20 coins reported strong results after fees. ([2](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=5209907))

## Evidence against
- One re-test of 21 published crypto results got clearly lower scores for that method, and found that slow trend following cut the drops more than it raised returns. ([3](https://dev.to/oluomotoso/we-re-ran-21-published-crypto-trading-results-slow-trend-cut-drawdown-not-return-3h69))
- Another re-test, with its rules fixed in advance, failed in all three periods. ([4](https://github.com/marianbt554/quant-desk/pull/10))

## In my tests
With small-trade fees, every trend bot lost money in the 18-month test. On BTC, ETH and SOL with a 0.05% fee, Golden Cross made money in both tests ($50.77 and $62.07 from $50), but most of the first gain came from ETH.

Best known teacher: [[Rayner Teo]]

## Sources
1. [Risks and Returns of Cryptocurrency (Liu, Tsyvinski)](https://ideas.repec.org/a/oup/rfinst/v34y2021i6p2689-2727..html)
2. [Catching Crypto Trends (Zarattini, Pagani, Barbon)](https://papers.ssrn.com/sol3/papers.cfm?abstract_id=5209907)
3. [We re-ran 21 published crypto trading results (DEV)](https://dev.to/oluomotoso/we-re-ran-21-published-crypto-trading-results-slow-trend-cut-drawdown-not-return-3h69)
4. [Donchian ensemble pre-registered test, failed (GitHub)](https://github.com/marianbt554/quant-desk/pull/10)
