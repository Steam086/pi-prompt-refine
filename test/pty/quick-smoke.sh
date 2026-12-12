#!/usr/bin/env bash
# Run from the repository root. Capture names describe the physical tmux pane.
set -eu
out=${1:?Pass an empty output directory for terminal captures}
theme=${2:-dark}
mode=${3:-fullscreen}
mkdir -p "$out"
out=$(cd "$out" && pwd)
box=$(mktemp -d)
sock=$box/tmux
t() { tmux -S "$sock" "$@"; }
trap 't kill-server 2>/dev/null || true; rm -rf -- "$box"' EXIT
t -f /dev/null new-session -d -x 120 -y 40 "REFINE_FIXTURE_LOG='$box/events' REFINE_FIXTURE_CTRL_I=1 REFINE_FIXTURE_CUSTOM_EDITOR='${REFINE_FIXTURE_CUSTOM_EDITOR:-1}' bash test/pty/demo.sh '$theme' '$mode'"
t set-option status off
t set-option -w window-size manual
t resize-window -x 120 -y 40
key() { t send-keys "$@"; }
screen() { t capture-pane -p; }
wait_for() {
  for ((i=0; i<100; i++)); do
    if screen | rg -Fq -- "$1"; then return; fi
    sleep .08
  done
  printf 'Expected %s\n' "$1" >&2
  screen >&2
  return 1
}
capture() {
  screen > "$out/$1.txt"
  t display-message -p "$1 #{pane_width}x#{pane_height} hardware-cursor=#{cursor_flag}" >> "$out/geometry.txt"
  if [[ -n ${REFINE_CAPTURE_HOOK:-} ]]; then "$REFINE_CAPTURE_HOOK" "$sock" "$out/$1.png" "$theme"; fi
}
assert_cursor() {
  rg -q "^$1 [0-9]+x[0-9]+ hardware-cursor=$2$" "$out/geometry.txt" || {
    printf 'Unexpected hardware cursor in %s (see %s/geometry.txt)\n' "$1" "$out" >&2
    return 1
  }
}
assert_reader_above_editor() {
  local pane="$out/$1.txt" draft=$2 title=$3 header footer editor
  header=$(rg -Fn -- "$title" "$pane" | head -1 | cut -d: -f1)
  footer=$(rg -n '^╰─+╯$' "$pane" | tail -1 | cut -d: -f1)
  editor=$(rg -Fnx -- "$draft" "$pane" | tail -1 | cut -d: -f1)
  if ! [[ -n $header && -n $footer && -n $editor && $header -lt $footer && $footer -lt $editor ]]; then
    printf '%s is not in the widget above the editor (%s)\n' "$title" "$pane" >&2
    return 1
  fi
  printf '%s is in the widget above the editor\n' "$title"
}
> "$out/geometry.txt"
wait_for 'Ctrl+\  Refine'
wait_for 'Ctrl+I conflicts with Tab'
capture hidden
key -l 'Keep this'
key Tab
key -l ' draft'
wait_for 'Keep this draft'
key C-u
key -l '@refine-tab-fixt'
wait_for 'refine-tab-fixture.md'
key Tab
wait_for '@refine-tab-fixture.md'
key C-u
if rg -qx 'fixture stream' "$box/events"; then exit 1; fi
key C-\\
wait_for 'No prompt to refine yet.'
capture quick-empty
assert_cursor quick-empty 0
key w
wait_for 'No current prompts.'
capture empty
assert_cursor empty 0
rg -Fq 'n New draft' "$out/empty.txt"
key p
wait_for 'selected · This session'
key Escape
wait_for 'No current prompts.'
key Right
wait_for 'Context changes take effect next round'
key Escape
wait_for 'No prompt to refine yet.'
key Escape
sleep .15
key -l 'Focus returned'
wait_for 'Focus returned'
key C-u
if rg -qx 'fixture stream' "$box/events"; then exit 1; fi
key -l '/refine'
key Enter
wait_for 'No current prompts.'
key Left
wait_for 'Context changes take effect next round'
key Tab
wait_for '› Default model'
key Tab
wait_for '› Keyboard shortcuts'
key Enter
wait_for '› Refine / Open'
wait_for 'Choose optimizer model'
wait_for 'Cycle optimizer model'
wait_for 'Restore original draft'
wait_for 'Cancel refinement'
if screen | rg -Fq 'Unbound'; then exit 1; fi
capture shortcut-settings
key Down
wait_for '› View Refine'
key Enter C-\\
wait_for 'Ctrl+\ is bound to Refine / Open.'
key Escape Up
wait_for '› Refine / Open'
key Enter Tab
wait_for 'Tab is reserved by Pi'
t send-keys -H 1b 5b 31 30 35 3b 35 75 # Explicit CSI-u Ctrl+I.
wait_for 'Ctrl+I conflicts with Tab'
capture shortcut-conflict
key C-\\
wait_for 'Received Ctrl+\'
key Escape
wait_for 'Enter Change'
key Escape
wait_for '› Keyboard shortcuts'
key Escape
sleep .25
key -l '/fixture-modal'
key Enter
wait_for 'Fixture selector'
key C-\\
wait_for 'Fixture selector'
key Escape
sleep .25
key -l 'Review scheduling'
key C-\\
wait_for 'Enter Refine'
key Enter
wait_for 'Refining'
wait_for 'Esc Hide'
wait_for 'w Workspace'
wait_for 'Preferences: None'
capture refining
key Escape
for ((i=0; i<100; i++)); do
  if ! screen | rg -Fq 'Esc Hide'; then break; fi
  sleep .05
