# Pi Prompt Refine

[简体中文](README.zh-CN.md)

Refine your prompt without leaving Pi Coding Agent. The rewrite model uses your current conversation to clarify the draft. You can preview it above the editor, ask for changes, and decide what to send.

![Quick shows the rewrite model and thinking level. Refine turns “fix it and test it” into a request to stabilize the overlay height. The user accepts it and adds “Run the test locally.” in the Pi editor.](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/workflow.gif)

Press `Ctrl+\` on “fix it and test it”, then press Enter to refine. The conversation identifies the overlay height issue and the keybindings to preserve. Press `a` to put the rewrite back in the Pi editor, where you can keep editing before sending.

The demos use scripted replies from offline models. The displayed timings are illustrative.

## Installation

Use [Pi Coding Agent](https://pi.dev/) in its interactive terminal UI with a model configured in Pi. Refine requires **Node.js 22.19+** and has been tested with **Pi 1.8.0**.

```sh
pi install npm:pi-prompt-refine
```

Start Pi, or run `/reload` in an existing Pi session.

## Features

### Iterative refinement

![The Revise form has two lines of additional requirements asking for a performance review without file changes.](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/revise.png)

Press `f` in the preview to narrow “review my code” to a performance review. Use Enter for a new line and `Ctrl+S` to request the next rewrite.

### Reusable Preferences

![Quick with the Domain Terminology and Review Points result notes selected.](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/preferences.png)

In Quick, use ↑ and ↓ to move through **Result Notes** and Space to toggle a note. Press `r` to pick saved requirements for the current draft. Choose **Review Points** for unresolved decisions or **Domain Terminology** for brief definitions. In Quick Preview, open a numbered note to copy it. Accepting the rewrite alone leaves notes out. If you used the old Task requirements, see the [migration guide](docs/tui-guide.md#migrating-task-requirements).

### Native Skill Picker

Press `s` in Quick (even with an empty editor) or Quick Preview to search and preview Pi’s skills. Select with Enter to add the skill command when you accept a rewrite. To skip rewriting, press `Ctrl+S` on the highlighted skill and confirm with `y`. Both paths write only to the editor; you decide whether to send. See [Use a Pi Skill](docs/tui-guide.md#use-a-pi-skill).

### Model comparison

![The workspace compares two rewrites of the same scheduler investigation side by side, with model names and elapsed times above each result.](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/compare.png)

Pick any available rewrite model and keep your main agent's model. Press `m` in the preview to run another model on the same draft and context. Once the runs finish, press `w` to open the workspace, open a run with Enter, then press `c` to compare the results side by side.

## Quick start

1. Set a default rewrite model with `/refine model`, or choose a model for one draft in the next steps.
2. Type a draft in the Pi editor. For example, “Look at the error handling we just discussed. Suggest improvements, but leave the code as it is.”
3. Press `Ctrl+\` to check the draft’s model and thinking, then press Enter to refine. Press `m` to choose a model or Space to toggle the focused Result Note. The same Refine shortcut reopens a matching run in the current round.
4. In the preview, use `m` then Enter to run the same original with another model, or `v` to expand the result. Press `a` to accept the selected result into the Pi editor. Edit and submit it yourself when you're ready.

With a blank editor, you can open Quick first and make the same choices. Press Esc to keep them while you write the next draft, or `d` then `y` to discard them. These choices do not change your defaults.

## Shortcuts and commands

`Ctrl+\` is the only default Refine shortcut in the Pi editor. Opening Refine never starts a rewrite.

| Command or key | Action |
| --- | --- |
| `Ctrl+\` | Open Quick to prepare the next draft if the editor is blank, configure a new draft, or preview a request that matches the current editor. |
| `w` in Quick | Open Workspace for history, comparisons, Preference management, and settings. |
| `/refine` | Open the workspace without a shortcut. Type `/refine ` for subcommand suggestions. |
| `/refine settings` | Open Refine settings. Change editor bindings under **Interface → Keyboard shortcuts**. |
| `/refine optimize <text>` | Request a rewrite of the supplied text directly. |
| `?` in Refine | See the actions available in the current view. |

## Important notes

- **Cost.** A rewrite is a separate model request and may use quota or incur charges.
- **Privacy.** The rewrite provider receives your draft, submitted editing instructions, and enabled context. By default, that includes selected recent messages. [See what is sent and how to limit it.](docs/tui-guide.md#what-the-rewrite-provider-receives)
- **Local history.** By default, Refine saves submitted drafts, results, and editing instructions alongside your Pi session file when one exists. [Manage or clear saved history.](docs/tui-guide.md#local-history-and-cleanup)

## Documentation

- [TUI guide](docs/tui-guide.md)
- [Configuration reference (Chinese)](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/configuration.md)
- [Choosing and saving Preferences (Chinese)](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/preference-selection.md)
- [Shortcut troubleshooting](docs/tui-guide.md#if-the-shortcut-does-not-work)
