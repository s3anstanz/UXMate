#!/usr/bin/env bash
# Check subjects, session trailers, committed links, and the PR title and self-review.
# Agent credit is allowed.
# Usage: check-commits.sh <base> <head>, with the pull request title in PR_TITLE,
# and PR_REVIEWED=false when its description has no self-review.
set -euo pipefail
base=$1 head=$2 bad=0
fail() { echo "::error::$1"; bad=1; }

check_subject() {
  local generic='^[[:space:]]*merge[[:space:]]+((this|the|a)[[:space:]]+)?(pr|pull[[:space:]]+request|#[0-9]+)([[:space:][:punct:]]|$)'
  if grep -Eiq "$generic" <<< "$2"; then
    fail "$1 should describe what changed, for example: Fix clipped contact details on phones"
  fi
}

while read -r sha; do
  short=${sha:0:7}
  [[ $(git log -1 --format=%an "$sha") == dependabot* ]] && continue
  check_subject "$short" "$(git log -1 --format=%s "$sha")"
  if git log -1 --format=%B "$sha" | grep -i '^claude-session:' >/dev/null; then
    fail "$short contains a session link. Remove the Claude-Session trailer."
  fi
done < <(git rev-list "$base..$head")

# A link, such as node_modules in a worktree, points at nothing on another computer.
while IFS= read -rd '' entry; do
  [[ $entry != 120000\ * ]] || fail "${entry#*$'\t'} is a link. Remove it, or commit the real file"
done < <(git ls-tree -rz "$head")

title=${PR_TITLE:-}
if [[ -n $title && ${PR_AUTHOR:-} != dependabot* ]]; then
  check_subject "The PR title" "$title"
  [ "${#title}" -le 72 ] || fail "The title is ${#title} characters. Use 72 or fewer, because it becomes the commit subject"
  [[ $title != *. ]] || fail "The title ends with a period. Leave it out"
  # This only notices a section that was left out. Whether the review was any good is for a reader to judge.
  [ "${PR_REVIEWED:-}" != false ] || fail 'The description needs a "## Self-review" section that says what was checked before opening. See "Quality before review" in AGENTS.md'
fi
[ "$bad" = 0 ] && echo "Commits and title follow AGENTS.md"
exit "$bad"
