# Brings this computer and GitHub together. Use: . ./sync.sh; together BRANCH; save "message" BRANCH
# Two computers can write the same small file at the same time. Files that the next round makes again take GitHub's version.
# A clash in anything else (code, prices) is undone and reported, never guessed.
together() {
  git fetch -q origin "$1" || return 1
  git merge -q --no-edit FETCH_HEAD > /dev/null 2>&1 && return 0
  local f bad=""
  while IFS= read -r f; do
    case $f in
      botarena/jobs/*.json|botarena/memes.json|data/portfolios/*.json|data/providers.json) git checkout -q --theirs -- ":/$f" 2>/dev/null && git add -- ":/$f" || bad="$bad $f";;
      *) bad="$bad $f";;
    esac
  done < <(git -c core.quotepath=off diff --name-only --diff-filter=U)
  if [ -n "$bad" ] || ! git rev-parse -q --verify MERGE_HEAD > /dev/null; then
    git merge --abort 2>/dev/null; echo "SYNC FAILED: this computer and GitHub changed the same file:${bad:- (git refused to merge)}"; return 1
  fi
  git commit -q --no-edit && echo "SYNC: took GitHub's version of files that are made again every round"
}
save() {   # commits what is staged, and also sends commits an earlier round could not send
  git diff --cached --quiet || git commit -q -m "$1" || return 1
  local i; for i in 1 2 3; do
    [ -z "$(git log --oneline "origin/$2..HEAD" 2>/dev/null)" ] && return 0
    git push -q origin "$2" 2>/dev/null && return 0
    together "$2" || return 1
  done
  echo "SYNC FAILED: could not send to GitHub"; return 1
}
