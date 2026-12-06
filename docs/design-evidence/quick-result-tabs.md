# Quick Result tabs in Pi

Captured from Pi 1.8.0 running in tmux with an offline fixture model. The excerpts exclude the Pi transcript and editor. Tmux’s text captures omit color; the scripts also save ANSI captures with the selected-tab styles.

```sh
bash test/pty/quick-results.sh /tmp/refine-result-dark dark fullscreen
bash test/pty/quick-results.sh /tmp/refine-result-light light regular
```

## Result focus · 112×40, Dark

~~~text
╭──────────────────────────────────────────────────────────────────────────────────────────────────────────────╮
│  ● Refine · Ready · 1–9 / 60 lines                                                     writer · medium · 1s  │
│  ──────────────────────────────────────────────────────────────────────────────────────────────────────────  │
│   Result   1 Domain Terminology   2 Review Points                                                            │
│                                                                                                              │
│  1. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                          │
│  2. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                          │
│  3. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                          │
│  4. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                          │
│  5. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                          │
│  6. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                          │
│  7. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                          │
│  8. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                          │
│  9. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                          │
│  a Accept result · f Revise · v Expand · 1–2 Notes · ←→ Tabs · Esc Close · ? Help · m Model · ↑↓ Scroll      │
╰──────────────────────────────────────────────────────────────────────────────────────────────────────────────╯
~~~

## Note focus · same viewport

~~~text
╭──────────────────────────────────────────────────────────────────────────────────────────────────────────────╮
│  ● Refine · Ready · 1–9 / 37 lines                                                     writer · medium · 1s  │
│  ──────────────────────────────────────────────────────────────────────────────────────────────────────────  │
│   Result   1 Domain Terminology   2 Review Points                                                            │
│                                                                                                              │
│  Term definitions · 术语                                                                                     │
│                                                                                                              │
│  ```ts                                                                                                       │
│      const work = '调度 🧑‍💻';                                                                                 │
│  ```                                                                                                         │
│  Term row 1.                                                                                                 │
│  Term row 2.                                                                                                 │
│  Term row 3.                                                                                                 │
│  Term row 4.                                                                                                 │
│  a Accept result + note · v/Esc Result · Enter Copy · 1–2 Notes · ←→ Tabs · ? Help · ↑↓ Scroll               │
╰──────────────────────────────────────────────────────────────────────────────────────────────────────────────╯
~~~

## Note focus after resize · 40×15, Light

~~~text
  ● Refine · Ready · Lines 1–2/37   1s
  ────────────────────────────────────
   Result   1 Domain …   2 Review …
  Term definitions · 术语

  a Accept result + note · v Result
────────────────────────────────────────
~~~

The smoke test verifies that a short result has no tab row, Left/Right, Tab and the number keys can open note tabs, the result and long note retain separate scroll positions, and acceptance returns to the Pi editor without sending. It also reopens the accepted result after Pi normalizes the note’s tab indentation.
