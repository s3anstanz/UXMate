#!/usr/bin/env bash
# Prints the CHANGELOG.md section for one version, without its heading. Fails if there is none.
# Usage: release-notes.sh <version>
set -euo pipefail
version=$1
notes=$(awk -v v="$version" '
  /^## / { if (found) exit; if (index($0, "## " v " ") == 1 || $0 == "## " v) { found = 1; next } }
  found && (started || NF) { started = 1; print }
' CHANGELOG.md)
if [ -z "$(tr -d '[:space:]' <<<"$notes")" ]; then
  echo "::error::CHANGELOG.md has no notes under \"## $version\". Add them before releasing." >&2
  exit 1
fi
printf '%s\n' "$notes"
