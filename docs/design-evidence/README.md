# Refine panel design evidence

## Quick draft panel

| Capture | Visible state |
| --- | --- |
| [Dark, 100×30](quick-draft-dark.png) | Domain Terminology is checked and focused. Skill and Requirements show None. |
| [Light, 64×24](quick-draft-light.png) | Review Points is focused. Domain Terminology remains checked, and the panel shows the selected Skill and temporary text. |

The screenshots replay fullscreen Pi 1.8.0 tmux captures in Alacritty with JetBrains Mono. Start the same isolated project with `REFINE_FIXTURE_SKILLS=1 bash test/pty/demo.sh dark fullscreen` or substitute `light`. The PTY smoke exercises both themes and eight terminal sizes, including resizing with a checked note, editing requirements, and returning from Model and Workspace. [Offline fixture](../../test/pty/demo.sh) · [PTY smoke](../../test/pty/draft-request.sh) · [Draft interaction tests](../../test/integration/editor-draft-preferences.test.ts)

## Historical panel comparison

[Before: `37145ad`](before-100x30.md) · [After](after-100x30.md)

Both captures use the same synthetic journey, Pi 1.6.0 fullscreen renderer and built-in dark theme at **100 columns × 30 rows**. They show Pi’s composited screen, including the host editor where visible. ANSI styling and trailing blank cells are removed for Markdown; the captures compare text and geometry, not colors or font rendering. The renderer test exercises actual ANSI styling in both themes.

## Terminal screenshots

The screenshots replay new tmux captures from the historical revisions `37145ad` (before) and `31aa13f` (after) in Alacritty. Each pair uses the same 100×30 geometry, theme and fixture on Pi 1.6.0. [Offline fixture](../../test/pty/demo.sh)

| Screen | Before | After |
| --- | --- | --- |
| Ready, dark | [PNG](quick-ready-before.png) | [PNG](quick-ready-final.png) |
| Draft preferences, light | [PNG](quick-preferences-before.png) | [PNG](quick-preferences-final.png) |

These screenshots show the earlier layout. The [draft request evidence](../draft-request-evidence/README.md) records the menu-based entry that followed it.

## Capture the current renderer

From the repository root with dependencies installed:

```sh
npm test -- test/renderer/panel-design.test.ts
REFINE_PANEL_DESIGN_CAPTURE=/tmp/refine-panel-design.md npm test -- test/renderer/panel-design.test.ts
```

Capture mode records one representative case with a fixed spinner and clock. It does not regenerate the historical comparison above.

## Acceptance matrix

The [cross-flow test](../../test/renderer/panel-design.test.ts) follows the same journey at **80×24, 100×30, 120×36, 160×45, and 200×50**, in each of Pi’s light and dark themes. It measures frame edges in the composited Pi screen rather than inferring their positions from component output.

| Flow | Evidence |
| --- | --- |
| Prompts, Settings, and Prompt Editor | Tabs, empty and populated Prompts, and child-page frame positions; Settings persists only on explicit save; cancelling a draft leaves the host editor unchanged. |
| Preferences Library and Defaults | Long mixed-language name and instructions, long list, stable split during focus movement, search and scroll to the end, inherited Project / enabled Global status. |
| Quick draft | Toggle a note, search saved requirements, then return to the same note focus. |
| Refining and Ready | The first run keeps the draft frame height and the editor row. The Ready result uses its reading height. The long mixed-language result scrolls in Expanded through resize. |
| Model picker and Revise | Search a long model ID, reach thinking controls, cancel without requesting a run; cancel an edit, render a failed revision, and accept a later successful revision without sending it. |

The test measures the draft frame and checks the same height during the first run. It checks that Ready uses 10, 13, 16, 16, and 16 rows respectively and leaves the editor visible below the dock.

This fixture uses a mocked provider and a recording terminal, not a physical terminal session. It does not verify keyboard or IME behavior reported by an actual emulator, font-dependent width differences, or human contrast perception. See [TUI conventions](../ui-conventions.md) for the broader renderer and interaction coverage.
