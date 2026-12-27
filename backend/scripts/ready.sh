# Used by collect.sh and candles.sh: sets up what is missing on this computer. STEP says where it stopped if something goes wrong.
VENV=${MARKET_VENV:-/var/tmp/market-venv}
STEP="installing"
[ -x "$VENV/bin/python" ] || { uv venv -q "$VENV" 2>/dev/null || python3 -m venv "$VENV"; }
"$VENV/bin/python" -c "import sqlalchemy, alembic, psycopg, httpx, pydantic_settings, fastapi" 2>/dev/null || uv pip install -q --python "$VENV/bin/python" -r requirements.txt 2>/dev/null || "$VENV/bin/python" -m pip install -q -r requirements.txt
STEP="starting the database"
[ -n "$MARKET_DATABASE_URL" ] || { bash scripts/dev_db.sh >/dev/null; export MARKET_DATABASE_URL=postgresql+psycopg://market@127.0.0.1:5433/market; }
"$VENV/bin/alembic" upgrade head
