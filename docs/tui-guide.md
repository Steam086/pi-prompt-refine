# TUI guide

For installation and your first rewrite, start with the [README](../README.md). The native Pi TUI is the supported interface for this release.

## Start in Quick

`Ctrl+\` opens Quick for an empty editor or a new draft, and Quick Preview for a matching request in the current round. Use `w` from Quick or `/refine` from Pi to open Workspace for history, comparisons, Preference management, and settings.

With a blank or whitespace-only editor, Quick says there is no prompt to refine. You can still choose a Skill (`s`), saved requirements (`r`), Result notes (Space on a note), temporary requirements (`t`), and an optimizer model and thinking level (`m`). Enter cannot start a rewrite. Esc keeps your choices in memory and returns to the Pi editor; `q` discards them. You can visit Workspace and press Esc to return to the same Quick panel.

The choices attach when you open Quick for the next **new** draft. A match opens the existing request unchanged and tells you the choices are still waiting. Once attached, they stay with that draft while Quick is open, including after a failed attempt to start. Closing that draft without submitting discards its choices. Switching sessions or branches, starting a new user round, or cancelling Refine clears the preparation. None of these choices changes defaults.

## Work with drafts and results

With a new draft in Pi’s editor, press `Ctrl+\` to open Quick. The header shows the optimizer model and thinking level. Use ↑ and ↓ to move through **Result notes** and Space or a click to toggle a note. The first ranked note starts focused. Press Enter anywhere in the list to refine. Quick keeps the original visible in Pi’s editor, and the first run keeps the draft panel’s height until a result is ready. The same shortcut reopens an existing match in the current round.

Press `w` to browse **Prompts** before submitting. The draft appears first as **In Pi editor** without creating an Unsent entry. Tab focuses the original for reading. Select **Enter Continue draft** or press Esc from the list to return to Quick with the same choices and note focus. Use `n` to create a separate draft.

Press `t` to edit **Temporary requirements** for this rewrite. Enter inserts a newline and Ctrl+S saves the text to the draft. Esc discards the edit. Press `v` in Quick to review the combined requirements, notes and selection sources.

**Refine result** comes first, with numbered **Result notes** below it. Scroll down to read them in order. Press `1`–`4` to focus one of the first four notes, or use `Tab` / `Shift+Tab` to move between the result and any note. In a focused note, `v` or `Esc` restores the result’s previous position. On Result, `v Expand` opens the taller reader; `v` or `Esc` collapses it without losing your place. `Esc` on the compact Result closes the reader.

Use `↑` / `↓`, `PageUp` / `PageDown`, or `Home` / `End` to browse the selected document. The line range counts rows after wrapping at the current width. The result and each focused note remember their own place; a new run starts at the top. Press `Enter` on a note to copy the full note without the result. If the system clipboard is unavailable, copying depends on your terminal’s clipboard support.

The top right shows the selected run’s model, recorded thinking level, and elapsed time when space allows. When you can switch between runs of the same draft, the title shows your position, such as `Run 3/3`, when space allows. Use `←` / `→` to switch runs. Switching runs keeps the same frame and each result’s reading position. Once the first result arrives, the reader keeps its Compact or Expanded height even if you switch to a run still in progress or start another model.

Press `a` on **Result** to put the full rewritten prompt in the editor. After explicitly focusing a note, **Accept result + note** adds only that full note after the full prompt, separated by a blank line. Scrolling into the notes does not change what Accept writes. Neither action sends a message. Refine asks before replacing unrelated text. To undo, use Pi’s editor undo key or run `/refine restore` before sending.

While queued or running, the quick preview shows this run’s submitted preferences, or their count if the names don’t fit. Press `w` to open the selected run in Workspace without interrupting it. For the full preference snapshot, press `u` then `p` there. `Esc` from Workspace returns to the quick preview without stopping the run.

In the quick preview, `Esc` cancels a running rewrite and returns to the editor, or cancels only a revision and returns to its source result. Press the Refine shortcut again to hide the preview without stopping the request. **Revise** (`f`), **Preferences** (`p`), and model selection (`m`) stay above the editor. Press `?` for shortcuts.

Use Left and Right to switch between **Prompts** and **Settings**. Prompts lists the current round first. Select **Earlier** and press `Enter` to show or hide older records. A collapsed group shows any running or queued requests. Both `/refine history` and `/refine usage` expand Earlier. Use `?` for the current actions and `Esc` to go back one level or close the workspace. Settings asks before discarding staged changes.

In **Prompts**, press `Tab` on a run to move between browsing the list and scrolling its preview. On wide terminals, a short violet highlight follows the focused title. The selected row stays highlighted.

Select a run and press `Enter` to read its result and notes. On wide terminals, the original and revision instructions appear beside the result. Press `o` to move reading focus or, on narrow terminals, switch documents. `a` still accepts the inspected result while you read the reference. Press `u` for the selected record’s token and cache counts, reference cost and context details. **Context** shows the selected sources, window omissions, and whether Refine attempted the Provider call. In Usage, `p` opens the submitted preference snapshot.

Scroll within the workspace to read long results. The frame stays stable as you switch pages and may cover part of the Pi footer in a short terminal.

To use a smaller workspace window, open **Settings → Interface → Workspace size** and select **Compact**. Press `Ctrl+S`, then close and reopen Refine. **Max** is the default. This setting resizes Workspace only; Quick keeps its own size above the editor.

In details, press `c` to compare existing results for the same original. `Tab` moves the highlighted heading and changes which run `a` and `f` act on. The footer shows which run `a` will place in the editor. `Esc` returns to that run’s details.

In fullscreen mode, drag from within either pane to copy its visible text. The starting pane owns the selection, and the keyboard target stays selected. In regular mode, press `v` in Compare to show only the selected result, drag with the terminal’s native selection, then press `Esc` to return to Compare at the same reading position.

| To… | Do this |
| --- | --- |
| Refine from the Pi editor | Press `Ctrl+\` on a new draft, then Enter. Use Space to toggle the focused Result Note. Esc returns to the editor. |
| Rewrite an Unsent draft | Press `Enter` in the quick preview to start. To choose Preferences first, press `p`, toggle items with `Space`, then return with `Esc`. In the workspace, `Tab` opens the inline checklist. Press `Enter` to start the rewrite. |
| Compare another model | Press `m` in Quick Preview, even if a run is queued, running, or failed. Choose a model and confirm with **Enter Run** to start another run of the original. Refine keeps the earlier runs and uses the same task context. |
| Revise a result | Select the result and press `f`. Enter your revision instructions, then press `Ctrl+S` to request a new rewrite. |
| Use a result | Press `a` to place it in Pi’s editor. Review and submit from Pi’s editor. |
| Stop a rewrite | Select its queued or running entry and press `x`. Closing the workspace does not stop it. |

In Workspace, press `n` to write a separate draft or `P` to manage session Preferences. `Ctrl+S` saves the draft as **Unsent**; Enter on that original starts the rewrite. Esc cancels the new draft and returns to the same position in **Prompts**.

In Refine’s multiline editors, press `Enter` for a newline and `Ctrl+S` for the action shown in the footer. In menus, `Enter` activates the selected action. For confirmations, use the key shown in the footer. Pi’s main editor and the host editor opened by **Edit candidate** use Pi’s keybindings.

An accepted result still in the editor reopens for reading. Use `n` in a task’s quick preview to start a fresh editor draft. Refine asks before clearing unrelated text and keeps a confirmed copy as an in-memory Unsent draft. A user message starting in Pi ends the round.

## Use a Pi Skill

Press `s` in Quick (with or without a draft) or while reading **Result** to open **Skill picker**. Type to search names and descriptions. Use ↑/↓ or PageUp/PageDown to move, `Tab` to preview the original Markdown, and `Esc` to return to the same search. `Enter` selects the highlighted skill, `Ctrl+X` clears a selected skill, and `Esc` closes the picker without changing your choice. Moving the highlight does not select a skill. Preview reads the file locally without executing it.

**Refine + Skill.** A skill choice belongs to the draft and follows its runs and revisions. You can change it after a rewrite, including while reading a focused note. The choice, command prefix, and preview text do not enter the rewrite request. Refine’s existing project-context settings for Pi skill metadata are unchanged.

With a skill selected, `a` puts `/skill:<name>` and the full result in the Pi editor, including the full focused note if you accept **Result + Note**. Refine keeps recognized `@` references and local file paths (including Pi's pasted-image paths) if the rewrite left them out. Review the editor before sending. Pi loads the skill only when you submit. If the skill is unavailable or the draft, editor, or result already starts with a slash command, Refine leaves the editor unchanged. Clear the picker selection to use the normal Accept flow. To use a different command, edit the appropriate text rather than nesting commands.

**Direct Skill.** Highlight a skill, press `Ctrl+S` (**Apply**), then confirm with `y`. Enter is not the confirmation key, so holding it cannot apply and then send the command. Refine puts the native command before the current draft without rewriting the draft or losing its file references. A blank editor gets just the command. Esc cancels the confirmation and returns to the same search. Confirming closes Quick without running a model or sending a message; it also ends any preparation for the next draft. Refine checks that the editor has not changed, the skill is still available, and the text has no leading slash command. Use Pi’s editor undo key if you want to undo the write.

The picker uses Pi's loaded skill commands; use `/reload` to refresh Pi after changing skill files or configuration. In Pi 1.8.0, `enableSkillCommands` only controls native autocomplete, so it does not hide callable skills here. A skill marked `disable-model-invocation` can still be selected explicitly. Older hosts that list commands without a local source path cannot preview those skills. Frequencies break search ties and order an empty search. They count editor writes from Accept or Direct Skill, not selections or executions, and are stored separately from Preference counts in `prompt-refine-skill-usage.json` in Pi's agent directory.

## Keyboard shortcut settings

The startup hint in the Pi TUI shows **Refine / Open** (`Ctrl+\` by default). If the shortcut is disabled or Pi already uses it, the hint shows `/refine`, which opens the workspace without calling a model.

Open **Settings → Interface → Keyboard shortcuts** to edit the Refine shortcuts for Pi’s editor. Only **Refine / Open** is bound by default. **View Refine**, **Choose optimizer model**, **Cycle optimizer model**, **Restore original draft**, and **Cancel refinement** are optional. The same bindings are available under `shortcuts` in [the config file](../examples/prompt-refine.json).

Use ↑/↓ to select a row. Press Enter, type the new combination, then press Enter again. Use `d` to disable the selected shortcut or `r` to restore its default. Save with `Ctrl+S`, then run `/reload`. Until then, `?` shows the active bindings.

These settings do not change keys inside Refine panels. Use `p` to open **Preferences** in Prompts, or Tab to **Preferences** and press Enter in Revise. Old `preferencesKey` settings are ignored.

## Preferences

In **Prompts**, press `p` on an editable **Unsent** original to choose preferences for its first run. On a finished original or run from the current round, `p` opens **Next run**: changes apply when you run the same original again with `m`. The original prompt and its frozen background stay the same. Earlier runs and exact retries keep their submitted preferences.

Use `P` (Shift+P) in **Prompts** to open **This session** for new prompts and explicit copies. With no selection or a queued or running item selected, `p` also opens **This session**. In an editable list, `Space` saves and updates the selection immediately; `Esc` just returns. Neither action starts a rewrite or writes to the Pi editor. The next time you load the list, successful manual selections rank choices across preference types, without group headings. The open list and submitted snapshots keep their order.

Press → from the list to open **Defaults** in the same panel. Use ↑/↓ to pick a preference and Tab or Shift+Tab to switch between the editable **Project** and **Global** columns. Press Space or Enter to cycle and save the focused value. **Project** has **Inherit → On → Off**; **Global** has **On / Off** and is available only for built-in and global entries. For example, set **Review Points** to **On** globally and **Off** in this project. Choose **Inherit** to follow Global again. On hosts that forward mouse input, click a tab to switch views or click a value to change it.

Press ← or Esc to return to the list. Saved defaults affect future drafts, not open drafts or explicit session overrides. If another Pi session is already open, reopen its Preferences list to load the change. In **This session**, Space sets an override, `S` marks it in the Library, and `r` restores inheritance. Session overrides survive a new round and reset on `/reload`.

From the **Library** list, press `n` to add an entry or use `e` and `x` to edit or delete the highlighted entry. Add highlights **Name** and Edit highlights **Instruction**. Use `↑` and `↓` to browse fields and `Enter` or `Space` to edit text. In **Instruction**, `Enter` inserts a newline and the arrow keys move the cursor. Press `Esc` to return to the fields and `Ctrl+S` to save to the library. Existing drafts retain their captured versions. To use a new version in an existing draft, deselect the old entry and select it again. Use `u` then `p` on a **Revised** run to see its submitted revision preferences, or on the original to see its initial selections. These read-only snapshots stay in memory; restored history shows them as not recorded.

On **Type** or **Scope**, press `Enter` or `Space` to cycle through the options in display order. The filled dot marks the current value. **Scope** is editable when adding an entry. Press `Esc` from the form to return to the library without saving. In the library, press `?` for shortcuts.

Press `m` in Quick to choose the optimizer for this draft. With a draft but no optimizer set, Enter opens the picker as well. Use Pi’s thinking-cycle key (normally Shift+Tab) to adjust thinking. **Enter Select** stages the model and returns to the draft, where Enter submits it.

In Quick, `r` opens **Saved requirements** for custom **Prompt rewriting** and unclassified entries. In either list, `/` searches, `o` reads the highlighted item, and `c` clears that list’s choices. Quick keeps the usage-based note order for the lifetime of the draft panel. Esc from the main panel discards choices attached to a nonempty draft. In Quick Empty, Esc keeps unbound choices and `q` discards them. Manage long-term defaults in **Workspace → Preferences → Defaults**.

For an existing result, press `f` to open **Revise**, then press `Tab` and `Enter` to open **Preferences**. `Ctrl+S` in Revise or `Enter` on an Unsent original starts a rewrite.

The built-ins add result notes and are never enabled automatically.

- **Domain Terminology** gives short definitions and distinguishes easily confused terms. Refine follows the same terminology policy with notes on or off.
- **Review Points** flags up to three choices, assumptions, or conflicts that could change the outcome.
- **What Changed** describes substantive changes to the rewritten prompt.

Write instructions for the main agent directly in the draft. Use `t` in Quick for one-off editing instructions.

Result notes share the same model call and output budget as the prompt. In Workspace, notes are read-only and `a` accepts only the prompt; focus a note in Quick Preview to append it. To request new notes without changing the prompt, select only Result notes in Revise and leave **Additional requirements** empty.

### Migrating Task requirements

The five built-in Task requirements and the `task` type are gone. Old custom `task` entries stop applying on upgrade; the next successful edit of a library removes them from that file. Before editing, back up `prompt-refine-preferences.json` in your Pi agent directory and `.pi/prompt-refine-preferences.json` in each project. In each backup, find entries with `metadata.kind` set to `task` and copy the `body` of any entry you want to reuse. Put instructions for the main agent in the draft. Put instructions for the rewrite itself in **Temporary requirements** or save them as **Prompt rewriting**.

Retired built-in defaults and usage counts stop applying immediately and are dropped when those files are next written. Remove old custom defaults marked unavailable under **Preferences → Defaults**. Saved rewrite instructions, result notes, and their defaults keep working. Refine does not create Skills or change previous results.

## Settings

Type `/refine ` to see subcommand suggestions in Pi. Run `/refine settings` to open the Settings tab directly.

- Use `/refine model` to choose the default rewrite model. Your main agent's model does not change, and Pi still manages provider authentication.
- Walk through **Context** and **Optimizer** with `↑` and `↓`. Use `Enter` or `Space` to change the highlighted setting. `Tab` jumps between the groups. Use `PgUp` / `PgDn` to read more detail about the highlighted setting.
- Open a numeric setting with `Enter` or `Space`. Type a value or press `Tab` to focus the presets. Browse with the arrow keys, then press `Enter` or `Space` to copy the highlighted preset into the value field. The filled dot marks a preset that matches the value field; `›` marks focus. `Esc` returns from the presets to the value field, or cancels the edit from the value field. Press `Enter` on the value to stage it. `Ctrl+S` saves the value in the field along with other staged settings, without adopting a preset you only highlighted. On the Settings list, `Esc` asks before discarding staged changes and closing. Context changes apply from the next round. The model, thinking level, and optimization prompt save separately.
- In **Optimizer → Quick preview notes**, choose **Below result** (default), **Hidden in Compact** (view notes via their shortcuts or expand the reader), or **Expanded** (open Ready results in the taller reader). Press `Ctrl+S` to save. This applies on the next opening and does not change which notes Refine requests.
- **Optimizer → Generate session title** is on by default. When the session is unnamed, Refine asks for a title in the same rewrite request and shows it separately from the prompt in `/refine view`. Refine checks the session name again on acceptance before applying the title. Turn the setting off and press `Ctrl+S` to omit title instructions from new requests and hide and ignore candidate titles, even for a rewrite already in progress.
- In **Optimizer → Desktop notifications**, turn on notifications for newly completed rewrites and press `Ctrl+S`. The setting is off by default and requires a terminal that supports OSC 777. Notifications contain no draft or result text. Refine still shows background progress and ready results above the editor.
- Open **Optimizer → Optimization prompt** to choose a rewrite policy. The filled dot marks the current policy. Highlight a policy and press `Enter`, then `y` to use it starting with the next round. Press `n` to add a named policy or `e` to edit the highlighted policy. Use `Tab` to move between Name and the instructions, then `Ctrl+S` and `y` to save. Saving a new policy leaves it in the list for you to select. `Esc` returns to the list, with a discard confirmation if you made edits. Existing custom policies appear as **Custom (legacy)**.
- The config file is `prompt-refine.json` in your Pi agent directory. See the [example config](../examples/prompt-refine.json); its model entry is illustrative. After editing the file, run `/reload` in Pi.

## What the rewrite provider receives

Refine sends the draft and selected context to the rewrite provider, which may differ from your main agent's provider. Conversation history can contain sensitive text. The rewrite model has no tools, and Refine does not load file contents from `@file` references.

| Context | Default | How to limit it in **Settings → Context** |
| --- | --- | --- |
| Conversation history | Up to 12 visible user or assistant messages from the current branch, within a 16,000-character budget. Raw tool results and thinking are excluded. | Lower **History messages** or **History characters**. Set either to `0` to exclude conversation history. |
| Working directory and rule sources | Refine uses the absolute working directory locally, not as a field in the request. Project rule sources are relative to that directory (e.g. `docs/AGENTS.md`); rules from elsewhere are labeled `external rule`. | No setting is needed to hide the absolute source path. Paths already in your draft, selected history or rule text are not redacted. |
| Explicit directory references | On. Refine can include bounded name listings from directories inside the working directory, not file contents. | Turn **Directory references** off. This is separate from **Directory tree**. |
| Project instructions | Off. When enabled, Refine can send rules Pi has already loaded, such as `AGENTS.md`, to the rewrite model. | **First request only** includes rules on the first request of each task, not on Revise. **Off** does not change the main agent's rules. |
| Default directory tree and skill metadata | Both off unless enabled. Refine uses the default tree only when no conversation history is included. | Turn **Project context** off to exclude rules, skills, and both kinds of directory listing. Child settings keep their values; any that were on are marked inactive. Conversation history is unaffected. |

To exclude both conversation history and project context, set either history limit to `0`, turn **Project context** off, and save with `Ctrl+S`. Use the next round for the new settings. The draft, rewrite policy, and any submitted editing instructions (including preferences enabled globally, by project, or manually) are still sent. Revise also sends the previous candidate and can include earlier editing instructions. These settings exclude conversation text, not the packet's history counts. Refine cannot redact arbitrary secrets or control a provider's retention. These context controls do not change local history storage.

## Local history and cleanup

By default, when Pi uses a session file, Refine stores submitted drafts, results, submitted initial and revision instructions, and run metadata alongside it in `<session-file>.prompt-refine.json`. It does not store unsent drafts, the full captured context, or the provider request payload. Drafts and results can still contain sensitive text. In **Prompts**, press `b` to see the storage status and file path.

- Run details show `Error: network` when Pi reports a recognizable transport failure, such as a connection reset, DNS lookup failure, or TLS error. History stores the category alone. The provider's error text and stack are excluded.
- To stop loading and saving history, set `"historyPersistence": false` in the config and run `/reload`. This does **not** delete existing files.
- These are plaintext files, not encrypted storage. The sidecar writer requests owner-only permissions (`0600` on POSIX) and limits each session to 100 runs / 2 MiB. Accepting a result can also set a previously unnamed Pi session's title. Clearing Refine history does not clear Pi metadata, the provider's records, or backups.
- To remove the saved history for the current session, run `/refine history clear` and confirm. This leaves the Pi conversation and in-memory Refine records intact, and pauses saving until the next reload.

Config and preferences are separate from history. The Pi agent directory can contain `prompt-refine.json` (model and policy) and `prompt-refine-preferences.json` (names and bodies). Global defaults live in `prompt-refine-global-preference-defaults.json` and preference selection counts in `prompt-refine-preference-usage.json` in the Pi agent directory. The `.pi/` directory in each project can contain its own `prompt-refine-preferences.json` and `prompt-refine-preference-defaults.json`. The ranking ledger keeps up to 1,024 global and built-in counts and 3,072 project counts, dropping the least recently recorded counts in each set on writes. A ranking failure does not affect the library, defaults, or selections. To reset ranking if the ledger is corrupt or oversized, close every Pi process using that agent directory and move only `prompt-refine-preference-usage.json` aside. If recording reports a leftover `.lock`, remove the exact lock in the message only after confirming no writer is active.

Removing the package leaves these files in place; if you no longer want them, close Pi and remove only the Refine files you identified. Never share a Pi profile, `.npmrc`, sidecar, or raw session to report a bug. Use a synthetic draft instead.

## If the shortcut does not work

Use `/refine` to open the workspace without a model call, or `/refine optimize <text>` to request a rewrite without the shortcut. If your draft is itself a reserved command name, use the explicit form, for example `/refine optimize model`.

Check `/hotkeys` in Pi for the loaded editor shortcut. If you still see **Refine / Open (alternate)** on startup, check which copy of the extension Pi is loading. Update it, then run `/reload`. If your terminal intercepts the key, [change **Refine / Open**](#keyboard-shortcut-settings). Refine rejects `Ctrl+I` because some terminals send the same input for Tab. Test `Ctrl+\` in Pi’s editor, not at a shell prompt, where it may send `SIGQUIT`.

In [Rex for macOS](https://www.superlogical.com/rex/docs/reference/mac-settings), set **Settings → Terminal → Keyboard → Option key** to send Alt if your binding uses Option. If it types `π`, Pi receives text, not a shortcut.