done
! screen | rg -Fq 'Esc Hide'
key C-\\
wait_for 'x Stop'
key x
wait_for 'Cancelled'
wait_for 'Enter Retry'
key r
wait_for 'Enter Retry'
capture stopped
key Enter
wait_for 'Refining'
key Enter Enter C-\\
wait_for '1 running'
capture background
wait_for '1 ready'
key C-\\
wait_for 'a Accept'
capture short
assert_cursor short 0
assert_reader_above_editor short 'Review scheduling' '▪ Refine · ← Run 2/2 → · Ready'
rg -Fq '←→ Switch' "$out/short.txt"
rg -Fq 'Esc to return' "$out/short.txt"
rg -Fq 'm Model' "$out/short.txt"
if rg -q 'p Preferences|n New draft|w Workspace' "$out/short.txt"; then exit 1; fi
key -l '?'
wait_for 'Refine · Help'
wait_for 'w Workspace'
capture help
key Escape
wait_for 'Refine · ← Run 2/2 → · Ready'
key Enter Enter
sleep .15
wait_for 'a Accept'
[[ $(rg -c '^fixture stream$' "$box/events") == 2 ]]
! rg -q '^user message_start' "$box/events" || exit 1
key f
wait_for 'Additional requirements'
wait_for 'Enter Newline'
if screen | rg -Fq 'Ctrl+Q'; then exit 1; fi
key -l 'Keep the original scope.'
key Enter
key -l 'Keep the second line.'
wait_for 'Keep the second line.'
[[ $(rg -c '^fixture stream$' "$box/events") == 2 ]]
key C-s
wait_for 'Esc Hide'
capture revising
assert_reader_above_editor revising 'Review scheduling' 'Revising'
rg -Fq '▪ Refine · ← Run 3/3 →' "$out/revising.txt"
rg -Fq '←→ Switch' "$out/revising.txt"
rg -Fq 'Review the scheduling design and explain the main trade-offs.' "$out/revising.txt"
wait_for '▪ Refine · ← Run 3/3 → · Ready'
wait_for 'a Accept'
key p
wait_for 'Preferences'
capture preferences
assert_reader_above_editor preferences 'Review scheduling' 'Preferences'
key Escape
wait_for 'a Accept'
key m
wait_for 'Run original with another model'
capture model
assert_reader_above_editor model 'Review scheduling' 'Run original with another model'
key Escape
wait_for 'a Accept'
key n
wait_for 'Start a new draft?'
capture new-draft
assert_reader_above_editor new-draft 'Review scheduling' 'Start a new draft?'
key Escape
wait_for 'a Accept'
key w
wait_for 'Usage'
key Escape
wait_for 'a Accept'
# A clipped confirmation must not clear the draft.
t resize-window -x 14 -y 6
sleep .2
key n
sleep .15
key y
sleep .15
t resize-window -x 120 -y 40
sleep .2
wait_for 'Review scheduling'
wait_for 'a Accept'
key a
wait_for 'Result in editor, not sent. Ctrl+- to undo.'
capture accepted
assert_cursor accepted 1
! rg -q 'a Accept|Esc to return' "$out/accepted.txt"
t send-keys -H 1b 5b 34 35 3b 35 75 # Pi's native ctrl+- Undo.
for ((i=0; i<100; i++)); do
  if screen | rg -qx 'Review scheduling'; then break; fi
  sleep .05
