# Refine panel design evidence

[Before: `37145ad`](before-100x30.md) · [After](after-100x30.md)

Both captures use the same synthetic journey, Pi 1.6.0 fullscreen renderer and built-in dark theme at **100 columns × 30 rows**. They show Pi’s composited screen, including the host editor where visible. ANSI styling and trailing blank cells are removed for Markdown; the captures compare text and geometry, not colors or font rendering. The renderer test exercises actual ANSI styling in both themes.

## Terminal screenshots

These are screenshots of Alacritty attached to an isolated tmux pane, not images generated from the text above. Each pair uses the same 100×30 geometry, theme and [in-process fixture](../../test/pty/demo.sh) on Pi 1.6.0.

| Screen | Before | After |
| --- | --- | --- |
| Ready, dark | [PNG](quick-ready-before.png) | [PNG](quick-ready-final.png) |
| Draft preferences, light | [PNG](quick-preferences-before.png) | [PNG](quick-preferences-final.png) |

These screenshots show the earlier layout. See [draft request evidence](../draft-request-evidence/README.md) for the current entry flow. To inspect it yourself, run `bash test/pty/demo.sh dark`, type `Long fixture: compare scheduling`, press the Refine shortcut, then Enter. Use `light` for the other theme. Neither uses a real provider or your Pi profile.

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
| Quick Preferences | Search and Defaults navigation in the dock; cancellation returns to the original draft without a rewrite. |
| Refining and Ready | Submitting from the menu keeps the waiting frame height and the editor row. The first result gets a larger reading area; the long mixed-language result scrolls in Expanded and stays within the terminal through resize. |
| Model picker and Revise | Search a long model ID, reach thinking controls, cancel without requesting a run; cancel an edit, render a failed revision, and accept a later successful revision without sending it. |

On the baseline, Refining was 6 rows in all five sizes. The long Ready result expanded it to 7, 9, 10, 13, and 15 rows respectively. The current test keeps both the menu and the first Refining view at 9 rows, then checks that Ready uses 10, 13, 16, 16, and 16 rows respectively and leaves the editor visible below the dock. The saved captures above show an earlier version of the flow.

This fixture uses a mocked provider and a recording terminal, not a physical terminal session. It does not verify keyboard or IME behavior reported by an actual emulator, font-dependent width differences, or human contrast perception. See [TUI conventions](../ui-conventions.md) for the broader renderer and interaction coverage.
