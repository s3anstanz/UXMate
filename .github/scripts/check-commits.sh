#!/usr/bin/env bash
# Checks the rules in AGENTS.md that a squash merge would otherwise break: attribution in commit messages, and the title.
# Any author is fine, whether a person or an agent. Commits that GitHub itself made are skipped: a squash merge
# adds a Co-authored-by line for every other author in the pull request, which no one can stop, and those commits
# reach this check again in each release pull request from dev to main.
# Usage: check-commits.sh <base> <head>, with the pull request title in PR_TITLE.
set -euo pipefail
base=$1 head=$2 bad=0
fail() { echo "::error::$1"; bad=1; }

trailers='^(co-authored-by|claude-session):|^(🤖 )?generated (with|by) '
while read -r sha; do
  short=${sha:0:7}
  [[ $(git log -1 --format=%an "$sha") == dependabot* ]] && continue
  [[ $(git log -1 --format=%ce "$sha") == noreply@github.com ]] && continue
  if line=$(git log -1 --format=%B "$sha" | grep -iEm1 "$trailers"); then fail "$short carries attribution: $line"; fi
done < <(git rev-list --no-merges "$base..$head")

title=${PR_TITLE:-}
if [[ -n $title && ${PR_AUTHOR:-} != dependabot* ]]; then
  [ "${#title}" -le 72 ] || fail "The title is ${#title} characters. Use 72 or fewer, because it becomes the commit subject"
  [[ $title != *. ]] || fail "The title ends with a period. Leave it out"
fi
[ "$bad" = 0 ] && echo "Commits and title follow AGENTS.md"
exit "$bad"
