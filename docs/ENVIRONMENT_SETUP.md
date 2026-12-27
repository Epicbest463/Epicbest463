# Setup

Needs Python 3.13, Node 22 and PostgreSQL 16 or newer. `scripts/collect.sh` does all of this by itself on a new cloud computer.

    cd backend
    python3 -m venv .venv && . .venv/bin/activate
    pip install -r requirements.txt pytest
    scripts/dev_db.sh                 # a private PostgreSQL on port 5433. It prints two addresses
    cp .env.example .env              # put the first address in it
    alembic upgrade head
    scripts/collect.sh                # one round, about 2 minutes
    cd ../botarena && node build.mjs  # makes index.html
    cd ../backend && uvicorn app.api.main:app --host 127.0.0.1    # http://127.0.0.1:8000 is the site with the live API

| Variable | Needed | Meaning |
|---|---|---|
| `MARKET_DATABASE_URL` | For everything but the scripts | `postgresql+psycopg://user@host:port/name` |
| `MARKET_DATA_DIR` | No | Where the history files are. Normally `data/` |
| `MARKET_SITE_FILE` | No | The page shown at `/`. Normally `botarena/index.html` |
| `MARKET_PGDATA`, `MARKET_VENV` | No | Where the scripts keep the database and the packages |
| `MARKET_TEST_DATABASE_URL` | For tests | Must end in `_test`, because the tests empty it |

There are no keys. If one is ever needed, it goes in an environment variable and never in git: this repository is public.