done
screen | rg -qx 'Review scheduling'
key C-\\
wait_for 'a Accept'
key a
wait_for 'Result in editor, not sent.'
key Enter
wait_for 'Review the scheduling design'
for ((i=0; i<60 && $(rg -c '^user message_start' "$box/events" || echo 0) == 0; i++)); do sleep .05; done
[[ $(rg -c '^user message_start' "$box/events") == 1 ]]
sleep 1.6
key -l '/fixture-overlay'
key Enter
sleep .18
key -l 'Long fixture'
key C-\\
wait_for 'Enter Refine'
key Enter
wait_for '1–10 / 60 lines'
capture long
wait_for 'Fixture overlay'
key C-\\ a Enter
sleep .15
wait_for 'Fixture overlay'
key Escape
sleep .18
wait_for 'a Accept'
key f
wait_for 'Additional requirements'
key -l 'Preserve the tables.'
capture revision
assert_cursor revision 1
assert_reader_above_editor revision 'Long fixture' 'Additional requirements'
key Escape
wait_for 'a Accept'
t send-keys -H 1b 5b 34 7e  # legacy End: ESC [ 4 ~
wait_for '60. Compare'
t send-keys -H 1b 5b 31 7e  # legacy Home: ESC [ 1 ~
wait_for '1–10 / 60 lines'
key PageDown
sleep .13
capture scrolled
key v
wait_for 'Esc Collapse'
capture expanded
assert_reader_above_editor expanded 'Long fixture' 'Refine · Ready'
key Escape
sleep .18
for pair in 80x24 160x50 240x60 48x18 40x12; do
  t resize-window -x "${pair%x*}" -y "${pair#*x}"
  sleep .18
  wait_for 'a Accept'
  capture "ready-$pair"
  if [[ ${pair%x*} -ge 160 ]]; then wait_for '? Help'; fi
done
key v
wait_for 'Esc Collapse'
wait_for 'a Accept'
wait_for 'Long fixture'
capture expanded-40x12
key Escape
wait_for 'Esc Close'
key Escape
sleep .25
key -l 'afnwxv'
sleep .1
wait_for 'Long fixtureafnwxv'
[[ $(rg -c '^fixture stream$' "$box/events") == 5 ]]
key C-u
t resize-window -x 80 -y 24
for ((i=0; i<18; i++)); do printf '  paste %s 中文\n' "$i"; done > "$box/paste"
printf '  end  ' >> "$box/paste"
t load-buffer "$box/paste"
t paste-buffer -p
sleep .2
key C-\\
wait_for 'Enter Refine'
key Enter
wait_for 'a Accept'
rg -q '^expanded paste matched$' "$box/events"
key Escape
sleep .18
key C-\\
wait_for 'a Accept'
[[ $(rg -c '^fixture stream$' "$box/events") == 6 ]]
[[ $(rg -c '^user message_start' "$box/events") == 1 ]]
cp "$box/events" "$out/events.txt"
