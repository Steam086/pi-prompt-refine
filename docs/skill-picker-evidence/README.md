# Native Skill Picker — Pi TUI evidence

These PNGs render terminal captures from Pi 1.8.0 in fullscreen mode. Refine ran against an in-process fixture provider in an isolated agent directory, with `PI_OFFLINE=1`. No credentials, real provider, or user skill files were used.

| Screen | Capture |
| --- | --- |
| Search with User, Project, and User package sources | [Dark, 100×30](dark-picker-100x30.png) · [Light, 48×18](light-picker-48x18.png) |
| Preview of literal Markdown, including frontmatter | [Dark, 100×30](dark-preview-100x30.png) |
| Quick Result with the draft's skill selected | [Light, 100×30](light-ready-100x30.png) |
| Pi editor after Accept Result + Note, before submitting | [Dark, 100×30](dark-accepted-100x30.png) |

[Run the PTY check](../../test/pty/skill-picker.sh) from the repository root with `tmux` and `python3` available:

```sh
bash test/pty/skill-picker.sh /tmp/refine-skill-dark dark true
bash test/pty/skill-picker.sh /tmp/refine-skill-light light false
```

Both runs verify real Pi discovery, list navigation and resize, preview through the end of the file, selection and clearing, and an editor write without a user message. Pi's system prompt contains the regular project skill but omits the user skill marked `disable-model-invocation: true`. That user skill remains callable with either setting for `enableSkillCommands`. One rewrite receives the original draft without the picker choice or skill body. Explicit Enter then produces a native `<skill>` block followed by exactly the multiline result and note, including indentation and CJK text. The check records Pi's pre-expansion `input` and post-expansion `message_start`; it does not rely on what fits in the editor viewport.

The [integration tests](../../test/integration/skill-picker.test.ts) additionally cover result-only Accept, attachment references, conflict and stale selection guards, draft and session boundaries, model request isolation through Revise, and preference and viewport restoration. The [user guide](../tui-guide.md#use-a-pi-skill) describes the SDK and attachment boundaries.
