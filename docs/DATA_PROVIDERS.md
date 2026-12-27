# Data providers

No keys are used. Both are free and may change without notice.

| | GeckoTerminal | DexScreener |
|---|---|---|
| Used for | Trending pools, prices, past candles | A second opinion on prices |
| Pace | 25 requests a minute, 15 for past candles | 120 a minute |
| Pools in one request | 30 | 30 |
| Past data | Up to 180 days (measured) | None |
| Known gaps | Says 0 for some market caps | Lacked 4 of 10 BNB pools on December 27 |

Candle downloads are refused ("too many requests") sooner than other questions. It happened once on December 27, when a download and the hourly round ran together.

## Trouble

Each request has a timeout of 20 seconds and up to 5 tries, waiting longer each time or as long as the provider asks. A refusal such as 404 isn't repeated. What still fails is an error in the job, with the reason and how often.

## Which number is shown

GeckoTerminal's, and DexScreener's only where that is missing. The source is always given. A difference of more than 5% is noted as `providers_disagree`.

## Adding

- **A chain:** one entry in `app/chains/registry.py`, with each provider's name for it.
- **A provider:** one file in `app/providers` with `pools(chain, addresses)`, and `trending` or `candles` if it has them. Add its name to the registry, and test it with made-up answers.
