#!/usr/bin/env bash
# Installs the skill into an empty project the way the README says, but from this checkout. Then follows the skill's own
# instructions to add Playwright, explores the sample app and records one workflow.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
project=$(mktemp -d)
PORT=4399 node "$root/sample-app/server.mjs" & app=$!
trap 'kill $app 2>/dev/null || true' EXIT

cd "$project"
npx --yes skills@1 add "$root" -a claude-code -a codex -a cursor -y
for f in .claude .agents; do test -s "$f/skills/uxmate/SKILL.md"; test -s "$f/skills/uxmate/scripts/assets/board/app.js"; done
skill="$project/.claude/skills/uxmate/scripts"
uxmate() { node "$skill/uxmate.mjs" "$@"; }

uxmate init --url http://localhost:4399
if out=$(uxmate doctor 2>&1); then echo "doctor should say Playwright is missing"; exit 1; fi
grep -q "npm install --prefix" <<<"$out"
npm install --silent --prefix "$skill" playwright
uxmate doctor

uxmate crawl
cat > .uxmate/workflows.json <<'JSON'
{ "workflows": [ { "id": "settings", "title": "See my settings", "persona": "Anyone", "goal": "Check my settings", "score": 5, "confidence": "high", "evidence": [], "dissent": [],
  "steps": [ { "id": "list", "label": "Open the tasks", "action": { "type": "goto", "url": "/tasks" }, "friction": [], "next": [ { "to": "settings", "label": "clicks Settings" } ] },
    { "id": "settings", "label": "Open Settings", "action": { "type": "click", "role": "link", "name": "Settings" }, "friction": [], "next": [] } ] } ] }
JSON
uxmate validate workflows
uxmate walk --all
test -s .uxmate/shots/settings/settings.png
test -s .uxmate/shots/settings/phone/settings.png
echo "Fresh install works"
