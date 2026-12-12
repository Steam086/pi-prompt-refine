#!/usr/bin/env bash
# Drive the real Pi editor and Quick with local skills and an offline optimizer.
set -euo pipefail
out=${1:?Pass a directory for terminal captures}
theme=${2:-dark}
mode=${3:-fullscreen}
mkdir -p "$out"
box=$(mktemp -d)
t() { tmux -S "$box/tmux" "$@"; }
trap 't kill-server 2>/dev/null || true; rm -rf -- "$box"' EXIT
t -f /dev/null new-session -d -x 100 -y 30 "COLORTERM=truecolor REFINE_FIXTURE_SKILLS=1 REFINE_FIXTURE_LOG='$box/events' bash test/pty/demo.sh '$theme' '$mode'"
t set-option status off
t set-option -w window-size manual
t resize-window -x 100 -y 30
key() { t send-keys "$@"; }
screen() { t capture-pane -p; }
frame() { screen | grep -nE '^(╭─+╮|╰─+╯)$'; }
wait_for() {
  for ((i=0;i<120;i++)); do
    if grep -Fq -- "$1" <<<"$(screen)"; then return; fi
    sleep .05
  done
  printf 'Expected %s\n' "$1" >&2
  screen >&2
  return 1
}
wait_until_gone() {
  for ((i=0;i<120;i++)); do
    if ! grep -Fq -- "$1" <<<"$(screen)"; then return; fi
    sleep .05
  done
  printf 'Still visible: %s\n' "$1" >&2
  screen >&2
  return 1
}
capture() {
  screen | perl -pe 's{/tmp/tmp\.[[:alnum:]]+/project}{/tmp/fixture/project}g' > "$out/$1.txt"
  t capture-pane -pe | perl -pe 's{/tmp/tmp\.[[:alnum:]]+/project}{/tmp/fixture/project}g' > "$out/$1.ansi"
}
no_run() { ! grep -Eq '^fixture stream$|^user message_start$' "$box/events"; }
pick_results() {
  key s
  wait_for 'Skill picker'
  key -l 'verify-results'
  wait_for '1 match'
}

wait_for 'Ctrl+\  Refine'
key C-\\
wait_for 'No prompt to refine yet.'
wait_for 'Esc Editor'
key Enter
wait_for 'No prompt to refine yet.'
! grep -Fq 'Enter Refine' <<<"$(screen)"
no_run
capture quick-empty-100x30
pick_results
key Tab
wait_for '# Verify results'
key Escape
wait_for '1 match'
key C-s
wait_for 'Apply skill to editor?'
wait_for 'y Apply'
key Enter
wait_for 'y Apply'
capture confirm-empty
key Escape
wait_for '1 match'
no_run
key C-s
wait_for 'y Apply'
key y
wait_for 'Skill command added to the editor, not sent.'
grep -Fxq '/skill:verify-results' <<<"$(screen)"
no_run
key C-u
draft='See @src.md · 核对方案'
key -l "$draft"
key C-\\
wait_for 'Enter Refine'
pick_results
t resize-window -x 48 -y 18
wait_for 'Ctrl+S Apply'
key C-s
wait_for 'y Apply · Esc Back'
capture confirm-draft-48x18
key y
wait_for "/skill:verify-results $draft"
no_run
key C-u
key C-\\
wait_for 'No prompt to refine yet.'
wait_for 'Esc Editor'
wait_for '› [ ] Domain Terminology'
capture quick-empty-48x18
t resize-window -x 100 -y 30
wait_for 't Edit · r Saved'
wait_for '› [ ] Domain Terminology'
key Space
wait_for '› [x] Domain Terminology'
key t
wait_for 'Temporary requirements'
key -l 'Keep the decision criteria clear.'
key C-s
wait_for 'Keep the decision criteria clear.'
pick_results
key Enter
wait_for 'Skill         verify-results'
key m
wait_for 'Applies to this run only.'
key -l 'reviewer'
wait_for 'Offline reviewer'
key Enter
wait_for 'Offline reviewer · off'
key w
wait_for 'No current prompts.'
wait_for 'Esc Back'
! grep -Eq 'Unsent|In Pi editor' <<<"$(screen)"
key Escape
wait_for 'No prompt to refine yet.'
wait_for '› [x] Domain Terminology'
empty_frame=$(frame)
key Escape
wait_until_gone 'No prompt to refine yet.'
key -l 'Review the alternatives · 核对取舍'
wait_for 'Review the alternatives · 核对取舍'
key C-\\
wait_for 'Enter Refine'
wait_for 'Offline reviewer · off'
wait_for '› [x] Domain Terminology'
wait_for 'Keep the decision criteria clear.'
wait_for 'Skill         verify-results'
[[ $(frame) == "$empty_frame" ]]
capture quick-bound-100x30
no_run
key Enter
wait_for 'Ready'
wait_for 's Skill  verify-results'
key a
wait_for 'Result in editor, not sent.'
wait_for '/skill:verify-results Review the scheduling design'
[[ $(grep -cFx 'fixture stream' "$box/events") == 1 ]]
! grep -Fxq 'user message_start' "$box/events"
grep -F 'optimizer packet' "$box/events" | grep -Fq 'Keep the decision criteria clear.'
! grep -F 'optimizer packet' "$box/events" | grep -Fq 'verify-results'
printf '%s / %s: Quick Empty, Workspace return, staged rewrite, and two direct editor writes; one offline rewrite, no user messages\n' "$theme" "$mode"
