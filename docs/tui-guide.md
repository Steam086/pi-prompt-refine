# TUI guide

For installation and your first rewrite, start with the [README](../README.md). The native Pi TUI is the supported interface for this release.

## Start in Quick

Press `Ctrl+\` in Pi’s editor. Opening Quick never calls a model.

| Editor text | What opens |
| --- | --- |
| New draft | Check the rewrite model and thinking level, then press **Enter Refine**. |
| Empty or whitespace only | Prepare options for the next new draft. Enter cannot start a rewrite. |
| A draft or accepted result matching the current round | Reopen its preview. Options prepared for the next draft stay pending. |

In the draft panel, `Esc` or `q` returns to the editor and keeps your choices. Once attached, the choices stay with that draft text. Press `d` then `y` to discard the options without clearing the text. Cancelling Refine, switching sessions or branches, or starting a new user round clears pending choices.

### Configure one rewrite

- **Model:** `m` opens the picker. Use Pi’s thinking-cycle key (normally Shift+Tab) and **Enter Select** to return without running. If no model is set, Enter on a nonempty draft opens the picker. Use `/refine model` and **Enter Save default** for a persistent choice. Neither changes the main agent’s model.
- **Requirements:** `t` edits temporary instructions. Enter inserts a newline, Ctrl+S saves to this draft, and Esc cancels the edit. Use `r` for saved rewriting instructions or `v` to review the combined requirements and their sources. Write instructions for the main agent directly in the draft.
- **Result notes:** Use ↑/↓ and Space to toggle a note. Focus alone does not select it. In the notes and saved requirements lists, `/` searches, `o` reads an item and `Ctrl+X` clears that list’s choices. [Note types](#result-notes)
- **Skill:** `s` opens the [Skill picker](#use-a-pi-skill). A selection affects the editor command, not the rewrite.

## Work with drafts and results

While a request is queued or running, `Esc` hides the preview and `x` stops the selected request. Stopping a revision returns to its source result when available. Press Enter to retry a failed, interrupted or cancelled run. Closing Workspace also leaves requests running.

### Read and accept

Scroll with ↑/↓, PageUp/PageDown or Home/End. On the result, `v` expands or collapses the reader. `Esc` goes back one level. Press `?` for read-only help, then `Esc` to return to the same position.

**Scroll to read a note. Focus it to include it.** The footer shows what `a` will put in the editor:

| Focus | `a` writes | Other actions |
| --- | --- | --- |
| Result, even when scrolled into notes | The full rewrite without notes | `1`–`4` focus the first four notes. Tab and Shift+Tab cycle through the result and all notes. |
| Available note | The full rewrite, a blank line and just that note | Enter copies the note alone. `v` or Esc returns to the result. |

A selected skill adds its command before the text in either case. Refine asks before replacing unrelated editor text. **Accept does not send.** Before sending, use Pi’s undo key or `/refine restore` to recover the previous draft.

### Revise or run another model

- **Revise the result:** press `f`, type changes and press `Ctrl+S`. Enter inserts a newline. To choose revision Preferences first, Tab to **Preferences** and press Enter.
- **Run the original again:** press `m` in the preview, even while another request is running. **Enter Run** starts a separate request using the same original and conversation context. Earlier results and defaults stay unchanged. Use ←/→ to switch runs. Each result and focused note keeps its reading position.
- **Start fresh:** press `n` in the compact result view. Refine asks before clearing unrelated text and keeps a confirmed copy in memory as **Unsent**. A round ends when Pi starts processing the next user message, not when you accept.

### Workspace

Press `w` from Quick or run `/refine` in Pi. Use ←/→ to switch between **Prompts** and **Settings**. Esc returns one level. From Quick, the unsubmitted editor draft appears as **In Pi editor**; Enter on that row returns to Quick without creating an Unsent record.

| In Prompts | Action |
| --- | --- |
| `n` / `i` | Create or edit an original. Ctrl+S saves it as **Unsent**. Enter on an Unsent original starts the rewrite. Tab opens its inline preference checklist. |
| Tab / Enter on a run | Tab focuses the preview for scrolling. Enter opens details. Use `o` to read the original or revision instructions. |
| `c` in details | Compare existing results for the same original. Tab selects which result `a` accepts or `f` revises. Esc returns to its details. |
| `u` / `b` | Inspect usage, reference cost and context, or check storage. In Usage, `p` shows the submitted preferences. |
| Enter on **Earlier** | Show or hide previous rounds. `/refine history` and `/refine usage` open the list with Earlier expanded. |

In fullscreen Compare, drag within a pane to copy its visible text. In regular mode, press `v` to show the selected result alone, select text in your terminal, then press Esc to return.

## Use a Pi Skill

Press `s` in Quick or while reading a result or note. **Skill picker** searches only commands loaded in this Pi session. It ranks fuzzy name matches ahead of description matches. Use ↑/↓ to highlight a skill, Tab to preview local Markdown when a path is available, and Esc to return to the search. Browsing does not run or install anything.

- **Select for acceptance:** Enter attaches the skill to this draft, including its runs and revisions. `Ctrl+X` clears the selection. When you accept with `a`, Refine prefixes the result with `/skill:<name>` and preserves recognized `@` references and local file paths omitted by the rewrite. The picker choice and preview do not enter the rewrite request. The separate skill metadata setting still applies.
- **Apply directly:** `Ctrl+S` shows the command. Confirm with `y` to prefix the current editor text without rewriting it, or Esc to cancel. A blank editor gets just the command. Applying ends any next-draft preparation. Use Pi’s editor undo key to undo it.

Neither path sends the command. Review the text before submitting it to Pi. Refine refuses to nest slash commands or use an unavailable skill. Clear the selection to accept normally.

Run `/reload` after changing skill files. In Pi 1.8.0, `enableSkillCommands` controls autocomplete, not availability here. A skill marked `disable-model-invocation` can still be chosen explicitly. Refine counts successful editor writes, not selections or executions, in `prompt-refine-skill-usage.json` in Pi’s agent directory. Counts order an empty search and break ties.

## Keyboard shortcut settings

The startup hint in the Pi TUI shows **Refine / Open** (`Ctrl+\` by default). If the shortcut is disabled or Pi already uses it, the hint shows `/refine`, which opens the workspace without calling a model.

Open **Settings → Interface → Keyboard shortcuts** to edit the Refine shortcuts for Pi’s editor. Only **Refine / Open** is bound by default. **View Refine**, **Choose optimizer model**, **Cycle optimizer model**, **Restore original draft**, and **Cancel refinement** are optional. The same bindings are available under `shortcuts` in [the config file](../examples/prompt-refine.json).

Use ↑/↓ to select a row. Press Enter, type the new combination, then press Enter again. Use `d` to disable the selected shortcut or `r` to restore its default. Save with `Ctrl+S`, then run `/reload`. Until then, `?` shows the active bindings.

These settings do not change keys inside Refine panels. Use `p` to open **Preferences** in Prompts, or Tab to **Preferences** and press Enter in Revise. Old `preferencesKey` settings are ignored.

## Preferences

In **Prompts**, check the scope before changing a selection. Space saves the choice immediately. Esc returns without undoing it. Neither action calls a model.

| Key | Scope |
| --- | --- |
| `p` on an editable **Unsent** draft | The first run of this draft. |
| `p` on a finished original or run in this round | **Next run** with `m`. Earlier runs and exact retries keep their submitted preferences. |
| `P` (Shift+P), or `p` with nothing selected or a request in progress | **This session**: future drafts and explicit copies. `S` marks an override; `r` restores inheritance. Overrides reset on `/reload`. |
| `u` then `p` on a run | Read-only snapshot of the submitted choices. These snapshots are not restored from disk. |

**Library:** Use `n` to add, `e` to edit or `x` to delete. Press Enter to edit a field, Esc to return to the form and Ctrl+S to save. Choose the storage scope when adding an entry. Open drafts keep their snapshots; deselect and reselect an entry to adopt a newer version.

**Defaults:** Press → from Library. Tab between **Project** and **Global**. Space or Enter cycles and saves the value. Global defaults apply to built-in and global entries. Projects can inherit or override them. For example, turn **Review Points** on globally but off in this project. Choose **Inherit** to follow Global again. Defaults affect future drafts, not open drafts or session overrides. Press ← or Esc to return.

### Result notes

The built-in **Result notes** are opt-in:

- **Domain Terminology** gives short definitions and distinguishes easily confused terms. Refine follows the same terminology policy with notes on or off.
- **Review Points** flags up to three choices, assumptions, or conflicts that could change the outcome.
- **What Changed** describes substantive changes to the rewritten prompt.

Result notes share the same model call and output budget as the prompt. Workspace never includes notes on acceptance. Focus a note in Quick Preview to append it. To request new notes without changing the prompt, select only Result notes in Revise and leave **Additional requirements** empty.

### Migrating Task requirements

The five built-in Task requirements and the `task` type are gone. Old custom `task` entries stop applying on upgrade; the next successful edit of a library removes them from that file. Before editing, back up `prompt-refine-preferences.json` in your Pi agent directory and `.pi/prompt-refine-preferences.json` in each project. In each backup, find entries with `metadata.kind` set to `task` and copy the `body` of any entry you want to reuse. Put instructions for the main agent in the draft. Put instructions for the rewrite itself in **Temporary requirements** or save them as **Prompt rewriting**.

Retired built-in defaults and usage counts stop applying immediately and are dropped when those files are next written. Remove old custom defaults marked unavailable under **Preferences → Defaults**. Saved rewrite instructions, result notes, and their defaults keep working. Refine does not create Skills or change previous results.

## Settings

Type `/refine ` to see subcommand suggestions in Pi. Run `/refine settings` to open the Settings tab directly.

Use ↑/↓ to browse, Tab to jump between groups, Enter or Space to edit, and PgUp/PgDn to read details. **Ctrl+S saves rows marked `*`.** Esc asks before discarding staged changes, even after you switch back to Prompts. Press `n` to return to Settings and keep editing. Save **Default model** in its picker. **Thinking** changes in Settings save immediately.

For numeric settings, type a value or press Tab to browse presets. Enter or Space copies a preset into the field. Highlighting one is not enough. Enter on the field stages it; Ctrl+S saves the field and all other staged settings. Context changes apply next round.

| Setting | Effect |
| --- | --- |
| **Interface → Workspace size** | **Max** by default. Choose **Compact** and reopen Refine for a smaller Workspace. Quick is unaffected. |
| **Interface → Quick preview notes** | **Below result** by default. **Hidden in Compact** keeps note shortcuts available. **Expanded** opens the taller reader. Applies next time you open Quick and does not change the notes requested. |
| **Interface → Desktop notifications** | Off by default. Requires OSC 777 support. Notifications contain no draft or result text. |
| **Optimizer → Generate session title** | On by default. For an unnamed session, Refine requests a title alongside the rewrite. Preview it in `/refine view`. Acceptance applies it only if the session is still unnamed. Turning this off also ignores pending titles. |

**Optimizer → Output token limit** shows the default model’s cap. With Thinking on, Refine needs at least 2,048 output tokens for reasoning and the answer together. If the model itself allows fewer, choose another model or turn Thinking off where supported. Settings also checks whether the selected rewrite policy fits with a minimal draft and no background. You can still save a limit for a different model. Each run checks the actual input and selected model before sending.

**Optimizer → Optimization prompt** controls the rewrite policy. Press Enter then `y` to use the highlighted policy starting next round. Use `n` to add or `e` to edit, Tab between the fields, then Ctrl+S and `y` to save. Saving a new policy does not select it. Older custom policies appear as **Custom (legacy)**.

To edit the file directly, see [the example config](../examples/prompt-refine.json). Save `prompt-refine.json` in Pi’s agent directory and run `/reload`.

## What the rewrite provider receives

Refine sends the draft and selected context to the rewrite provider, which may differ from your main agent's provider. Conversation history can contain sensitive text. The rewrite model has no tools, and Refine does not load file contents from `@file` references.

| Context | Default | How to limit it in **Settings → Context** |
| --- | --- | --- |
| Conversation history | Up to 12 visible user or assistant messages from the current branch, within a 16,000-character budget. Raw tool results and thinking are excluded. | Turn off **Conversation history** to exclude message text. Both limits stay editable and are restored when you turn history back on. |
| Working directory and rule sources | Refine uses the absolute working directory locally, not as a field in the request. Project rule sources are relative to that directory (e.g. `docs/AGENTS.md`); rules from elsewhere are labeled `external rule`. | No setting is needed to hide the absolute source path. Paths already in your draft, selected history or rule text are not redacted. |
| Explicit directory references | On. Refine can include bounded name listings from directories inside the working directory, not file contents. | Turn **Directory references** off. This is separate from **Directory tree**. |
| Project instructions | Off. When enabled, Refine can send rules Pi has already loaded, such as `AGENTS.md`, to the rewrite model. | **First request only** includes rules on the first request of each task, not on Revise. **Off** does not change the main agent's rules. |
| Default directory tree and skill metadata | Both off unless enabled. Refine uses the default tree only when no conversation history is included. | Turn **Project context** off to exclude rules, skills, and both kinds of directory listing. Child settings keep their values; any that were on are marked inactive. Conversation history is unaffected. |

If **Directory tree** is on, turning history off can include directory names on every request. To exclude both sources of background, turn off **Conversation history** and **Project context** and press Ctrl+S. These changes apply next round. Existing drafts and retries keep their captured context.

The draft, rewrite policy, and any submitted editing instructions (including preferences enabled globally, by project, or manually) are still sent. Revise also sends the previous candidate and can include earlier editing instructions. These settings exclude conversation text, not the packet's history counts. Refine cannot redact arbitrary secrets or control a provider's retention. These context controls do not change local history storage.

## Local history and cleanup

By default, when Pi uses a session file, Refine stores submitted drafts, results, submitted initial and revision instructions, and run metadata alongside it in `<session-file>.prompt-refine.json`. It does not store unsent drafts, note text, the full captured context or the provider request payload. Drafts and results can still contain sensitive text. In **Prompts**, press `b` to see the storage status and file path.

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
