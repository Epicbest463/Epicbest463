#!/bin/bash
# The hourly round on this computer: sets up what is missing, collects once and leaves a new file in data/market.
# It ends with an error if anything stops it, and says so in botarena/jobs/market.json.
set -eo pipefail
cd "$(dirname "$0")/.."
REPORT=$PWD/../botarena/jobs/market.json VENV=${MARKET_VENV:-/var/tmp/market-venv}
STEP="starting"; DONE=0
trap 'c=$?; if [ $c != 0 ] && [ $DONE = 0 ]; then node scripts/failed.mjs "$REPORT" "The collector stopped while $STEP"; echo "MARKET FAILED while $STEP"; fi; exit $c' EXIT
STEP="installing"
[ -x "$VENV/bin/python" ] || { uv venv -q "$VENV" 2>/dev/null || python3 -m venv "$VENV"; }
"$VENV/bin/python" -c "import sqlalchemy, alembic, psycopg, httpx, pydantic_settings" 2>/dev/null || uv pip install -q --python "$VENV/bin/python" -r requirements.txt 2>/dev/null || "$VENV/bin/python" -m pip install -q -r requirements.txt
STEP="starting the database"
[ -n "$MARKET_DATABASE_URL" ] || { bash scripts/dev_db.sh >/dev/null; export MARKET_DATABASE_URL=postgresql+psycopg://market@127.0.0.1:5433/market; }
"$VENV/bin/alembic" upgrade head
STEP="collecting"; DONE=1   # from here on the job writes its own report
"$VENV/bin/python" -m app.collect --archive ../data/market --report "$REPORT" "$@"
