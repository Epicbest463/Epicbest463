# Phase 1: project audit and plan

Audited December 27, 2026, on branch `claude/zealous-planck-lq4e92`. No code was changed for this audit.
"Measured" means it was run or requested during the audit. "Read" means it was seen in the code. "Estimate" is marked as such.

## Decisions since the audit

- December 27, 2026: the smaller version was approved, with option A (section 5). Order: honest job results, then collecting history, then the API and the site.
- Every job reports `SUCCESS`, `PARTIAL_SUCCESS`, `FAILED` or `SKIPPED`. This replaces the names in section 6.
- **Where the page runs (checked again):** only on claude.ai, which blocks requests to other servers. That is a limit of claude.ai, not of the page.
  The same page hosted elsewhere, such as on GitHub Pages, can call an API that allows it, and can read `data/` straight from this public repository
  (GitHub answers with `access-control-allow-origin: *`, measured). GitHub Pages is switched on for this repository, but Bot arena isn't there.
  A hosted copy would lose claude.ai's saved practice orders, sign-in and Ask Claude, and anyone could open it.
- Problems 1, 2 (for the new collector) and 3 in section 3 are solved. Problem 6 has a workflow in `.github/workflows/tests.yml`.

## Summary

- The project has **no backend, no server database and no API**. It is one HTML file built by Node scripts, plus JSON files in git.
- The research part is good and worth keeping: 100 strategies, one shared simulator, look-ahead tests, delisted coins, an experiment journal.
- The market data part is weak: Solana only for on-chain coins, no source stored with each record, prices stored as floats, results kept in JSON files.
- **Blocker:** the live page is a claude.ai artifact. Its security policy blocks requests to every other server, so it can't call a new backend.
  Part 9 of the brief can't be met on the current page as written. Section 5 gives the options.
- **Limit:** GeckoTerminal's free service only gives the last 180 days (measured). DexScreener returned current values and no candles.
- Recommendation: build a smaller Phase 1 (section 6), in Python with FastAPI and PostgreSQL. Leave out Redis, Celery, TimescaleDB and Polars
  until something measured needs them.

## 1. What exists

| # | Question | Answer |
|---|---|---|
| 1 | Frontend framework | None. Plain JavaScript, CSS and HTML in `page.html` (1,038 lines, 220 KB), with no package manager file |
| 2 | Backend | None. Node 22 scripts (`.mjs`), started by hand or by a schedule. No npm packages are used |
| 3 | Database | None on a server. The artifact's own small database holds practice orders and tested ideas. The rest is JSON files in git |
| 4 | Schemas | None declared. Artifact paths: `data/users/<viewer>` (orders) and `data/users/<viewer>/lists/ideas`. JSON shapes are in section 2 |
| 5 | API endpoints | None |
| 6 | Sign-in | None of its own. claude.ai identifies the viewer (`claude.use("user")`) |
| 7 | AI | "Ask Claude" on the page, answering from saved results, with a check that flags numbers not in the sources. A scheduled Claude session writes daily ideas |
| 8 | Market data | Binance public data, GeckoTerminal, DexScreener, GoPlus (danger signs), Hyperliquid (Copy Test, price cross-check). No keys needed |
| 9 | Background jobs | Two Claude schedules use this folder: hourly (`hourly.sh`) and daily. A third checks `paperbot/` on another branch |
| 10 | Charts | Own SVG code in `page.html` (`chartBoard`, `lines`, `bars`). No library |
| 11 | Configuration | None: no `.env`, no secrets, no `.gitignore`, no automatic test run on GitHub |
| 12 | Deployment | `build.mjs` packs everything into `index.html` (1.8 MB), which is uploaded to a private claude.ai artifact |

Other branches: `claude/nifty-brahmagupta-3x7usm` has an older bot (`paperbot/`, Python and Node). `claude/eloquent-ramanujan-fpcqns` is unrelated.

### The pages named in the brief

| Brief | Where it is now |
|---|---|
| Dashboard | Home, `#today` |
| Discover | Now part of Tests: `#lab/fact`, `#lab/idea`, `#lab/ask` |
| Bot Arena | The whole site. The bots are under `#strategies` |
| Strategy experiments | `#tests/copy`, `/crash`, `/hours`, `/knock`, `/other` |
| Historical rounds | 30-Day Race, `#month` (24 past rounds and the live one) |
| Trading journal | Experiments: `#lab/log`. Own trades: Practice |
| Simulated portfolio | `#practice`, three accounts of a fake $100 |
| AI integrations | `#lab/ask` and the daily ideas |

