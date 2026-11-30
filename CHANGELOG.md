# Changelog

## [0.4.0]

- Open the Refine workspace from an empty editor and customize key bindings in **Settings → Keyboard shortcuts**.
- Choose a model while a quick preview run is in progress. The preview shows run numbers only when you can switch between runs.

- Add three optional task requirements: Minimal Changes, Verify Results, and Plan Only. Review Points adds a preview-only note about decisions that could change the outcome. Upgrading leaves existing selections unchanged.
- The quick preview shows up to two lines of **In Your Own Words** when a run produced it and the full prompt leaves room. Switch between runs without resizing the Compact frame. Use **Quick preview notes** to hide the preview or open results expanded.

## [0.3.0]

- The quick preview shows the selected run’s recorded thinking level alongside its model and elapsed time when space allows.
- Result notes stand apart from the rewrite in the expanded reader and workspace. They stay out of the text you accept or send.
- Retrying a saved draft now checks the current draft limits before starting a model request.

## [0.2.0]

- **Preview above the editor.** Press `Ctrl+\` to view a rewrite without covering the Pi editor. Revise the draft, choose Preferences, or try another model in the same preview. Press `a` to put the full rewrite back in the editor without sending it.
- **Preferences for the session.** Override project defaults for new drafts in the current session. Add optional result notes to review alongside the rewrite. Refine leaves those notes out of the accepted and sent text.
- **Keyboard navigation.** Use Left and Right to switch workspace tabs. Press `Esc` to return from a subpage or close the workspace from a top-level tab.
- **Results in Pi RPC.** `/refine optimize` reports progress and can open a finished rewrite when Pi is idle. Use the `/refine result` command from the receipt to reopen it without another model call. [See host behavior in T3 Code.](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/rpc-slash-verification.md)

See the [TUI guide](docs/tui-guide.md) for shortcuts and the review workflow.

## [0.1.0]

Initial native Pi TUI package. Capture a draft, compare independent rewrites against the same round of context, and revise the result with optional Preferences. Accepting puts text back in the editor; it does not send it to the main agent.

The optimizer uses Pi's model registry without tools. By default it can receive visible conversation history, but Refine does not attach the absolute working directory. Enabled rule sources use project-relative paths or the label `external rule`; paths already in the text are left alone. Local directory snapshots now survive cache cleanup for retained drafts with editing preferences. Submitted drafts, instructions and results can be saved beside the Pi session. See the [TUI guide](docs/tui-guide.md) before using sensitive material.

This release contains the native Pi TUI extension. Remove the extension if you need to stop loading this first npm release. Uninstall leaves local Refine data in place.
