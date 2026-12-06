#!/usr/bin/env bash
# Drive the real Pi TUI with an in-process model fixture; no credentials or network.
set -eu
out=${1:?Pass a directory for terminal captures}
theme=${2:-dark}
mkdir -p "$out"
box=$(mktemp -d)
sock=$box/tmux
t() { tmux -S "$sock" "$@"; }
trap 't kill-server 2>/dev/null || true; rm -rf -- "$box"' EXIT
# Keep Pi's truecolor escapes in the pane even with no client attached.
t -f /dev/null new-session -d -x 100 -y 30 "COLORTERM=truecolor REFINE_FIXTURE_LOG='$box/events' bash test/pty/demo.sh '$theme' fullscreen"
t set-option status off
t set-option -w window-size manual
t resize-window -x 100 -y 30
key() { t send-keys "$@"; }
screen() { t capture-pane -p; }
frame() { screen | rg -n '^(╭─+╮|╰─+╯)$'; }
wait_for() {
  for ((i=0;i<120;i++)); do
    if screen | rg -Fq -- "$1"; then return; fi
    sleep .05
  done
  printf 'Expected %s\n' "$1" >&2
  screen >&2
  return 1
}
resize_draft() {
  local size=$1 width=${1%x*} horizontal editor i
  t resize-window -x "$width" -y "${size#*x}"
  printf -v editor '%*s' "$width" ''
  editor=${editor// /─}
  for ((i=0;i<120;i++)); do
    if screen | rg -Fxq -- "$editor"; then break; fi
    sleep .05
  done
  screen | rg -Fxq -- "$editor"
  if (( width > 76 )); then width=76; fi
  printf -v horizontal '%*s' "$((width - 2))" ''
  horizontal=${horizontal// /─}
  wait_for "╭${horizontal}╮"
  wait_for "╰${horizontal}╯"
}
count() { grep -cFx 'fixture stream' "$box/events" 2>/dev/null || true; }
capture() {
  screen | perl -pe 's{/tmp/tmp\.[[:alnum:]]+/project}{/tmp/fixture/project}g' > "$out/$1.txt"
  t capture-pane -pe | perl -pe 's{/tmp/tmp\.[[:alnum:]]+/project}{/tmp/fixture/project}g' > "$out/$1.ansi"
}

wait_for 'Ctrl+\  Refine'
key C-\\
wait_for 'No current prompts.'
key Escape
sleep .2
original='Review the scheduling options · 核对调度方案'
key -l "$original"
key C-\\
wait_for '❯ Refine draft'
wait_for 'Offline writer · medium'
wait_for '↑↓ Move · Enter Select · Esc Cancel · w Workspace'
if screen | rg -q 'Space Toggle|Defaults|p Preferences|m Model'; then exit 1; fi
capture initial-100x30
resize_draft 76x24
capture initial-76x24
resize_draft 100x30
empty_frame=$(frame)
key Down
wait_for '❯ Preferences'
[[ $(frame) == "$empty_frame" ]]
key Enter
wait_for '[ ] Domain Terminology'
key Down Space
wait_for '[x] Domain Terminology'
key o
wait_for 'Read preference'
wait_for 'Explain useful terms'
key Escape
wait_for '› [x] Domain Terminology'
key Escape
wait_for '❯ Preferences · Domain Terminology'
key Down
wait_for '❯ Change model'
[[ $(frame) == "$empty_frame" ]]
capture change-model-100x30
key Enter
wait_for 'Applies to this run only.'
key Escape
wait_for '❯ Change model'
[[ $(frame) == "$empty_frame" ]]
key Up Up
for size in 80x24 100x30 120x36 160x45 200x50 64x24 48x18; do
  resize_draft "$size"
  wait_for '❯ Refine draft'
  wait_for 'Offline writer · medium'
  wait_for "$original"
  wait_for 'w Workspace'
  wait_for 'Preferences · Domain Terminology'
  compact_frame=$(frame)
  capture "draft-$size"
  [[ -z $(count) ]]
  key p
  wait_for 'Space'
  wait_for '› [x] Domain Terminology'
  if screen | rg -Fq 'Explain useful terms'; then exit 1; fi
  [[ $(frame | cut -d: -f2-) == $(cut -d: -f2- <<<"$compact_frame") ]]
  if (( ${size#*x} >= 23 )); then [[ $(frame) != "$compact_frame" ]]; fi
  capture "preferences-$size"
  key Escape
  wait_for '❯ Refine draft'
  [[ $(frame) == "$compact_frame" ]]
done
resize_draft 100x30
draft_frame=$(frame)
key m
wait_for 'Applies to this run only.'
key BTab
wait_for 'Thinking: high'
capture draft-model
key Escape
wait_for 'Offline writer · medium'
wait_for 'Preferences · Domain Terminology'
[[ $(frame) == "$draft_frame" ]]
[[ -z $(count) ]]
key m
wait_for 'Applies to this run only.'
key -l 'reviewer'
wait_for 'not supported by this model'
key Enter
wait_for 'Offline reviewer · off'
wait_for 'Preferences · Domain Terminology'
[[ $(frame) == "$draft_frame" ]]
key w
wait_for 'In Pi editor'
wait_for 'Original prompt'
wait_for "│ $original"
wait_for 'Esc Back to draft · Enter Continue draft · Tab Read'
capture workspace-draft
key Enter
wait_for '❯ Refine draft'
wait_for 'Offline reviewer · off'
wait_for 'Preferences · Domain Terminology'
[[ $(frame) == "$draft_frame" ]]
[[ -z $(count) ]]
key Enter Enter Enter
wait_for 'Refining'
wait_for 'm Model'
capture refining
key w
wait_for 'Prompt list'
wait_for 'Tab Read'
wait_for 'Compare the scheduling options'
key Tab
wait_for 'Result  · reviewer'
wait_for '↑↓ Scroll result'
key Tab
wait_for 'Tab Read'
[[ $(count) == 1 ]]
key Escape
wait_for 'Compare the scheduling options'
wait_for 'm Model'
[[ $(count) == 1 ]]
key m
wait_for 'Enter Run'
capture ready-model
key Enter
wait_for 'Run 2/2'
wait_for 'Review the scheduling design'
capture ready
[[ $(count) == 2 ]]
key w
wait_for 'Prompts'
key Escape
wait_for 'Run 2/2'
key Left
wait_for 'Compare the scheduling options'
key a
wait_for 'Prompt refined.'
[[ $(count) == 2 ]]
if grep -q '^user message_start$' "$box/events"; then exit 1; fi
printf '%s: all sizes; two optimizer requests; no user message sent\n' "$theme"
