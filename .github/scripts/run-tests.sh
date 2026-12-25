#!/usr/bin/env bash
# Runs one part of the tests, so slow computers can share them out. Every test belongs to exactly one part:
# the board tests are split by two names and whatever has neither, one of them by window size too, and any other file, new ones too, is in "rest".
# "docs" is the quick run for a change to Markdown only: the tests that read the repository's own Markdown.
# Add a test file to it when the file checks what a Markdown file says.
set -euo pipefail
board=test/board-layout.test.mjs phones='^phone screens' small='^phone screens.* at [3-7]' letters='^wider letters'
case "${1:-}" in
  board-phones-small) node --test --test-name-pattern="$small" "$board" ;; # windows up to 799 wide
  board-phones-large) node --test --test-name-pattern="$phones" --test-skip-pattern="$small" "$board" ;;
  board-letters) node --test --test-name-pattern="$letters" "$board" ;;
  board-other) node --test --test-skip-pattern="$phones" --test-skip-pattern="$letters" "$board" ;;
  rest)
    files=()
    for f in test/*.test.mjs; do [ "$f" = "$board" ] || files+=("$f"); done
    node --test "${files[@]}" ;;
  docs)
    files=()
    for f in test/skill.test.mjs test/release.test.mjs; do [ ! -e "$f" ] || files+=("$f"); done
    node --test "${files[@]}" ;;
  *) echo "Usage: $0 board-phones-small|board-phones-large|board-letters|board-other|rest|docs"; exit 2 ;;
esac
