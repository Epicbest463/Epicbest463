# Working on this project

    cd backend && MARKET_TEST_DATABASE_URL=... pytest -q                              # backend
    node --test botarena/job.test.mjs botarena/market.test.mjs                        # site, quick
    node botarena/build.mjs && node --test botarena/arena.test.mjs                    # site, all strategies

GitHub runs the backend tests and the quick site tests on every push. Tests use made-up answers and never ask a real provider.

## Rules

1. Fake money only. No wallets, brokers or orders.
2. Never invent, repair or fill in data. A failure must look like one.
3. Rules of a running test are frozen: `engine.js`, `hundred.js`, `month.js`, `memes.js`, `copy.js`, and `backend/app/bots/rules.py`, which a test guards by its checksum. Add a new bot with a later start instead of changing one.
4. The page asks `marketApi()` in `botarena/market.js`, never a provider.
5. A change of the tables needs a migration: `alembic revision --autogenerate -m "..."`, then read it.
6. `botarena/index.html` and `botarena/market.json` are built. Don't commit a rebuild.
