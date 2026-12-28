# Architecture

Everything here is research with fake money. No part can trade, and none may be added that can.

    GeckoTerminal, DexScreener
            |  app/providers      one file per provider, turned into our own form
            v
    app/ingestion (hourly prices)   app/history (past candles)
            |                               |  app/validate: refuse or note bad candles
            v                               v
    PostgreSQL  <---- rebuilt from ---->  data/market, data/candles, data/datasets (files in git)
            |                                       |
            v                                       v
    app/api  /api/v1                          app/bots  (replays the files)
            |
            |-- a browser on the same computer asks the API directly
            '-- app/export saves the same answers into botarena/market.json -> build.mjs -> the page on claude.ai

## Parts and what they may know

| Part | Purpose | Must not know |
|---|---|---|
| `app/chains` | The list of chains, how each provider names them, address rules | Providers' answers |
| `app/providers` | Ask, wait, retry, translate | The database |
| `app/ingestion` | Hourly round, job results, archive files, report for the site | How a provider spells things |
| `app/history` | Past candles, page by page | How a provider spells things |
| `app/validate` | Candle checks. Pure functions | Everything else |
| `app/datasets` | Fixed, versioned selections with a checksum | Who uses them |
| `app/bots` | Frozen rules and the replay | The database and the API |
| `app/collective` | `rules` (frozen before the first trade) and `manager`: findings, market, the shared portfolio and 100 managers with shuffled findings | The database and the API. It reads the bots, never changes them |
| `app/portfolios` | The record of every simulated decision: `ledger` (files), `store` (database) | How a bot decides |
| `app/api` | Questions and answers, `/api/v1` | How data was collected |
| `botarena/market.js` | The only place on the site that knows where market data comes from | How it is shown |

## Decisions

1. **Files are the history, the database is a tool.** The cloud computer is temporary. Losing it loses nothing.
2. **The page gets saved answers.** claude.ai lets a page contact no server. `market.js` gives the same form from the saved copy and from a running API, so a hosted page would need no other change.
3. **No Redis, Celery or TimescaleDB.** A round is about 25 requests and the providers' free limit is the slow part. Jobs run from a schedule, or in the background of the API process. Reconsider with a second worker, or when a query takes over a second.
4. **A job that isn't clean can't say SUCCESS.** The database refuses it.
5. **Nothing is repaired or filled in.** Bad records are kept beside the reason. Missing is null, zero is zero.
6. **Bots are replayed from the files every time.** What they decided is also written down, one file per round in `data/portfolios`. If a replay says something else than the record with the same market data, the job fails and writes nothing. If older market data came in later, the rounds after it are worked out again and `revisions.jsonl` says so.
7. **The API has no sign-in,** so it must listen only on `127.0.0.1`. Add sign-in and limits before hosting it.
8. **The collective has its own money.** It starts at $100 on 2026-12-28 12:00 UTC and reads what the 9 bots find. No table or function moves money between portfolios. Its test is luck with the same rules: 100 managers that get the same findings on other coins.
9. **Everyone is compared from the same moment,** the collective's first round. Nothing is filled in for the time before.

## For the AI research part later

It should ask for a dataset by id, run `validate` first, and name the dataset version and checksum in its result. Ideas are written down before testing, and every try is counted.
