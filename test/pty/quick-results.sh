#!/usr/bin/env bash
# Run from the repository root. Uses an isolated Pi session and a local fixture model.
set -eu
out=${1:?Pass an output directory for terminal captures}
theme=${2:-dark}
mode=${3:-fullscreen}
mkdir -p "$out"
box=$(mktemp -d)
t() { tmux -S "$box/tmux" "$@"; }
trap 't kill-server 2>/dev/null || true; rm -rf -- "$box"' EXIT
screen() { t capture-pane -p; }
key() { t send-keys "$@"; }
wait_for() {
  for ((i=0; i<100; i++)); do
    if screen | rg -Fq -- "$1"; then return; fi
    sleep .08
  done
  printf 'Expected %s\n' "$1" >&2
  screen >&2
  return 1
}
assert_absent() {
  if screen | rg -Fq -- "$1"; then
    printf 'Unexpected %s\n' "$1" >&2
    screen >&2
    return 1
  fi
}
capture() {
  screen > "$out/$1.txt"
  t capture-pane -ep > "$out/$1.ansi"
}
reader_height() { screen | awk '/^╭─+╮/{top=NR} /^╰─+╯$/{if (top) print NR-top+1}'; }

launch() {
  t -f /dev/null new-session -d -x 112 -y 40 "REFINE_FIXTURE_RESULT_NOTES=$1 REFINE_FIXTURE_LOG='$box/events' bash test/pty/demo.sh '$theme' '$mode'"
  t set-option status off
  t set-option -w window-size manual
  t resize-window -x 112 -y 40
  wait_for 'Ctrl+\  Refine'
}

launch 0
key -l 'Short fixture'
wait_for 'Short fixture'
key C-\\
wait_for 'Enter Refine'
key Enter
wait_for 'Review the scheduling design and explain the main trade-offs.'
wait_for 'a Accept result'
assert_absent 'Result notes'
capture short
key a
wait_for 'Result in editor, not sent.'
t kill-server
launch 1
key -l 'Long fixture · Result notes fixture'
wait_for 'Long fixture · Result notes fixture'
key C-\\
wait_for 'Enter Refine'
key Enter
wait_for 'Notes below'
height=$(reader_height)
[[ -n $height ]]
capture result-top
key PageDown
wait_for '11. Compare'
for ((i=0; i<12; i++)); do
  if screen | rg -Fq '[1] Domain Terminology'; then break; fi
  key PageDown
  sleep .08
done
wait_for '60. Compare'
wait_for '[1] Domain Terminology'
capture result-notes
key End
wait_for '[2] Review Points'
assert_absent 'Accept result + note'
capture result-end
key 1
wait_for 'Term definitions'
wait_for 'a Accept result + note'
[[ $(reader_height) == "$height" ]]
capture note-top
key End
wait_for 'Term row 32.'
capture note-end
key Tab
wait_for 'Check how much latency'
[[ $(reader_height) == "$height" ]]
key BTab
wait_for 'Term row 32.'
key 2
wait_for 'Check how much latency'
key v
wait_for '[2] Review Points'
assert_absent 'Accept result + note'
key 1
wait_for 'Term row 32.'
t resize-window -x 40 -y 15
key Home
wait_for 'Term definitions'
capture narrow-note
key End
wait_for 'Term row 32.'
t resize-window -x 112 -y 40
key Home
wait_for 'Term definitions'
key PageDown
wait_for 'Accept result + note'
key a
wait_for 'Term row 32.'
wait_for 'Result and selected note in editor, not sent.'
assert_absent 'Accept result + note'
capture accepted
key C-\\
wait_for 'Notes below'
assert_absent 'Editor changed'
[[ $(rg -c '^fixture stream$' "$box/events") == 2 ]]
if rg -q '^user message_start' "$box/events"; then exit 1; fi
printf 'Verified Quick Result and notes in Pi (%s, %s)\n' "$theme" "$mode"
