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
# Once a day: which chains do the providers have? The report's own time says when that was, because git changes file dates.
if node -e 'try { process.exit(Date.now() - JSON.parse(require("fs").readFileSync("../botarena/jobs/chains.json")).lastTry < 20 * 36e5 ? 1 : 0) } catch { process.exit(0) }'; then
  "$VENV/bin/python" -m app.discover --data ../data --report ../botarena/jobs/chains.json || true   # it reports its own trouble, and prices matter more
fi
# What the bots decided with these prices. It reports its own trouble in botarena/jobs/portfolios.json.
"$VENV/bin/python" -m app.portfolios.run --data ../data --report ../botarena/jobs/portfolios.json || true
# The website's copy of the data. It isn't kept in git: any computer makes it from the files. Trouble here must not hide what was collected.
"$VENV/bin/python" -m app.export ../botarena/market.json || { rm -f ../botarena/market.json; echo "MARKET EXPORT FAILED"; [ $OK != 0 ] || OK=1; }
exit $OK
