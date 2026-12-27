#!/bin/bash
# The hourly update: newest meme coin results, saved to GitHub, and a fresh index.html to put on the site.
set -e
cd "$(dirname "$0")"
B=claude/zealous-planck-lq4e92
git checkout -q -- index.html
git fetch -q origin $B && git checkout -q $B && git merge -q --ff-only origin/$B
# A failure must look like one: save what was finished before it, then stop with an error.
OUT=$(node memes.mjs hour 2>&1) && OK=1 || OK=0
echo "$OUT" | grep -E "^JOB |HOURLY|STILL ALIVE|All meme coins, Sell after 12|Newest batch" || true
git add memes.json jobs/memes.json
if ! git diff --cached --quiet; then
  git commit -q -m "Bot arena: hourly meme coin update"
  git push -q origin $B || { git fetch -q origin $B && git merge -q --no-edit FETCH_HEAD && git push -q origin $B; }
fi
if [ $OK = 0 ]; then echo "$OUT" | tail -5; echo "MEME UPDATE FAILED"; exit 1; fi
OUT=$(node build.mjs 2>&1) || { echo "$OUT" | tail -5; echo "BUILD FAILED"; exit 1; }
echo "$OUT" | tail -1
echo "READY: publish $(pwd)/index.html"
