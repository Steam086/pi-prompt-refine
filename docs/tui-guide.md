# TUI guide

For installation and your first rewrite, start with the [README](../README.md). The native Pi TUI is the supported interface for this release.

## Work with drafts and results

Press `Ctrl+\` to open the quick preview above the Pi editor. Refine highlights its border and title while it owns the keyboard. The editor stays visible but muted, without its cursor. Compact uses up to about 30% of the terminal height. It gives the rewritten prompt first use of that space. If the full prompt fits, Compact previews any built-in or custom result notes that fit in full below it. An oversized note does not block a shorter one later in the list.

Press `v` to expand the preview without losing your place. A footer hint like `v Expand [2 notes]` means two notes aren’t visible yet. If the expanded header says `Result notes below`, scroll down to `Result notes · preview only`.

The top right shows the selected run’s model, recorded thinking level, and elapsed time when space allows. When you can switch between runs of the same draft, the title shows your position, such as `← Run 3/3 →`, when space allows. Use `←` and `→` to switch; the footer also shows `←→ Switch`. With only one run to show, use `w` to browse other drafts in the workspace. Compact can grow to fit a different run, but doesn’t shrink as you switch back and forth.

Press `a` to put the full result in the editor without sending it. If the editor contains unrelated text, Refine asks before replacing it. To undo acceptance, use Pi's editor undo key shown in the notification or run `/refine restore` before sending.

Press `Esc` to go back one level without applying changes. In **Refining**, it cancels the request and returns to the editor. In **Revising**, it cancels only the revision and returns to its source result. Press the Refine shortcut again to hide a running preview without stopping the request. **Revise** (`f`), **Preferences** (`p`), and model selection (`m`) stay above the editor. Press `w` for the workspace or `?` for shortcuts.

The workspace has three tabs: **Preview** for the current round, **Usage** for current and earlier records, and **Settings** for configuration. Use the Left and Right arrow keys to switch tabs and `?` to see the actions available for your current selection. Press `Esc` from a top-level tab to close the workspace. Settings asks before discarding staged changes. In a subpage, such as Usage record details, `Esc` returns to the parent page.

Scroll within the workspace to read long results. The frame stays stable as you switch pages and may cover part of the Pi footer in a short terminal.

With Pi's mouse support enabled, wheel over a document to scroll its pane. Drag across visible text to copy from that pane. The current action target stays selected.

| To… | Do this |
| --- | --- |
| Refine from the Pi editor | With an optimizer selected, type a new draft and press `Ctrl+\`. Each new draft starts with the captured session choices, including inherited global and project defaults. An exact match opens the existing task. |
| Rewrite an Unsent draft | Press `Enter` in the quick preview to start. To choose Preferences first, press `p`, toggle items with `Space`, then return with `Esc`. In the workspace, `Tab` opens the inline checklist. Press `Enter` to start the rewrite. |
| Try a different model | Select the draft or a run and press `m`. In the quick preview, `m` also works while a request is queued or running. Choose a model and press `Enter` to run the same original without stopping the current request or changing your default model. |
| Revise a result | Select the result and press `f`. Enter your revision instructions, then press `Ctrl+S` to request a new rewrite. |
| Use a result | Press `a` to put it in the Pi editor **without sending**. Review and submit it yourself, or press `s` in result details to send directly. The first direct send after loading asks for confirmation. |
| Stop a rewrite | Select its queued or running entry and press `x`. Closing the workspace does not stop it. |

In **Settings → Keyboard shortcuts**, use ↑/↓ to select **Refine / Open** or **Preferences**. Press Enter, type the combination, and confirm with Enter. Use `d` to disable the selected shortcut or `r` to restore its default. Save with `Ctrl+S`, then run `/reload` in Pi. Until reload, help shows the active shortcut.

Keep optional bindings in `prompt-refine.json` in your Pi agent directory. Refine rejects a global `Ctrl+I` binding because some terminals send the same input for Tab. If your configuration already uses `Ctrl+I`, change the conflicting entry in the file and run `/reload`.

When the editor is empty or contains only whitespace, the shortcut resumes an actionable task in the current round. If there is none, the quick preview shows **No drafts to refine**. It does not create a draft or call a model. Press `Esc` to return to the editor, `p` to choose session preferences, or `w` to open the workspace. `/refine` still opens the workspace directly.

An accepted result still in the editor reopens for reading. Use `n` in a task’s quick preview to start a fresh editor draft. Refine asks before clearing unrelated text and keeps a confirmed copy as an in-memory Unsent draft. A user message starting in Pi ends the round.

### Preferences

In **Preview**, press `p` on an editable **Unsent** original to choose preferences for its first run. On a finished original or run, `p` opens **Next run**: changes apply when you run the same original again with `m`. The original prompt and its frozen background stay the same. Earlier runs and exact retries keep their submitted preferences.

Use `P` (Shift+P) in **Preview** to open **This session** for new prompts and explicit copies. With no selection or a queued or running item selected, `p` also opens **This session**. In an editable list, `Space` saves and updates the selection immediately; `Esc` just returns. Neither action starts a rewrite or writes to the Pi editor.

To request **In Your Own Words** for new drafts in every project, highlight it in the Preferences list and press `G` (Shift+G). Press `G` again to turn the global default off. This works for **Built-in** and **Global** entries. **Project** entries stay local. If another Pi session is already open, reopen its Preferences list to load the change.

Use `g` for a project exception. For example, if **In Your Own Words** is on globally, press `g` to turn it off in this project. Press `g` again to follow the global default. In **This session**, use `Space` for a session override and `r` to follow the defaults again. The Library checkbox shows the effective selection. The markers beside the name are `S` for an explicit session override, `g+` for project on, `g−` for project off, and `G+` for global on. An unchecked box with `S G+` means the session turned off a globally enabled preference. An unchecked box with `g− G+` means the project turned it off. The rightmost label gives the entry's storage source. Defaults apply when capturing future drafts. Session overrides survive a new round and reset on `/reload`.

From the **Library** list, press `n` to add an entry or use `e` and `d` to edit or delete the highlighted entry. Add highlights **Name** and Edit highlights **Instruction**. Use `↑` and `↓` to browse fields and `Enter` or `Space` to edit text. In **Instruction**, `Enter` inserts a newline and the arrow keys move the cursor. Press `Esc` to return to the fields and `Ctrl+S` to save to the library. Existing drafts retain their captured versions. To use a new version in an existing draft, deselect the old entry and select it again. In **Usage**, press `p` on a **Revised** run to see the preferences submitted for that revision, or on the original to see its initial selections. These read-only snapshots stay in memory; restored history shows them as not recorded.

On **Type** or **Scope**, press `Enter` or `Space` to cycle through the options in display order. The filled dot marks the current value. **Scope** is editable when adding an entry. Press `Esc` from the form to return to the library without saving. In the library, press `?` for shortcuts.

With text in the Pi editor, press the Preferences shortcut to open **Preferences · This draft**. The default is `Ctrl+Q` on macOS (`Alt+P` if Pi or Refine already uses it) and `Alt+P` elsewhere. The list starts from the session's effective selection. `S` shows an explicit session override, and **Space Draft** toggles the checkbox for this draft. Use `o` to read and Enter from the list to refine. On the list, `g` and `G` also save project and global defaults for future drafts without changing this draft's checkboxes or session overrides. Esc leaves the editor untouched and discards temporary choices without creating an Unsent draft. It does not undo defaults already saved. Use **Settings → Keyboard shortcuts → Preferences** to change or disable the shortcut.

For an existing result, press `f` to open **Revise**, then use the Preferences shortcut (or `Tab`, then `Enter`) to choose preferences for the revision draft. `Ctrl+S` in Revise or `Enter` on an Unsent original starts a rewrite; `Space` in a chooser never does.

The built-ins appear when the library loads. An upgrade does not enable new preferences for you.

- Combine **Minimal Changes** and **Verify Results** to ask the main agent for a focused change and evidence that it works. A requested refactor stays in scope. For analysis-only tasks, verification stays read-only.
- Use **Plan Only** to turn a broad goal into a request for an implementation plan. It does not change Pi's tool permissions. If the draft explicitly asks for implementation now, that request wins. To change it before the first rewrite, edit the draft to say “Plan this round only. Do not implement.” If you already have a result, press `f` to open **Revise** and put that correction in **Additional requirements**.
- Choose **Long-Running Task** when the main agent should follow useful leads itself instead of handing back a list of next steps. It should stop once it has the result, further work is unlikely to help, or it needs your decision or permission. Pair it with **Plan Only** to investigate until there is enough evidence for a plan, without implementing it. This changes the prompt; it does not keep Pi running or resume an interrupted task.
- Choose **In Your Own Words** for a short restatement or **Review Points** for up to three choices, assumptions, or conflicts that could change the outcome. You can choose both. If nothing needs a decision, Review Points asks for one short sentence.

Result notes appear below the prompt and share the same model call and output budget. Accept and Send use only the prompt, even if a note is unavailable. To request new notes without changing the prompt, select only Result notes in Revise and leave **Additional requirements** empty.

## Settings

Type `/refine ` to see subcommand suggestions in Pi. Run `/refine settings` to open the Settings tab directly.

- Use `/refine model` to choose the default rewrite model. Your main agent's model does not change, and Pi still manages provider authentication.
- Walk through **Context** and **Optimizer** with `↑` and `↓`. Use `Enter` or `Space` to change the highlighted setting. `Tab` jumps between the groups. Use `PgUp` / `PgDn` to read more detail about the highlighted setting.
- Open a numeric setting with `Enter` or `Space`. Type a value or press `Tab` to focus the presets. Browse with the arrow keys, then press `Enter` or `Space` to copy the highlighted preset into the value field. The filled dot marks a preset that matches the value field; `›` marks focus. `Esc` returns from the presets to the value field, or cancels the edit from the value field. Press `Enter` on the value to stage it. `Ctrl+S` saves the value in the field along with other staged settings, without adopting a preset you only highlighted. On the Settings list, `Esc` asks before discarding staged changes and closing. Context changes apply from the next round. The model, thinking level, and optimization prompt save separately.
- In **Optimizer → Quick preview notes**, choose **Hidden** for a prompt-only Compact view, **When they fit** to preview whole notes in the default Compact view, or **Expanded** to open Ready results in the full reader. Press `Ctrl+S` to save. The setting applies the next time you open the quick preview and does not change which notes Refine requests. With **Expanded**, press `v` to return to Compact and preview the notes that fit.
- **Optimizer → Generate session title** is on by default. When the session is unnamed, Refine asks for a title in the same rewrite request and shows it separately from the prompt in `/refine view`. Refine checks the session name again before applying a title on acceptance or successful Send. Turn the setting off and press `Ctrl+S` to omit title instructions from new requests and hide and ignore candidate titles, even for a rewrite already in progress.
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

By default, when Pi uses a session file, Refine stores submitted drafts, results, submitted initial and revision instructions, and run metadata alongside it in `<session-file>.prompt-refine.json`. It does not store unsent drafts, the full captured context, or the provider request payload. Drafts and results can still contain sensitive text. In **Usage**, press `b` to see the storage status and file path.

- **Usage** shows `Error: network` when Pi reports a recognizable transport failure, such as a connection reset, DNS lookup failure, or TLS error. History stores the category alone. The provider's error text and stack are excluded.
- To stop loading and saving history, set `"historyPersistence": false` in the config and run `/reload`. This does **not** delete existing files.
- These are plaintext files, not encrypted storage. The sidecar writer requests owner-only permissions (`0600` on POSIX) and limits each session to 100 runs / 2 MiB. Accepting or sending a result can also set a previously unnamed Pi session's title. Clearing Refine history does not clear Pi metadata, the provider's records, or backups.
- To remove the saved history for the current session, run `/refine history clear` and confirm. This leaves the Pi conversation and in-memory Refine records intact, and pauses saving until the next reload.

Config and preferences are separate from history. The Pi agent directory can contain `prompt-refine.json` (model and policy) and `prompt-refine-preferences.json` (names and bodies). Global defaults live in `prompt-refine-global-preference-defaults.json` in the Pi agent directory. The `.pi/` directory in each project can contain its own `prompt-refine-preferences.json` and `prompt-refine-preference-defaults.json`. Removing the package leaves these files in place; if you no longer want them, close Pi and remove only the Refine files you identified. Never share a Pi profile, `.npmrc`, sidecar, or raw session to report a bug. Use a synthetic draft instead.

## If the shortcut does not work

In [Rex for macOS](https://www.superlogical.com/rex/docs/reference/mac-settings), **Settings → Terminal → Keyboard → Option key** controls whether Option sends Alt or types special characters. Set the Option key you use to send Alt. If it types `π`, Pi receives text, not a shortcut. To use the macOS default `Ctrl+Q` instead, restore the **Preferences** default with `r` in **Settings → Keyboard shortcuts**, save, and run `/reload`. If your terminal or multiplexer intercepts it, choose a different unused shortcut there.

Use `/refine` to open the workspace without a model call, or `/refine optimize <text>` to request a rewrite without the shortcut. If your draft is itself a reserved command name, use the explicit form, for example `/refine optimize model`. Check `/hotkeys` in Pi to see the loaded binding. Avoid testing `Ctrl+\` at a shell prompt: it may send `SIGQUIT`.
