#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
box=$(mktemp -d)
trap 'rm -rf -- "$box"' EXIT
project="$box/home/projects/pi-prompt-refine"
mkdir -p "$project" "$box/agent"
cd "$project"

offline=(
  env -i
  PATH="$PATH"
  HOME="$box/home"
  LANG=C.UTF-8
  TERM="${TERM:-xterm-256color}"
  COLORTERM=truecolor
  PI_CODING_AGENT_DIR="$box/agent"
  PI_OFFLINE=1
)
"${offline[@]}" git init --quiet --initial-branch=main

skill() {
  local dir="$box/agent/skills/$1"
  mkdir -p "$dir"
  printf '%s\n' '---' "name: $1" "description: $2" '---' "$2" > "$dir/SKILL.md"
}
skill review-code 'Check the diff for bugs and missing tests.'
skill review-docs 'Check examples against the current behavior.'
skill review-ui 'Check layout, focus and keyboard shortcuts.'

cat > "$box/agent/prompt-refine.json" <<'JSON'
{
  "version": 1,
  "model": { "provider": "demo", "id": "demo-writer" },
  "thinkingLevel": "medium",
  "historyPersistence": false,
  "projectContext": { "enabled": false }
}
JSON
cat > "$box/agent/settings.json" <<'JSON'
{
  "theme": "dark",
  "quietStartup": true,
  "showHardwareCursor": true,
  "enableInstallTelemetry": false,
  "enableAnalytics": false
}
JSON

fixture="$root/scripts/readme-demo/fixture.mjs"
session=$("${offline[@]}" node "$fixture" "$box")
"${offline[@]}" "$root/node_modules/.bin/pi" \
  --session "$session" \
  --no-extensions --no-prompt-templates --no-themes --no-tools --no-mcp \
  -e "$fixture" \
  -e "$root/src/extension.ts" \
  --model demo/demo-writer \
  --tui-mode fullscreen
