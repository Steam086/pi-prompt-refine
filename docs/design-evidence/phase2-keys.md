# Quick keyboard check

The fullscreen Pi PTY check used the offline `fixture/writer` and `fixture/reviewer` models. In both dark and light themes, the checked note stayed focused and the editor draft remained visible at 80×24, 100×30, 120×36, 160×45 and 200×50. Resizing and opening the model picker started no request.

Footer excerpts from the captures (frame and padding omitted):

```text
Draft, 80×24
Enter Refine · Space Toggle · ↑↓ Move
w Workspace · Esc Editor · ? Help

Running, 120×40
x Stop · w Workspace · m Model · Esc Hide · ? Help

After x, same panel
Enter Retry · m Model · w Workspace · Esc Close · ? Help

Revision in progress
x Stop · w Workspace · m Model · ←→ Switch · Esc Hide · ? Help
```

The smoke check hides the initial run with Esc, reopens it, stops it with `x`, and verifies that `r` leaves the cancelled record on screen before Enter retries. To reproduce the full captures from the repository root:

```sh
out=$(mktemp -d)
for theme in dark light; do
  bash test/pty/draft-request.sh "$out/$theme" "$theme" || exit 1
done
bash test/pty/quick-smoke.sh "$out/smoke" dark fullscreen
```