## 2. Stored data

| File | Holds | Can it be rebuilt? |
|---|---|---|
| `memes.json` | Meme coin batches, danger signs, survival checks | **No** |
| `copy.json` | Copy Test traders and copied accounts | **No** |
| `journal.json`, `factory.json` | Experiments and tested ideas, failures included | **No**, it is a record |
| `lab.json`, `thousand.json`, `crash.json`, `hours.json`, `notes.json` | Results of finished studies | In theory, but reruns are forbidden during the live test |
| `costs.json`, `icons.json` | Trading costs, icons | Yes |
| 4-hour candles since 2019 (242 MB) | 725 coins, 203 delisted | Yes, about 6 minutes. Not in git |

## 3. Problems found

Most serious first.

1. **A failed hourly update looks like a success.** In `hourly.sh`, a crash in `memes.mjs` prints a line, then the script carries on and exits with 0.
   If it crashes after printing one matching line, not even that warning appears. The brief forbids this.
2. **Solana is hard-coded** in `memes.mjs`: in the web addresses and in how ids are cut. No record says which chain it is on.
3. **Meme coin records don't say which provider a value came from.** (`data.mjs` does this well for Binance: source, time, checksum, problems.)
4. **Prices are floats**, and downloaded candles are 32-bit. Good enough for percentage results, not for exact records.
5. **The database is a file in git.** Every hourly change adds a commit, and two jobs write to one branch.
6. **No tests run automatically.** 45 tests exist, but someone has to start them. None covers a provider timeout, a rate limit or a broken answer.
7. **The hourly job saves data but can't update the page** until its owner approves that once.
8. **`page.html` is one very large file** with long lines, so changes are risky.

## 4. Providers

| | GeckoTerminal | DexScreener | Birdeye | Helius |
|---|---|---|---|---|
| Solana, Ethereum, BNB Chain, Base | Yes, measured | Yes, measured | Not tested | Solana-focused, not tested |
| Arbitrum, Polygon, Avalanche, Optimism | Listed, measured | Not tested | Not tested | Not tested |
| Candles | Yes, last 180 days | None in the answers | Not tested | Not tested |
| Pool money, volume | Yes | Yes | Not tested | Not tested |
| Key needed | No | No | Yes, as far as known | Yes, as far as known |
| Limit | About 30 requests a minute in our use. Refusals (429) seen today | None hit in our use | Not tested | Not tested |

**Choice: GeckoTerminal and DexScreener.** Both work without a key and are already in use. Birdeye and Helius are blocked by this environment's
network settings and were not tested.

Measured on the largest pool of the first page, on each of the four chains:

- The two services agreed on price within about 0.8%, and on pool money within about 1.5%. A cross-check is realistic.
- They name chains differently (`eth` and `ethereum`), which is why the chain registry is needed.
- One price came with 62 decimals, so the database needs `NUMERIC` without a fixed size.
- Asking for candles older than 180 days gives error 401 with a message about paid plans.

What this means:

- Only one of the two providers can supply past candles. The second can confirm current values, not old ones.
- Longer on-chain history has to be collected from now on, or paid for. Starting early is worth more than building more.
- Pools that died before we started collecting are easy to miss. Every dataset must say so (survivorship bias).
- Binance stays the source for long history of listed coins. It should become a third adapter later, not be replaced.

## 5. Decision needed: where does it run?

A backend with a database needs a computer that stays on. This cloud environment is thrown away when idle, so it can build and test but not host.

| Option | Page | Runs | Cost | Judgement |
|---|---|---|---|---|
| **A. Collector plus export** | Current page stays on claude.ai | Started on a schedule; writes a snapshot that `build.mjs` packs into the page | None beyond current use | **Recommended first.** The page shows new data without calling a server, so "live" means "at the last update" |
| B. Own computer | A local copy of the page calls the local API | While that computer is on | None | Good second step. Meets Part 9 in full. Gaps when it is off |
| C. Rented server | Page moves off claude.ai | Always | A monthly bill (not priced here) and an account that may have an age rule | Not yet. The page would lose its claude.ai database, sign-in and Ask Claude, which would need replacing |

