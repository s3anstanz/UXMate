#!/usr/bin/env bash
# Checks the rules in AGENTS.md that a squash merge would otherwise break: who wrote each commit, and the title.
# GitHub adds a Co-authored-by line for every commit author, so a commit written as an agent ends up on main as one.
# Usage: check-commits.sh <base> <head>, with the pull request title in PR_TITLE.
set -euo pipefail
base=$1 head=$2 bad=0
fail() { echo "::error::$1"; bad=1; }

agents='noreply@anthropic\.com|cursoragent@cursor\.com|@openai\.com|copilot'
trailers='^(co-authored-by|claude-session):|^(🤖 )?generated (with|by) '
while read -r sha; do
  short=${sha:0:7}
  who=$(git log -1 --format='%an <%ae>' "$sha")
  [[ $who == dependabot* ]] && continue
  if grep -qiE "$agents" <<<"$who"; then fail "$short is written as $who. Commit as the person you work for: git config user.name and user.email"; fi
  if line=$(git log -1 --format=%B "$sha" | grep -iEm1 "$trailers"); then fail "$short carries attribution: $line"; fi
done < <(git rev-list --no-merges "$base..$head")

title=${PR_TITLE:-}
if [[ -n $title && ${PR_AUTHOR:-} != dependabot* ]]; then
  [ "${#title}" -le 72 ] || fail "The title is ${#title} characters. Use 72 or fewer, because it becomes the commit subject"
  [[ $title != *. ]] || fail "The title ends with a period. Leave it out"
fi
[ "$bad" = 0 ] && echo "Commits and title follow AGENTS.md"
exit "$bad"
