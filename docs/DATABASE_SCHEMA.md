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

`GET /ingestion/jobs` shows a job's `processed` (received), `saved`, `rejected` (unusable) and `missing` (left out of a good answer).

## What the database itself refuses

- A `SUCCESS` with errors or with nothing saved, a `PARTIAL_SUCCESS`, `FAILED` or `SKIPPED` without a reason, a finished job without an end time.
- Candles with a high below or a low above another price, prices at or below zero, NaN, infinity, negative volume, unknown timeframes.
- The same observation or candle twice, the same address twice on one chain, a pool of one coin.

## Migrations

    alembic upgrade head       # newest
    alembic downgrade -1       # one step back
    alembic check              # do the models and the migrations agree?

`0001` makes all tables, `0002` adds the settings of a job, `0003` the chains of each provider. The tests go down to nothing and up again. Monthly parts of `market_candles` are made when needed (`app/partitions.py`).
