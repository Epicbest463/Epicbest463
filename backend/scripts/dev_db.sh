#!/bin/bash
# Starts a private PostgreSQL for development on port 5433, reachable only from this computer. Run it again any time.
set -e
DIR=${MARKET_PGDATA:-/var/tmp/market-pg}
BIN=$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | tail -1); BIN=${BIN:-$(dirname "$(command -v initdb)")}
as() { if [ "$(id -u)" = 0 ]; then runuser -u postgres -- "$@"; else "$@"; fi; }
if [ ! -d "$DIR" ]; then mkdir -p "$DIR"; [ "$(id -u)" = 0 ] && chown postgres "$DIR"; as "$BIN/initdb" -D "$DIR" -U market --auth=trust -E UTF8 >/dev/null; fi
"$BIN/pg_isready" -q -h 127.0.0.1 -p 5433 || as "$BIN/pg_ctl" -D "$DIR" -w -l "$DIR/log" -o "-p 5433 -k /tmp -c listen_addresses=127.0.0.1" start >/dev/null
for db in market market_test; do as "$BIN/psql" -h 127.0.0.1 -p 5433 -U market -d postgres -tAc "SELECT 1 FROM pg_database WHERE datname='$db'" | grep -q 1 || as "$BIN/createdb" -h 127.0.0.1 -p 5433 -U market $db; done
echo "MARKET_DATABASE_URL=postgresql+psycopg://market@127.0.0.1:5433/market"
echo "MARKET_TEST_DATABASE_URL=postgresql+psycopg://market@127.0.0.1:5433/market_test"
