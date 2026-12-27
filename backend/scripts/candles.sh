#!/bin/bash
# Once a day: the past week of hourly prices of every pool we follow, into data/candles, and a fresh copy for the website.
# About 2.5 seconds per pool, because of the free limit. It ends with an error if anything stops it, and says so in botarena/jobs/candles.json.
set -eo pipefail
cd "$(dirname "$0")/.."
REPORT=$PWD/../botarena/jobs/candles.json
STEP="starting"; DONE=0
trap 'c=$?; if [ $c != 0 ] && [ $DONE = 0 ]; then node scripts/failed.mjs "$REPORT" "The download stopped while $STEP" "Past prices" 24; echo "CANDLES FAILED while $STEP"; fi; exit $c' EXIT
. scripts/ready.sh
STEP="downloading"; DONE=1
"$VENV/bin/python" -m app.backfill --data ../data --report "$REPORT" "$@" && OK=0 || OK=$?
"$VENV/bin/python" -m app.export ../botarena/market.json || { rm -f ../botarena/market.json; echo "MARKET EXPORT FAILED"; [ $OK != 0 ] || OK=1; }
exit $OK
