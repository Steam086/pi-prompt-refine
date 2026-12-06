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
resources=(--no-skills --no-tools)
if [[ ${REFINE_FIXTURE_SKILLS:-0} == 1 ]]; then
  resources=(--tools read)
  mkdir -p "$box/agent/skills/verify-results" "$box/project/.pi/skills/verify-code" "$box/library/skills/verify-report"
  cat > "$box/agent/skills/verify-results/SKILL.md" <<'SKILL'
---
name: verify-results
description: Validate implementation and results. 核对结果与验收条件。
disable-model-invocation: true
---

# Verify results

Compare the reported outcome with the acceptance criteria.

1. Read the result and identify the evidence for each claim.
2. Mark unverified claims separately.
SKILL
  for i in {1..35}; do printf '\nFixture line %02d. Keep the evidence traceable.\n' "$i"; done >> "$box/agent/skills/verify-results/SKILL.md"
  printf '\nEnd of SKILL.md.\n' >> "$box/agent/skills/verify-results/SKILL.md"
  printf '%s\n' '---' 'name: verify-code' 'description: Check code correctness and test coverage.' '---' '# Verify code' 'Review the code and tests.' > "$box/project/.pi/skills/verify-code/SKILL.md"
  printf '%s\n' '---' 'name: verify-report' 'description: Check a report for gaps.' '---' '# Verify report' 'Review report evidence.' > "$box/library/skills/verify-report/SKILL.md"
  skill_count=${REFINE_FIXTURE_SKILL_COUNT:-3}
  for ((i=3; i<skill_count; i++)); do
    case $i in
      3) name=audit-log-consistency
         description='Compare audit log entries with their source records. Check timestamps, missing events, and ordering before drawing conclusions. 核对验收依据，区分缺失记录与时间顺序错误。' ;;
      4) name=capture-release-evidence
         description='Collect the checks that support a release decision.' ;;
      *) printf -v name 'review-case-%03d' "$((i - 4))"
         description='Review the case report against its requirements. Check the outcome, supporting evidence, and unresolved questions. 审阅报告中的结果与证据。' ;;
    esac
    skill_dir=$box/agent/skills/$name
    if (( i % 2 == 0 )); then skill_dir=$box/project/.pi/skills/$name; fi
    mkdir -p "$skill_dir"
    printf '%s\n' '---' "name: $name" "description: $description" 'disable-model-invocation: true' '---' \
      "# $name" 'Review the synthetic evidence.' > "$skill_dir/SKILL.md"
  done
  printf '{"name":"refine-skill-fixture","pi":{"skills":["skills"]}}\n' > "$box/library/package.json"
  printf '{"theme":"%s","showHardwareCursor":true,"defaultProjectTrust":"always","enableSkillCommands":%s,"packages":["%s"]}\n' \
    "${1:-dark}" "${REFINE_FIXTURE_SKILL_COMPLETION:-true}" "$box/library" > "$box/agent/settings.json"
fi
cd "$box/project"
env -i LANG=C.UTF-8 TERM="${TERM:-xterm-256color}" COLORTERM="${COLORTERM:-}" PATH="$PATH" HOME="$box/home" PI_CODING_AGENT_DIR="$box/agent" PI_OFFLINE=1 \
  REFINE_FIXTURE_LOG="${REFINE_FIXTURE_LOG:-}" REFINE_FIXTURE_CUSTOM_EDITOR="${REFINE_FIXTURE_CUSTOM_EDITOR:-0}" REFINE_FIXTURE_SKILLS="${REFINE_FIXTURE_SKILLS:-0}" \
  "$root/node_modules/.bin/pi" --no-session --no-extensions "${resources[@]}" --no-prompt-templates --no-themes --no-mcp \
  -e "$root/test/pty/fixture-provider.ts" -e "$root/src/extension.ts" --model fixture/writer --tui-mode "${2:-fullscreen}"
