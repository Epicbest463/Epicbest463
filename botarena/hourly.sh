#!/bin/bash
# The hourly update: newest meme coin results, saved to GitHub, and a fresh index.html to put on the site.
set -e
cd "$(dirname "$0")"
B=claude/zealous-planck-lq4e92
git checkout -q -- index.html
git fetch -q origin $B && git checkout -q $B && git merge -q --ff-only origin/$B
node memes.mjs hour | grep -E "HOURLY|STILL ALIVE|All meme coins, Sell after 12|Newest batch" || echo "MEME UPDATE FAILED, the old results stay"
git add memes.json
if ! git diff --cached --quiet; then
  git commit -q -m "Bot arena: hourly meme coin update"
  git push -q origin $B || { git fetch -q origin $B && git merge -q --no-edit FETCH_HEAD && git push -q origin $B; }
fi
node build.mjs | tail -1
echo "READY: publish $(pwd)/index.html"
