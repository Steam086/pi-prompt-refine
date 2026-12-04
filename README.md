# Pi Prompt Refine

[简体中文](README.zh-CN.md)

Refine your prompt without leaving Pi Coding Agent. The rewrite model uses your current conversation to clarify the draft. You can preview it above the editor, ask for changes, and decide what to send.

![In Pi, “fix it and test it” becomes a request to stabilize the overlay height. After accepting, the user adds “Run the test locally.” in the editor.](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/workflow.gif)

Press `Ctrl+\`, then Enter, on “fix it and test it” to see which fix the conversation points to. Press `a` to accept, then keep typing in the editor. The recordings use scripted replies from an offline model. Timings are illustrative.

## Installation

Use [Pi Coding Agent](https://pi.dev/) in its interactive terminal UI with a model configured in Pi. Refine requires **Node.js 22.19+** and has been tested with **Pi 1.6.0**.

```sh
pi install npm:pi-prompt-refine
```

Start Pi, or run `/reload` in an existing Pi session.

## Features

### Context-aware rewriting

![Pi preview expands “push to GitHub” using the earlier merge into local main](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/context.png)

The conversation identifies the merged commits and their destination. Refine turns “push to GitHub” into a request to push local `main` to `origin/main`.

### Iterative refinement

![The Revise form with “Focus on performance. Don't modify any files.” entered under Additional requirements](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/revise.png)

Press `f` in the preview to narrow “review my code” to a performance review. Submit the extra instructions with `Ctrl+S` to get another draft.

### Structured rewrites

![Pi preview organizes a scheduler performance investigation around a baseline and API constraints](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/structured.png)

The expanded preview lays out the baseline comparison, the public API constraint, and the profiling evidence the agent should report.

### Models and Preferences

- **Independent rewrite model.** Pick any available model in Pi for rewrites and keep your main agent's model.
- **Model comparison.** Try multiple models in parallel on the same draft and context, then compare their rewrites and response times.
- **Reusable Preferences.** Combine built-ins with your own saved instructions. For a bug fix, choose **Minimal Changes** and **Verify Results** to request a focused fix and relevant checks. Add **Review Points** to see open decisions before sending.

## Quick start

1. Set a default rewrite model with `/refine model`, or choose a model for one draft in the next steps.
2. Type a draft in the Pi editor. For example, “Look at the error handling we just discussed. Suggest improvements, but leave the code as it is.”
3. Press `Ctrl+\` to open **This draft** and check the request summary. Press Enter to refine, `m` to choose the model and thinking, or `p` to adjust this draft’s preferences. The same shortcut reopens a matching run in the current round.
4. In the preview, use `m` then Enter to run the same original with another model, or `v` to expand the result. Press `a` to accept the selected result into the Pi editor. Edit and submit it yourself when you're ready.

## Essential commands

| Command or key | Action |
| --- | --- |
| `Ctrl+\` in a blank editor | Open the workspace without a model call. Press `n` to write a draft. |
| `/refine` | Open the workspace regardless of editor text. Type `/refine ` for subcommand suggestions. |
| `/refine settings` | Open Refine settings directly. |
| `Ctrl+\` on a new draft | Review model, thinking, and preferences. Enter starts the request; Esc keeps the draft unchanged. |
| `/refine optimize <text>` | Request a rewrite if the editor shortcut is unavailable. |
| `?` in Refine | See the shortcuts for your current selection. Change **Refine / Open** or **Preferences** in **Settings → Keyboard shortcuts**. |

## Important notes

- **Cost.** A rewrite is a separate model request and may use quota or incur charges.
- **Privacy.** The rewrite provider receives your draft, submitted editing instructions, and enabled context. By default, that includes selected recent messages. [See what is sent and how to limit it.](docs/tui-guide.md#what-the-rewrite-provider-receives)
- **Local history.** By default, Refine saves submitted drafts, results, and editing instructions alongside your Pi session file when one exists. [Manage or clear saved history.](docs/tui-guide.md#local-history-and-cleanup)

## Documentation

- [TUI guide](docs/tui-guide.md)
- [Configuration reference (Chinese)](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/configuration.md)
- [Choosing and saving Preferences (Chinese)](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/preference-selection.md)
- [Shortcut troubleshooting](docs/tui-guide.md#if-the-shortcut-does-not-work)
