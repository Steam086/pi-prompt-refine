#!/usr/bin/env bash
set -euo pipefail

case "${1:-}" in
  workflow|revise|compare)
    scene=$1
    ;;
  *)
    printf 'Usage: %s {workflow|revise|compare}\n' "$0" >&2
    exit 2
    ;;
esac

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
  REFINE_DEMO_SCENE="$scene"
)
"${offline[@]}" git init --quiet --initial-branch=main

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
  --no-extensions --no-skills --no-prompt-templates --no-themes --no-tools \
  -e "$fixture" \
  -e "$root/src/extension.ts" \
  --model demo/demo-writer \
  --tui-mode fullscreen
