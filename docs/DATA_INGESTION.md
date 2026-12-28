# Collecting data

| Job | When | Command | Result |
|---|---|---|---|
| Prices now | Hourly | `backend/scripts/collect.sh` | `data/market/...`, `botarena/jobs/market.json` |
| Past prices | Daily, 7 days back, 1 hour candles | `backend/scripts/candles.sh` | `data/candles/...`, `botarena/jobs/candles.json` |
| Which chains the providers have | Once a day, with the hourly round | `python -m app.discover` | `data/providers.json`, `botarena/jobs/chains.json` |
| What the bots decided | After every hourly round | `python -m app.portfolios.run` | `data/portfolios/...`, `botarena/jobs/portfolios.json` |

`python -m app.backfill` has the same options for other timeframes (`5m`, `15m`, `1h`, `4h`, `1d`), chains and periods. Running it again saves nothing twice.

## Results

`SUCCESS`, `PARTIAL_SUCCESS`, `FAILED`, `SKIPPED`: see `backend/README.md`. A stopped job becomes `FAILED`. What was saved before trouble stays saved.

## Checks

| Check | Meaning | What happens |
|---|---|---|
| `missing_value`, `not_a_number`, `negative_or_zero`, `invalid_ohlc`, `wrong_timestamp`, `bad_record` | Can't be right | Not saved. Kept with the reason |
| `conflicting_duplicate` | The same candle twice with different values | The first is saved |
| `changed_later` | A saved candle is different now | The first version stays |
| `duplicate`, `wrong_order` | Harmless, but odd | Noted |
| `missing_candles`, `incomplete_period` | Hours without a candle. Often nobody traded | Noted, never filled |
| `stale`, `odd_jump` | The newest candle is old, or the price moved more than 10 times in one candle | Noted |
| `providers_disagree`, `not_listed`, `zero_market_cap` | From the hourly round | Noted |

A candle that isn't finished yet is left out.

## Before using the data for a test

- Only trending pools are followed, for 7 days, also if they die. Results don't hold for all coins.
- **Start a test at `first_seen_at`.** Candles from before that belong to a coin we only know because it went up.
- Make a dataset and write down its version and checksum.
