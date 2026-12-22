#!/usr/bin/env bash
# Reads the paths a pull request changes, one per line, and prints "true" when it needs the full tests.
# It prints "false" only when every path is writing that the app, the board and the browser tests never read:
# Markdown, docs, and the files that only the Commit rules check uses. Anything else, or nothing at all, is "true".
# The quick tests in run-tests.sh still check the Markdown that tests read, such as the README.
set -euo pipefail
full=false any=false
while IFS= read -r path; do
  [ -n "$path" ] || continue
  any=true
  case $path in
    skills/uxmate/SKILL.md) full=true ;; # installing the skill reads it, and the fresh install check covers that
    *.md | LICENSE | docs/* | .github/ISSUE_TEMPLATE/* | .github/dependabot.yml) ;;
    .github/workflows/commits.yml | .github/scripts/check-commits.sh) ;;
    *) full=true ;;
  esac
done
[ "$any" = true ] || full=true
echo "$full"
