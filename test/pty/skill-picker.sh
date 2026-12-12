#!/usr/bin/env bash
# Use the installed Pi SDK's CLI and a deterministic in-process provider, with no credentials or network.
set -euo pipefail
out=${1:?Pass a directory for terminal captures}
theme=${2:-dark}
completion=${3:-true}
count=${4:-5}
[[ $count =~ ^[0-9]+$ ]] && (( count >= 5 )) || { echo 'Pass a skill count of at least 5' >&2; exit 2; }
mkdir -p "$out"
box=$(mktemp -d)
t() { tmux -S "$box/tmux" "$@"; }
trap 't kill-server 2>/dev/null || true; rm -rf -- "$box"' EXIT
t -f /dev/null new-session -d -x 120 -y 40 "COLORTERM=truecolor REFINE_FIXTURE_SKILLS=1 REFINE_FIXTURE_SKILL_COUNT=$count REFINE_FIXTURE_SKILL_COMPLETION=$completion REFINE_FIXTURE_RESULT_NOTES=1 REFINE_FIXTURE_LOG='$box/events' bash test/pty/demo.sh '$theme' fullscreen"
t set-option status off
t set-option -w window-size manual
t resize-window -x 120 -y 40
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
resize_picker() {
  local horizontal
  t resize-window -x "$1" -y "$2"
  printf -v horizontal '%*s' "$(( $1 - 2 ))" ''
  wait_for "╭${horizontal// /─}╮"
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
wait_for 'Skill         None'
key s
if (( count > 7 )); then
  wait_for "1–7 / $count"
else
  wait_for "$count skills"
fi
wait_for '›  audit-log-consistency'
wait_for '│ audit-log-consistency'
wait_for '核对验收依据'
capture catalog-120x40
key Down
wait_for '›  capture-release-evidence'
wait_for '│ capture-release-evidence'
key Up
wait_for '›  audit-log-consistency'
if (( count >= 15 )); then
  key PageDown PageDown
  wait_for '›  review-case-013'
  wait_for '│ review-case-013'
  capture catalog-scrolled-120x40
  key PageUp PageUp
  wait_for '›  audit-log-consistency'
  for ((i=0; i<(count+5)/7; i++)); do key PageDown; done
  wait_for "$((count - 6))–$count / $count"
  wait_for '›  verify-results'
  capture catalog-end-120x40
fi
key -l '核对验收依据'
wait_for '1 match  '
wait_for '›  audit-log-consistency'
key C-u
resize_picker 100 30
key -l verify
wait_for '3 matches'
wait_for 'User pkg'
wait_for 'Project'
capture picker-100x30
key Down Down Tab
wait_for '# Verify results'
capture preview-100x30
key End
wait_for 'End of SKILL.md.'
key Escape
wait_for '3 matches'
wait_for '›  verify-results'
resize_picker 48 18
wait_for '›  verify-results'
wait_for '2–3 / 3'
capture picker-48x18
key Enter
wait_for 'Enter Refine'
wait_for 'Skill         verify-results'
capture draft-48x18
t resize-window -x 100 -y 30
wait_for 'Enter Refine'
wait_for 'Skill         verify-results'
key Enter
wait_for 'Ready'
wait_for 's Skill  verify-results'
capture ready-100x30
key s
wait_for 'Ctrl+X Clear skill'
key C-x
wait_for 'a Accept result'
wait_for 's Skill'
! grep -Fq 's Skill  verify-results' <<<"$(screen)"
key s
key -l 'verify-results'
wait_for '1 match  '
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
printf '%s (%s skills, native completion %s): compact list, detail, search, paging, preview and resize; one rewrite; no auto-send; native expansion intact\n' "$theme" "$count" "$completion"
