# Native Skill Picker — Pi TUI evidence

These PNGs render terminal captures from Pi 1.8.0 in fullscreen mode. Wide Picker captures are cropped above the panel to omit the startup transcript. Refine ran against an in-process fixture provider in an isolated agent directory, with `PI_OFFLINE=1`. No credentials, real provider, or user skill files were used.

| Screen | Capture |
| --- | --- |
| 5 skills, with compact User, Project, and package labels | [Dark, 120×40](dark-picker-5-120x40.png) |
| 70 skills, with the first seven rows and a wrapped description | [Light, 120×40](light-picker-70-120x40.png) |
| 200 skills, paged to rows 194–200 | [Dark, 120×40](dark-picker-200-120x40.png) |
| Search results before and after narrowing the terminal | [Dark, 100×30](dark-picker-100x30.png) · [Light, 48×18](light-picker-48x18.png) |
| Preview of literal Markdown, including frontmatter | [Dark, 100×30](dark-preview-100x30.png) |
| Quick Result with the draft's skill selected | [Light, 100×30](light-ready-100x30.png) |
| Pi editor after Accept Result + Note, before submitting | [Dark, 100×30](dark-accepted-100x30.png) |

[Run the PTY check](../../test/pty/skill-picker.sh) from the repository root with `tmux` and `python3` available:

```sh
bash test/pty/skill-picker.sh /tmp/refine-skills-5 dark true 5
bash test/pty/skill-picker.sh /tmp/refine-skills-70 light false 70
bash test/pty/skill-picker.sh /tmp/refine-skills-200 dark true 200
bash test/pty/skill-picker.sh /tmp/refine-skills-200-light light false 200
```

At 120×40, the unchanged 16-row frame fits seven list rows plus focus details, up from four list entries. At 48×18, the picker drops details and keeps two list rows, search, and the main actions. The PTY check searches by name and by CJK description, moves focus, pages to the end of large lists, and restores search after Tab Preview and resize.

The check also verifies real Pi discovery, selection and clearing, and an editor write without a user message. Pi's system prompt contains the regular project skill but omits the user skill marked `disable-model-invocation: true`. That user skill remains callable with either setting for `enableSkillCommands`. One rewrite receives the original draft without the picker choice or skill body. Explicit Enter then produces a native `<skill>` block followed by exactly the multiline result and note, including indentation and CJK text. The check records Pi's pre-expansion `input` and post-expansion `message_start`; it does not rely on what fits in the editor viewport.

The [integration tests](../../test/integration/skill-picker.test.ts) additionally check column alignment, theme colors, short terminals, and accepting the native command from a visually clipped name. The [user guide](../tui-guide.md#use-a-pi-skill) describes the SDK and attachment boundaries.
