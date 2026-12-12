# Changelog

## [0.8.0]

- **Settings → Context** now has a separate **Conversation history** switch. Turn it off and keep both limits editable for later. If either limit was previously set to zero, history stays off.
- Context warns when no message fits or when **Directory tree** could send directory names on every request. Refine skips project resources it won't use.
- **Settings → Optimizer** shows the default model's output cap and flags conflicts with Thinking or the rewrite prompt before you run. Thinking needs at least 2,048 output tokens.
- Find **Quick preview notes** and **Desktop notifications** under **Interface**. Esc asks before discarding unsaved settings even after you switch back to Prompts.

## [0.7.0]

- **Prepare a draft before typing.** Press `Ctrl+\` in a blank Pi editor to choose a model, skill, requirements and result notes. Esc keeps those options for the next new draft. Press `d` then `y` to discard them. Use `w` or `/refine` for Workspace.
- **Apply a skill without rewriting.** In the Skill picker, press Ctrl+S then `y` to put the command and current draft in the editor without sending. Enter still selects a skill for use when accepting a rewrite.
- **Updated controls:** Esc hides a running request, `x` stops it and Enter retries a failed or cancelled run. In `/refine view`, use Enter to refine the current draft and `d` to discard a result.
- Quick shows whether accepting includes a skill or a focused note. Help preserves your reading position. Model and settings controls distinguish one-time choices, saved defaults and new requests.
- Refresh the [TUI guide](docs/tui-guide.md) and README demos for the new Quick workflow.

## [0.6.0]

- **Native Skill Picker:** Press `s` in Quick to search and preview Pi Skills before or after a rewrite. Accept can place a selected native skill command and the full result in the editor without sending it or changing the optimizer request.
- **Breaking:** Remove the five built-in Task requirements and the `task` preference type. Old custom `task` entries stop applying immediately and are removed the next time their library is saved. Back up the library before editing if you want to reuse their text. Saved rewrite instructions, result notes and their defaults continue to work. See the [migration guide](docs/tui-guide.md#migrating-task-requirements).
- Quick Preview lays out the result and numbered notes in one scrollable document. Opening a note keeps its own reading position. Accept on **Result** writes the full prompt; accept on a focused note appends only that note. **Enter Copy** still copies the full selected note.
- The rewrite policy preserves accurate terms and unresolved meanings even with notes off. **Domain Terminology** now gives brief definitions and distinctions instead of research prompts.
- The Refine shortcut opens Quick for a new editor draft. Check the model and thinking, press `m` to change them for this request, or press `s` to select a skill. Toggle result notes with Space, press `t` for temporary requirements or `r` for saved requirements, then press Enter to refine. Existing runs reopen directly.
- **Settings → Interface → Keyboard shortcuts** now edits all six Refine shortcuts for the Pi editor. Only **Refine / Open** is bound by default.
- Pi’s startup hint shows the primary Refine entry (`Ctrl+\` by default). The separate Preferences shortcut setting was removed. Open full Preferences with `p` in Workspace or by choosing **Preferences** in Revise.
- Re-record the README demos and terminal screenshots with scripted offline models.

## [0.5.0]

- Choose **Compact** in **Settings → Interface → Workspace size** for a smaller workspace window. Save and reopen Refine to apply the change. **Max** remains the default, and the quick preview above the Pi editor is unchanged.
- The Prompts tree uses single-line excerpts as titles instead of repeated `Earlier` and `Original prompt` labels. The reading pane still shows the full original.
- The Workspace Preview tree shows each run’s recorded thinking level beside its model when space allows, without run numbers in the list.

- The Refine shortcut opens **This draft** for a new editor draft. Check the model and thinking, press `m` to change them for this request, toggle preferences with Space, or press Enter to start. Existing runs reopen directly. Explicit Preferences shortcuts remain usable as aliases; there is no second default editor shortcut.
- Model selection in Quick Preview uses **Enter Run** to start another run of the same original, without changing default optimizer settings. The picker remembers each model’s thinking within the task.

- In Workspace Preview, press `p` on a finished original or run to change preferences for new runs of that original. Press `P` for session preferences instead. Earlier runs and exact retries keep their original selections.

- The Refine shortcut opens Workspace Preview when the Pi editor is blank, even if the current round has work in progress. Opening it creates no draft or model request.

- Keep Tab available to Pi by rejecting `Ctrl+I` as a global Refine shortcut.

- Press `G` in Preferences to enable a built-in or global preference for new drafts across projects. Use `g` to make an exception for the current project. Existing drafts keep their selections.

- Add three optional task requirements: Minimal Changes, Verify Results, and Plan Only. Review Points adds a preview-only note about decisions that could change the outcome. Upgrading leaves existing selections unchanged.
- Compact quick previews give the rewritten prompt priority, then show whole built-in or custom result notes that fit. Press `v` to read the rest, or use **Quick preview notes** to hide notes in Compact or open results expanded.

## [0.4.0]

- Open the Refine workspace from an empty editor and customize key bindings in **Settings → Keyboard shortcuts**.
- Choose a model while a quick preview run is in progress. The preview shows run numbers only when you can switch between runs.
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
