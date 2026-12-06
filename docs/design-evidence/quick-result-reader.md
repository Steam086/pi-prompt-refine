# Quick Result reader in Pi

Captured from Pi 1.8.0 in tmux with an offline fixture model. The excerpts omit the Pi transcript and editor. The smoke script also saves ANSI captures with theme colors.

```sh
bash test/pty/quick-results.sh /tmp/refine-result-dark dark fullscreen
bash test/pty/quick-results.sh /tmp/refine-result-light light regular
```

## Scrolling from the result into its notes · 112×40, Dark

~~~text
╭──────────────────────────────────────────────────────────────────────────────────────────────────────────────╮
│  ● Refine · Ready                                                                      writer · medium · 1s  │
│  ──────────────────────────────────────────────────────────────────────────────────────────────────────────  │
│  Refine Result                                                                            55–64 / 103 lines  │
│  55. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                         │
│  56. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                         │
│  57. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                         │
│  58. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                         │
│  59. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                         │
│  60. Compare 中文 and 👩‍💻 output, preserve é, and explain the scheduling constraints.                         │
│                                                                                                              │
│  Result notes                                                                                                │
│  1 · Domain Terminology                                                                                      │
│  Term definitions · 术语                                                                                     │
│  a Accept result · f Revise · v Expand · 1–2 Notes · Esc Close · ? Help · m Model · w Workspace · ↑↓ Scroll  │
╰──────────────────────────────────────────────────────────────────────────────────────────────────────────────╯
~~~

## Focused note · same frame

~~~text
╭──────────────────────────────────────────────────────────────────────────────────────────────────────────────╮
│  ● Refine · Ready                                                                      writer · medium · 1s  │
│  ──────────────────────────────────────────────────────────────────────────────────────────────────────────  │
│  1 · Domain Terminology                                                                     1–10 / 37 lines  │
│  Term definitions · 术语                                                                                     │
│                                                                                                              │
│  ```ts                                                                                                       │
│      const work = '调度 🧑‍💻';                                                                                 │
│  ```                                                                                                         │
│  Term row 1.                                                                                                 │
│  Term row 2.                                                                                                 │
│  Term row 3.                                                                                                 │
│  Term row 4.                                                                                                 │
│  Term row 5.                                                                                                 │
│  a Accept result + note · v/Esc Result · Enter Copy · 1–2 Notes · ? Help · ↑↓ Scroll                         │
╰──────────────────────────────────────────────────────────────────────────────────────────────────────────────╯
~~~

## Focused note after resize · 40×15, Light

~~~text
  ● Refine · Ready · Note 1 · 1–3/37
  ────────────────────────────────────
  Term definitions · 术语

  ```ts
  a Accept result + note · v Result
────────────────────────────────────────
~~~

While browsing the combined document, the footer still says **Accept result**. Explicitly focusing a note changes it to **Accept result + note**. The smoke test verifies that returning to the result restores its previous scroll position and that accepting never sends a message.
