#!/bin/bash
# Two computers that change the same files. Uses only folders it makes itself.
set -e
HERE=$(cd "$(dirname "$0")" && pwd); T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; cd "$T"
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com GIT_CONFIG_GLOBAL=/dev/null
. "$HERE/sync.sh"
git init -q --bare hub; git init -q -b main a; mkdir -p a/botarena/jobs a/data; echo 0 > a/botarena/jobs/x.json; echo 0 > a/data/price; echo 0 > a/code.js
(cd a; git remote add origin ../hub; git add .; git commit -qm start; git push -q origin main); git clone -q -b main hub b
put() { (cd "$1"; echo "$3" > "$2"; git add .; git commit -qm "$1 $3"); }
is() { [ "$1" = "$2" ] || { echo "not ok: $3 (got $1, wanted $2)"; exit 1; }; echo "ok: $3"; }
put a botarena/jobs/x.json 1; (cd a; git push -q origin main); put b botarena/jobs/x.json 2; put b data/new 5
(cd b/botarena; together main > /dev/null; save "round" main); is "$(cat b/botarena/jobs/x.json)$(cat b/data/new)" 15 "a clash in a status file takes GitHub's version and keeps the rest"
is "$(git -C hub rev-parse main)" "$(git -C b rev-parse HEAD)" "commits of an earlier round are sent too"
(cd a; git pull -q origin main); put a code.js 7; (cd a; git push -q origin main); put b code.js 8; put b botarena/jobs/x.json 3
is "$(cd b/botarena; together main > ../../said && echo yes || echo no) $(cat b/code.js) $(git -C b status --porcelain | wc -l)" "no 8 0" "a clash in code stops, and changes nothing"
grep -q "code.js" said && echo "ok: it names the file"
(cd b; git reset -q --hard origin/main); put a botarena/jobs/x.json 4; put b botarena/jobs/x.json 5; (cd a; git push -q origin main)
(cd b/botarena; echo 9 > ../data/late; git add ../data; save "late" main > /dev/null); is "$(cat b/botarena/jobs/x.json)$(git -C hub show main:data/late)" 49 "a push that comes second is merged and sent"
