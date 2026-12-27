# Phase 1: completion report

December 27, 2026. The smaller version agreed on that day: Python, FastAPI and PostgreSQL, two providers, four chains, no Redis, Celery or TimescaleDB.

## The brief's finish line

| Must be true | State | Shown by |
|---|---|---|
| Project audited, architecture documented | Done | `PHASE_1_AUDIT_AND_PLAN.md`, `ARCHITECTURE.md` |
| Migrations work, also backwards | Done | `test_migrations_go_down_and_up_and_match_the_code` |
| Several chains, coins told apart across them | Done | 8 chains known, 4 collected. `test_same_address_on_two_chains_is_two_coins` |
| Two providers | Done | GeckoTerminal, DexScreener. Each reports which chains it has, and raw answers have their own models |
| Past data | Done | 5,461 hourly candles of 40 pools, 7 days, from one real download |
| Live observations | Done | First unattended round December 27, 06:50 UTC: 84 of 88 records saved, 4 not listed by DexScreener |
| Normalization, checks, job results | Done | `docs/DATA_INGESTION.md` |
| API | Done | All 22 methods of the brief and one for the bots. No sign-in, for one computer only |
| The site gets backend data | Done, in two ways | Live from the API on the same computer. On claude.ai from the API's saved answers, because that page can contact no server |
| Tests pass | Done | 166 backend and 53 site tests. GitHub runs the backend tests and 8 of the site tests |
| Nothing old broken | Done | 88 of 88 page checks. No page or test was removed |

## Tried for real

- Rebuilding an empty database from the files gives the same 5,461 candles, digit for digit.
- The Market page with the live API, the saved copy, no server, a server without a database, and old data.
- A provider refusal: the first big download was `PARTIAL_SUCCESS` because GeckoTerminal refused one request on Base. The missing part was fetched afterwards. Downloads now ask more slowly.

## Limits

- **Only trending pools.** Results don't hold for all coins. Tests must start at `first_seen_at`.
- One look per hour, and only when the scheduled session runs. A missed hour stays missing.
- Past candles come from one provider only. DexScreener has none.
- The claude.ai page is as old as its last update.
- History files grow by roughly 300 MB a year (estimate), too much for git in the long run.
- Jobs started through the API run in the API process, not in a separate worker.

## Phase 2, first step

Nine bots with frozen rules and a fake $100 each, against 100 random bots, from December 28, 2026 for 28 days (`backend/app/bots`). Not built: a multi-agent engine that invents and tests strategies on this data. It needs weeks of history first, or it would only find luck.