The same code serves all three. In option A the database has to survive between runs, so each run also saves compact files as a backup.

## 6. Proposed Phase 1

### Compared with the brief

| Brief | Proposal | Why |
|---|---|---|
| Python, FastAPI, Pydantic, SQLAlchemy, Alembic, PostgreSQL | **Yes** | Good fit. PostgreSQL 16 is installed here |
| Celery and Redis | **Not now.** A job table in PostgreSQL and one worker | The slow part is a provider limit of about 30 requests a minute. More workers can't speed that up |
| TimescaleDB | **Not now.** Plain tables, with candles split by month | Estimate: 1,000 pools of hourly candles are about 9 million rows a year, which PostgreSQL handles |
| Pandas, NumPy, Polars | NumPy and Pandas only where used | Three tools for one job is an unneeded dependency |
| 12 tables, 22 endpoints | **Yes**, in stages | |
| 4 chains, 4 more later | **Yes.** All 8 in the registry, 4 switched on | |
| Accounts and sign-in | None. The API only listens on the same computer | Nothing in Phase 1 is meant for the public |

### Rules that prevent wrong data

- An asset is `(chain, canonical address)`. Ethereum-style addresses are stored in lower case. Solana addresses keep their capitals, since they matter.
- Native coins get the fixed name `native`, never a zero address that another provider may write differently.
- A candle is unique by `(pool, provider, timeframe, open time)`. A changed value for a finished candle is recorded, not silently overwritten.
- The unfinished last candle is never stored as finished.
- Two times on every record: when it happened and when we saw it. A backtest may only use what had been seen by then.
- Failed records go to `data_quality_checks` with the reason. Nothing is filled in.
- A job ends as `succeeded`, `partial` or `failed`. Zero records received is never `succeeded` without a stated reason.
- "Live" needs a maximum age. Past it, the API says `stale`.

### Folder layout

    backend/app/{api,chains,assets,providers,ingestion,normalize,validate,history,live,datasets,jobs,monitoring}
    backend/migrations    backend/tests    docs/

`botarena/` stays where it is. The strategies are **not** copied to Python: two versions of the same rule would drift apart.

### Stages, each tested before the next

| Stage | Contents | Done when |
|---|---|---|
| 0 | Fix the hourly job hiding failures. Tests run automatically on GitHub | A forced crash shows as failed |
| 1 | Backend skeleton, chain registry, database, migrations | Migrations go up, down and up again. The same address on two chains gives two assets |
| 2 | GeckoTerminal and DexScreener adapters | Recorded answers, timeouts, 429s and broken answers are all tested without the internet |
| 3 | Past candles: jobs, paging, checks, no duplicates | The same job run twice adds no rows. A crash halfway can continue |
| 4 | Current snapshots, provider health, stale data | An old price is never shown as live |
| 5 | API and versioned datasets | All 22 endpoints tested. A dataset version never changes |
| 6 | Connection to the site | One new "Market data" part with loading, error, empty and old-data states |
| 7 | Remaining documents and the completion report | Each acceptance point has evidence or is marked not met |

### Must not be touched

The live tests run until February 18 to 20, 2027. Until then, no change to strategy rules, start dates, the meme coin picking rules, the Copy Test
traders or the idea rules. The new collector runs beside `memes.mjs`. It can replace it only after both gave the same results for a while.

### Acceptance points that need a changed meaning

- "The existing frontend can retrieve backend data": in option A through an export, in option B directly.
- "Historical market data from two providers": candles from GeckoTerminal only, unless Binance is added as a third adapter.

## 7. Risks

- **More data does not mean a strategy that works.** So far none of 100 strategies, 10,000 generated bots, 19 crash bots or 17 new ideas is proven.
  102 finished meme coin trades lost $21.99 per $100 on average. This backend gives better evidence, not profit.
- AI agents testing many ideas on the same data will find lucky ones. Phase 2 needs the present rules: write the idea first, one test each, count
  every try, and trust only new prices.
- Free services can change their limits or stop. The adapters soften this but can't remove it.
- The terms of the free services for storing data were not reviewed.

## 8. Not checked

The brief's hosting costs, any paid data plan, the claude.ai database's contents, and whether the providers' numbers are correct (only that they agree).
