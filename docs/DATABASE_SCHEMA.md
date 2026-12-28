# Database

PostgreSQL 16 or newer. Models: `backend/app/models.py`. Migrations: `backend/migrations`. Ids are UUIDs, times are UTC, money is exact (`numeric` without a fixed size).

| Table | Holds | One row per |
|---|---|---|
| `chains` | Slug, name, family (`evm` or `solana`), on or off | Chain |
| `providers`, `provider_networks` | Providers with the chains they said they have, and how each names each of our chains | Provider, and provider + chain |
| `assets` | Coins: address, symbol, name, decimals | Chain + address |
| `asset_metadata_history` | Changes of a name, symbol or decimals, and who said it | Change |
| `venues` | Exchanges on a chain | Chain + exchange |
| `pools` | Address, both coins, when found and how, `followed_until` | Chain + address |
| `ingestion_runs` | Every job: provider, chain, status, times, counts, errors, settings (`params`) | Job + provider + chain |
| `market_snapshots` | What a provider said at one moment | Pool + provider + time |
| `market_candles` | Past candles, split by month | Pool + provider + timeframe + open time |
| `data_quality_checks` | Every problem, with the record as it arrived | Problem |
| `datasets` | Fixed selections: definition, checksum, row count, known limits | Name + version |

Simulated results have their own tables. Market tables never point at them.

| Table | Holds | One row per |
|---|---|---|
| `portfolios` | One pot of fake money: a bot's or the collective's | Portfolio |
| `decisions` | Every choice to buy, sell or do nothing, with the reason, the numbers it saw and how it ended | Portfolio + number |
| `positions` | A coin held by one portfolio: units, cost, what it brought | Portfolio + the decision that opened it |
| `simulated_trades` | A filled order: real price, fee, money lost to a small pool, cash after | Portfolio + decision |
| `portfolio_values` | Cash, holdings, realized, unrealized and costs | Portfolio + round |
| `market_conditions` | Rising, falling, mixed or unknown, from the real prices of that round | Round |
| `findings` | A coin that fits a bot's rule, also when the bot has no room for it | Round + bot + pool |

They are made again from the files after every round, all or nothing.

`GET /ingestion/jobs` shows a job's `processed` (received), `saved`, `rejected` (unusable) and `missing` (left out of a good answer).

## What the database itself refuses

- A `SUCCESS` with errors or with nothing saved, a `PARTIAL_SUCCESS`, `FAILED` or `SKIPPED` without a reason, a finished job without an end time.
- Candles with a high below or a low above another price, prices at or below zero, NaN, infinity, negative volume, unknown timeframes.
- The same observation or candle twice, the same address twice on one chain, a pool of one coin.
- A trade that uses another portfolio's decision or coin, an order filled twice, the same coin held twice by one portfolio, cash below zero.
- A value where cash + holdings is not start + realized + unrealized, a trade whose fee and loss don't explain the money.

## Migrations

    alembic upgrade head       # newest
    alembic downgrade -1       # one step back
    alembic check              # do the models and the migrations agree?

`0001` makes all tables, `0002` adds the settings of a job, `0003` the chains of each provider, `0004` the simulated portfolios, `0005` findings and market conditions. The tests go down to nothing and up again. Monthly parts of `market_candles` are made when needed (`app/partitions.py`).
