# Market data backend

Collects market data for the Bot arena every hour, checks it, and keeps it. Research only: there is no code here that can trade, and there never should be.

## How it works

    scripts/collect.sh (hourly) -> app/collect.py
      1. restore   the newest files in data/market go into PostgreSQL, if they aren't there yet
      2. find      start following a few pools that are trending now
      3. observe   ask GeckoTerminal and DexScreener about every pool we follow
      4. compare   note prices that differ by more than 5%
      5. archive   write the round to one file in data/market
      6. report    write botarena/jobs/market.json, which the site shows under Data check

| Folder | Job |
|---|---|
| `app/chains` | The chain registry and address rules. The only place that knows how chains differ |
| `app/providers` | One file per provider, turning its answer into our own form. Pauses, timeouts and retries are in `base.py` |
| `app/ingestion` | The round itself, saving, the archive files and the report |
| `app/assets` | Coins and the history of their names |
| `app/history`, `app/validate` | Past candles and their checks |
| `app/datasets` | Fixed, versioned selections of the data |
| `app/bots` | The market bots: frozen rules, replayed from the files |
| `app/api` | FastAPI, see `docs/API_DOCUMENTATION.md` |
| `app/export.py` | Saves the API's answers for the website |
| `migrations` | The database tables |

## Results of a job

| Result | Meaning |
|---|---|
| `SUCCESS` | Every request worked and something was saved |
| `PARTIAL_SUCCESS` | Something was saved, but a request failed for good or a record was unusable |
| `FAILED` | Nothing was saved, or it was stopped halfway |
| `SKIPPED` | There was nothing to do, or another round was busy. The reason is always given |

There is one record per provider and chain, in `ingestion_runs`. The database itself refuses a `SUCCESS` with errors or with nothing saved.
A pool that a provider leaves out of a good answer is counted as `missing` and noted, but isn't an error: dead coins disappear.

## Rules for the data

- A coin is a chain plus an address. Symbols are labels, since many coins share one.
- `NULL` means the provider didn't say. Zero means it said zero.
- Prices are exact decimals. Times are UTC. Each row says who said it, when, and in which round.
- `asset_id` says which coin a price is of, because providers can list the two coins of a pool in a different order.
- Unusable records are kept in `data_quality_checks` as they arrived. Nothing is repaired.

## Decisions

- **No Redis, Celery or TimescaleDB.** One round is about 25 requests, and the free limit is the slow part. A schedule and one lock are enough.
- **The files are the history, the database is the tool.** The cloud computer this runs on is temporary, so its database is too. It can be rebuilt from `data/market` at any time.
- **Pools are followed for 7 days from when they are found**, also if they die. Up to 40 per chain: 10 at first, then 1 new one an hour.

## Limits to remember when using the data

- **Only trending pools are followed.** They were already popular when found, so results from them don't hold for all coins.
- One look per hour. Fast moves between two looks are not seen.
- The schedule can miss an hour. A gap stays a gap.
- When a pool trends, its price often already went up. A test must start from `first_seen_at`, never earlier.
- DexScreener's market cap is often the same as its fully diluted value. GeckoTerminal sometimes says zero for a coin that has a price; that is kept and noted.
- The files will take roughly 300 MB a year (estimate). They will need a better place than git before that.

## Commands

    scripts/dev_db.sh                      # a private PostgreSQL on port 5433
    cp .env.example .env                   # then put in the address it printed
    pip install -r requirements.txt pytest
    alembic upgrade head
    python -m app.collect --archive ../data/market --report ../botarena/jobs/market.json
    uvicorn app.api.main:app --host 127.0.0.1
    MARKET_TEST_DATABASE_URL=...market_test pytest
