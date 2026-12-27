#!/bin/bash
# The hourly round on this computer: sets up what is missing, collects once and leaves a new file in data/market.
# It ends with an error if anything stops it, and says so in botarena/jobs/market.json.
set -eo pipefail
cd "$(dirname "$0")/.."
REPORT=$PWD/../botarena/jobs/market.json
STEP="starting"; DONE=0
trap 'c=$?; if [ $c != 0 ] && [ $DONE = 0 ]; then node scripts/failed.mjs "$REPORT" "The collector stopped while $STEP"; echo "MARKET FAILED while $STEP"; fi; exit $c' EXIT
. scripts/ready.sh
STEP="collecting"; DONE=1   # from here on the job writes its own report
"$VENV/bin/python" -m app.collect --archive ../data/market --report "$REPORT" "$@" && OK=0 || OK=$?
# The website's copy of the data. It isn't kept in git: any computer makes it from the files. Trouble here must not hide what was collected.
"$VENV/bin/python" -m app.export ../botarena/market.json || { rm -f ../botarena/market.json; echo "MARKET EXPORT FAILED"; [ $OK != 0 ] || OK=1; }
exit $OK
