# Pi Prompt Refine

[简体中文](README.zh-CN.md)

Rewrite a draft using the current [Pi Coding Agent](https://pi.dev/) conversation. Preview the result above the editor, ask for changes, or compare models. **Accepting puts the text back in the editor. You decide when to send it.**

![Quick turns “fix it and test it” into a request to stabilize panel height across tabs. The user selects What Changed and accepts only the rewritten prompt.](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/workflow.gif)

The demo uses a scripted offline reply. The **What Changed** note stays in the preview.

## Install

Use Pi’s interactive terminal with a configured model and Node.js 22.19 or later. Tested with Pi 1.8.0.

```sh
pi install npm:pi-prompt-refine
```

Start Pi or run `/reload` in an existing session.

## Your first rewrite

1. Run `/refine model` to save a default rewrite model. This leaves the main agent’s model unchanged.
2. Type a draft in Pi’s editor, such as “fix it and test it” after discussing a bug. Press `Ctrl+\` to open Quick. Check the model and thinking level. Opening Quick makes no model call.
3. Press **Enter** to request a rewrite. Press **`a`** on the result to accept it, then edit or send it from Pi. Before sending, you can undo the change with `/refine restore`.

Each rewrite may use quota or incur charges. The provider receives your draft, submitted instructions and enabled context, including selected recent messages by default. When Pi uses a session file, Refine saves submitted drafts, results and instructions alongside it in plaintext by default. [Limit context](docs/tui-guide.md#what-the-rewrite-provider-receives) · [Manage local history](docs/tui-guide.md#local-history-and-cleanup)

## Work in Quick

| When | Action |
| --- | --- |
| Before typing | Open Quick with `Ctrl+\`, choose options, then press `Esc` to keep them for the next new draft. |
| Before rewriting | `m` selects a model for this draft. Use `t` for temporary instructions, `r` for saved requirements, or ↑/↓ and Space for **Result notes**. |
| While running | `Esc` hides the preview. `x` stops the request. Use `Ctrl+\` on the same draft to reopen it. |
| Reviewing a result | `f` opens **Revise**. Type your changes and press `Ctrl+S` to request another version. |
| Comparing models | `m` then **Enter Run** requests another rewrite of the original with the same context. Switch runs with ←/→. |

Press `?` for shortcuts. Use `w` or `/refine` to open Workspace for history, side-by-side comparisons, Preferences and settings.

## Use a Pi skill

Press `s` in Quick, even with an empty editor. Search the skills loaded in this session by name or description. Press `Tab` to preview the local Markdown when available.

![The Skill picker shows three matches for “review”, with review-ui highlighted and Enter Select and Ctrl+S Apply in the footer.](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/skills.png)

- **Rewrite first:** `Enter` selects the skill without adding its instructions to the rewrite request. Accept with `a` to prefix the result with `/skill:<name>`.
- **Keep your wording:** Press `Ctrl+S`, then `y` to prefix the current draft without calling the model. A blank editor gets just the command.

Pi uses the skill only when you send the command. [Skill picker details](docs/tui-guide.md#use-a-pi-skill)

[TUI guide](docs/tui-guide.md) · [Shortcut troubleshooting](docs/tui-guide.md#if-the-shortcut-does-not-work) · [Migrating Task requirements](docs/tui-guide.md#migrating-task-requirements) · [Documentation index (中文)](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/index.md)
