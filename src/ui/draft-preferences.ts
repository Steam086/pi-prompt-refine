import { isKeyRelease, parseKey, truncateToWidth, type Component, type Focusable, type KeybindingsManager, type TUI } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { InlinePreferences } from "../inline-preferences.js";
import { fittingKeyHints, type KeyHint } from "../key-hints.js";
import { panelHeader } from "../panel-layout.js";
import { READING_WIDTH, sanitizeTerminalText } from "../presentation.js";
import { renderPreferenceSummary } from "../preference-row.js";
import { preferenceKey, type PreferenceRepository, type SelectedPreference } from "../revision-preferences.js";
import { quickPanelHeight, workspaceFrame, workspaceLayout, workspaceViewport, type PanelPlacement } from "../workspace-overlay.js";
import { PreferenceDefaultsView } from "./preference-defaults-view.js";
import { PreferenceClicks, preferenceHeading, preferencePanes, preferenceTabWidth } from "./preference-navigation.js";

const LIST_TAB = "This draft";

interface DraftPreferencesOptions {
  initial: SelectedPreference[];
  repository: PreferenceRepository;
  tui: TUI;
  theme: Theme;
  keys: KeybindingsManager;
  placement: PanelPlacement;
  submit(selected: readonly SelectedPreference[]): string | undefined;
  cancel(): void;
}

export function mountDraftPreferences({ initial, repository, tui, theme, keys, placement, submit, cancel }: DraftPreferencesOptions):
  Component & Focusable & { dispose(): void; returnsToEditor(): boolean } {
  let selected = initial;
  let error: string | undefined;
  let focused = false;
  let showingDefaults = false;
  let edge = 0;
  const redraw = () => tui.requestRender();
  const clicks = new PreferenceClicks();
  const picker = new InlinePreferences(repository, () => ({ selected, save: (next) => { selected = next; error = undefined; return undefined; } }),
    theme, keys, redraw, { manage: false, simple: true });
  const defaults = new PreferenceDefaultsView(repository, () => picker.preferenceLibrary, (library) => picker.setLibrary(library), () => picker.loading, redraw);
  picker.setTarget(0, true);
  const switchView = () => {
    if (!defaults.supported || defaults.saving) return;
    clicks.clear();
    showingDefaults = !showingDefaults;
    const entry = picker.highlightedEntry;
    if (showingDefaults) defaults.open(entry && preferenceKey(entry));
    picker.focused = focused && !showingDefaults;
    redraw();
  };
  return {
    get focused() { return focused; },
    set focused(value: boolean) { focused = value; picker.focused = value && !showingDefaults; },
    returnsToEditor: () => !showingDefaults && picker.hints === "select",
    invalidate: () => { clicks.clear(); picker.invalidate(); },
    dispose: () => { clicks.clear(); picker.dispose(); defaults.dispose(); },
    handleMouse: (event) => focused ? clicks.handle({ ...event, x: event.x - edge, y: event.y - edge }) : undefined,
    handleInput(data) {
      if (isKeyRelease(data)) return;
      const key = parseKey(data);
      if (showingDefaults) {
        if (key === "left" || keys.matches(data, "tui.select.cancel")) switchView();
        else { clicks.clear(); defaults.handleInput(data, keys); redraw(); }
        return;
      }
      if (key === "right" && picker.hints === "select" && defaults.supported) { switchView(); return; }
      clicks.clear();
      const action = picker.handleInput(data);
      if (action === "back") cancel();
      else if (action === "submit") error = submit(selected);
      redraw();
    },
    render(width) {
      clicks.clear();
      const { rows } = tui.terminal;
      const cap = quickPanelHeight(rows);
      edge = Number(workspaceViewport(width, rows, placement, cap).framed);
      const layout = workspaceLayout(width, rows, placement, cap);
      const cols = layout.innerWidth;
      const mode = picker.hints;
      const entry = mode === "read" ? undefined : picker.highlightedEntry;
      const warning = error ? [theme.fg("warning", truncateToWidth(`⚠ ${sanitizeTerminalText(error)}`, cols, "…"))] : [];
      const listHeight = layout.height - layout.topSeparatorHeight - layout.separatorHeight
        - Number(layout.headerHeight > 0) - Number(layout.footerHeight > 0) - warning.length;
      const panes = preferencePanes(cols, listHeight, true, theme);
      const compact = cols < 48;
      const openHint: KeyHint[] = defaults.supported ? [["→", cols < 30 ? "" : "Defaults"]] : [];
      const readHint: KeyHint[] = entry && !panes.rightWidth ? [["o", cols < 36 ? "" : "Read"]] : [];
      const hints: KeyHint[] = mode === "select" ? compact
        ? [["Esc", ""], ["↵", cols < 14 ? "" : "Refine"], ["Space", ""], ...readHint, ...openHint, ["/", ""]]
        : [["Enter", "Refine"], ["Esc", "Cancel"], ["Space", "Toggle"], ...readHint, ...openHint, ["/", "Search"], ["c", "Clear"]]
        : mode === "search" ? [["Esc", "Back"], ["Enter", "Results"]] : [["Esc", cols < 8 ? "" : "Back"], ["↑↓", "Scroll"]];
      const tabWidth = preferenceTabWidth(LIST_TAB);
      const titleText = mode === "read" ? "Read preference" : !defaults.supported || cols >= tabWidth + 20 ? "Prompt preferences"
        : cols < tabWidth ? LIST_TAB : "";
      const title = theme.fg("text", theme.bold(titleText));
      const heading = defaults.supported && mode !== "read"
        ? preferenceHeading(layout, theme, title, LIST_TAB, showingDefaults, clicks, switchView) : title;
      const chrome = panelHeader(layout, [heading], [], showingDefaults ? defaults.hints(cols, theme) : fittingKeyHints(hints, cols, theme, cols < 36 ? " " : " · "));
      const { bodyHeight, inset, headerHeight, separatorHeight, topSeparatorHeight } = chrome.layout;
      const y = topSeparatorHeight + headerHeight + separatorHeight;
      let body: readonly string[];
      if (showingDefaults) body = defaults.render(cols, bodyHeight, theme, clicks, inset, y);
      else if (mode === "read") body = picker.render(Math.min(cols, READING_WIDTH), bodyHeight, false, false);
      else {
        const list = picker.render(panes.leftWidth, bodyHeight - warning.length, !error, false, (key, row) => {
          clicks.add(inset, y + warning.length + row, panes.leftWidth, () => { picker.toggleRow(key); error = undefined; });
        });
        const summary = entry && panes.rightWidth ? renderPreferenceSummary(entry, panes.rightWidth, listHeight, theme, mode === "select") : [];
        body = [...warning, ...panes.join(list, summary)];
      }
      return workspaceFrame(width, rows, chrome.render(body, (line) => theme.fg("borderMuted", line)), theme, placement, focused, cap);
    },
  };
}
