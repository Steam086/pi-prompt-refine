import { isKeyRelease, parseKey, type Component, type Focusable, type KeybindingsManager, type TUI } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { InlinePreferences } from "../inline-preferences.js";
import { fittingKeyHints, type KeyHint } from "../key-hints.js";
import { panelHeader } from "../panel-layout.js";
import { sanitizeTerminalText } from "../presentation.js";
import type { PreferenceRepository, SelectedPreference } from "../revision-preferences.js";
import { quickPreferencesHeight, workspaceFrame, workspaceLayout, workspaceViewport, type PanelPlacement } from "../workspace-overlay.js";
import { PreferenceDefaultsView } from "./preference-defaults-view.js";
import { PreferenceClicks, preferenceHeading, preferenceTabWidth } from "./preference-navigation.js";

const DRAFT_CHECKLIST_MAX_WIDTH = 80;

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
  let bodyDemand = Infinity;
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
    if (showingDefaults) defaults.open(picker.highlightedKey);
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
      const cap = quickPreferencesHeight(rows);
      edge = Number(workspaceViewport(width, rows, placement, cap).framed);
      const layout = { ...workspaceLayout(width, rows, placement, cap), separatorHeight: 0 };
      const cols = layout.innerWidth;
      const compact = cols < 40;
      const mode = picker.hints;
      const openHint: KeyHint[] = defaults.supported ? [["→", cols < 32 ? "" : "Defaults"]] : [];
      const hints: KeyHint[] = mode === "select" ? compact ? [["Esc", ""], ["↵", "Refine"], ["Space", cols < 24 ? "" : "✓"], ...openHint]
          : [["Esc", "Cancel"], ["Enter", "Refine"], ["Space", "Toggle"], ...openHint, ["/", "Search"], ["o", "Read"], ["c", "Clear"]]
        : mode === "search" ? [["Esc", "Back"], ["Enter", "Results"]] : [["Esc", "Back"], ["↑↓", "Scroll"]];
      const tabWidth = preferenceTabWidth("This Draft");
      const titleText = cols < tabWidth ? "This Draft" : cols < tabWidth + 20 ? "" : "Prompt Preferences";
      const title = theme.fg("text", theme.bold(titleText));
      const heading = defaults.supported ? preferenceHeading(layout, theme, title, "This Draft", showingDefaults, clicks, switchView) : title;
      const chrome = panelHeader(layout, [heading], [], showingDefaults ? defaults.hints(cols, theme)
        : fittingKeyHints(hints, cols, theme, compact ? " " : " · "));
      const { bodyHeight, inset, headerHeight } = chrome.layout;
      if (!showingDefaults) bodyDemand = mode === "read" ? Infinity : Math.max(3, picker.listHeight() + Number(!!(error || picker.warning)));
      const height = Math.min(bodyHeight, bodyDemand);
      const y = headerHeight + layout.topSeparatorHeight;
      let body: string[];
      if (showingDefaults) body = defaults.render(Math.min(cols, DRAFT_CHECKLIST_MAX_WIDTH), height, theme, clicks, inset, y);
      else if (error && height < 2) body = [theme.fg("warning", `⚠ ${sanitizeTerminalText(error)}`)];
      else {
        const listWidth = mode === "read" ? cols : Math.min(cols, DRAFT_CHECKLIST_MAX_WIDTH);
        const warning = error ? [theme.fg("warning", `⚠ ${sanitizeTerminalText(error)}`)] : [];
        body = [...warning, ...picker.render(listWidth, height - warning.length, !error, false, (key, row) => {
          clicks.add(inset, y + warning.length + row, listWidth, () => { picker.toggleRow(key); error = undefined; });
        })];
      }
      while (body.length < height) body.push("");
      return workspaceFrame(width, rows, chrome.render(body, (line) => theme.fg("borderMuted", line), true), theme, placement, focused, cap);
    },
  };
}
