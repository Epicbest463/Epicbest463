# Data providers

No keys are used. Both are free and may change without notice.

| | GeckoTerminal | DexScreener |
|---|---|---|
| Used for | Trending pools, prices, past candles | A second opinion on prices |
| Pace | 25 requests a minute, 15 for past candles | 120 a minute |
| Pools in one request | 30 | 30 |
| Which chains it has | Gives its full list (224 on December 27) | Gives no list, so each chain we know is tested with a coin that surely trades there |
| Past data | Up to 180 days (measured) | None |
| Known gaps | Says 0 for some market caps | Lacked 4 of 10 BNB pools on December 27 |

Candle downloads are refused ("too many requests") sooner than other questions. It happened once on December 27, when a download and the hourly round ran together.

## Trouble

Each request has a timeout of 20 seconds and up to 5 tries, waiting longer each time or as long as the provider asks. A refusal such as 404 isn't repeated. What still fails is an error in the job, with the reason and how often.

## Which number is shown

GeckoTerminal's, and DexScreener's only where that is missing. The source is always given. A difference of more than 5% is noted as `providers_disagree`.

## Raw answers and our own form

`app/providers/raw` holds each provider's answers exactly as they are sent, as Pydantic models. A field of an unexpected type is refused by name. The provider file turns that into `Observation`, the only form the rest of the app sees. A test makes sure nothing outside `app/providers` uses the raw forms.

## Which chains they have

`app/chains/discover.py` runs once a day. It checks that our names for the chains still work, and counts what else a provider has. The result is in `data/providers.json`, `GET /system/providers` and on the site. A chain is never switched on by itself.

## Adding

- **A chain:** one entry in `app/chains/registry.py`, with each provider's name for it (see `data/providers.json`) and its wrapped native coin.
- **A provider:** one file in `app/providers` with `pools(chain, addresses)`, and `trending` or `candles` if it has them. Add its name to the registry, and test it with made-up answers.
