#!/usr/bin/env bash
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
box=$(mktemp -d)
trap 'rm -rf -- "$box"' EXIT
mkdir -p "$box/home" "$box/agent" "$box/project"
shortcuts='{}'
if [[ ${REFINE_FIXTURE_CTRL_I:-0} == 1 ]]; then
  shortcuts='{"optimize":"ctrl+i"}'
  touch "$box/project/refine-tab-fixture.md"
fi
cat > "$box/agent/prompt-refine.json" <<JSON
{"version":1,"model":{"provider":"fixture","id":"writer"},"thinkingLevel":"medium","historyPersistence":false,"projectContext":{"enabled":false},"shortcuts":$shortcuts}
JSON
if [[ ${REFINE_FIXTURE_RESULT_NOTES:-0} == 1 ]]; then
  printf '{"version":1,"preferences":["builtin:domain-terminology","builtin:review-points"]}\n' > "$box/agent/prompt-refine-global-preference-defaults.json"
fi
case "${1:-dark}" in
  light|dark) printf '{"theme":"%s","showHardwareCursor":true}\n' "${1:-dark}" > "$box/agent/settings.json" ;;
  *) exit 2 ;;
esac
cd "$box/project"
env -i LANG=C.UTF-8 TERM="${TERM:-xterm-256color}" COLORTERM="${COLORTERM:-}" PATH="$PATH" HOME="$box/home" PI_CODING_AGENT_DIR="$box/agent" PI_OFFLINE=1 \
  REFINE_FIXTURE_LOG="${REFINE_FIXTURE_LOG:-}" REFINE_FIXTURE_CUSTOM_EDITOR="${REFINE_FIXTURE_CUSTOM_EDITOR:-0}" \
  "$root/node_modules/.bin/pi" --no-session --no-extensions --no-skills --no-prompt-templates --no-themes --no-tools \
  -e "$root/test/pty/fixture-provider.ts" -e "$root/src/extension.ts" --model fixture/writer --tui-mode "${2:-fullscreen}"
