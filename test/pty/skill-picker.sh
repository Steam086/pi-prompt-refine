#!/usr/bin/env bash
# Use the installed Pi SDK's CLI and a deterministic in-process provider, with no credentials or network.
set -euo pipefail
out=${1:?Pass a directory for terminal captures}
theme=${2:-dark}
completion=${3:-true}
mkdir -p "$out"
box=$(mktemp -d)
t() { tmux -S "$box/tmux" "$@"; }
trap 't kill-server 2>/dev/null || true; rm -rf -- "$box"' EXIT
t -f /dev/null new-session -d -x 100 -y 30 "COLORTERM=truecolor REFINE_FIXTURE_SKILLS=1 REFINE_FIXTURE_SKILL_COMPLETION=$completion REFINE_FIXTURE_RESULT_NOTES=1 REFINE_FIXTURE_LOG='$box/events' bash test/pty/demo.sh '$theme' fullscreen"
t set-option status off
t set-option -w window-size manual
t resize-window -x 100 -y 30
key() { t send-keys "$@"; }
screen() { t capture-pane -p; }
wait_for() {
  for ((i=0;i<120;i++)); do
    if grep -Fq -- "$1" <<<"$(screen)"; then return; fi
    sleep .05
  done
  printf 'Expected %s\n' "$1" >&2
  screen >&2
  return 1
}
capture() {
  screen | perl -pe 's{/tmp/tmp\.[[:alnum:]]+/project}{/tmp/fixture/project}g' > "$out/$1.txt"
  t capture-pane -pe | perl -pe 's{/tmp/tmp\.[[:alnum:]]+/project}{/tmp/fixture/project}g' > "$out/$1.ansi"
  t display-message -p '#{cursor_x} #{cursor_y} #{cursor_flag}' > "$out/$1.cursor"
}

wait_for 'Ctrl+\  Refine'
grep -Fqx 'model catalog: verify-results=false verify-code=true' "$box/events" || { grep -F 'model catalog' "$box/events" >&2; screen >&2; exit 1; }
key -l 'Review the scheduling changes · 核对调度方案'
key C-\\
wait_for 's Skill  None selected'
key s
wait_for 'verify-report'
wait_for 'User package'
wait_for 'Project'
key -l verify
wait_for '3 matching skills'
capture picker-100x30
key Down Down Tab
wait_for '# Verify results'
capture preview-100x30
key End
wait_for 'End of SKILL.md.'
key Escape
wait_for '3 matching skills'
[[ $(screen | grep -c '›  verify-results') == 1 ]]
t resize-window -x 48 -y 18
wait_for 'verify-results'
capture picker-48x18
key Enter
wait_for 's Skill  verify-results'
capture draft-48x18
t resize-window -x 100 -y 30
wait_for 'Refine draft'
key Enter
wait_for 'Ready'
wait_for 's Skill  verify-results'
capture ready-100x30
key s
wait_for 'Ctrl+X Clear skill'
key C-x
wait_for 's Skill  None selected'
key s
key -l 'verify-results'
wait_for '1 matching skill'
key Enter
wait_for 's Skill  verify-results'
key 1
wait_for 'Acceptance criteria · 验收条件'
key a
wait_for '/skill:verify-results Review the scheduling design and its trade-offs.'
[[ $(grep -cFx 'fixture stream' "$box/events") == 1 ]]
! grep -q '^user message_start$' "$box/events"
capture accepted-100x30
key Enter
wait_for '[skill] verify-results'

python3 - "$box/events" <<'PY'
import json, pathlib, sys
lines = pathlib.Path(sys.argv[1]).read_text().splitlines()
assert lines.count('user message_start') == 1, lines

def event(prefix):
    items = [line.removeprefix(prefix) for line in lines if line.startswith(prefix)]
    assert len(items) == 1, lines
    return json.loads(items[0])

packet = event('optimizer packet ')
assert packet['draft'] == 'Review the scheduling changes · 核对调度方案', packet
assert 'verify-results' not in json.dumps(packet) and 'End of SKILL.md.' not in json.dumps(packet)
args = 'Review the scheduling design and its trade-offs.\n\n  Keep the public interface unchanged.\nCompare the alternatives and explain the choice.\n\nAcceptance criteria · 验收条件\nCheck each claim against the evidence.'
assert event('submitted ') == '/skill:verify-results ' + args
content = event('expanded ')
text = content if isinstance(content, str) else content[0]['text']
assert text.startswith('<skill name="verify-results" location="'), text
assert '# Verify results\n' in text and 'End of SKILL.md.' in text, text
assert text.split('</skill>\n\n', 1)[1] == args, text
PY
printf '%s (native completion %s): picker, preview and resize; one rewrite; no auto-send; one Pi expansion with exact multiline arguments\n' "$theme" "$completion"
