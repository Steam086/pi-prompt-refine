import { isKeyRelease, type Component, type Focusable, type KeybindingsManager, type TUI } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { InlinePreferences } from "../inline-preferences.js";
import { fittingKeyHints, type KeyHint } from "../key-hints.js";
import { panelHeader } from "../panel-layout.js";
import { sanitizeTerminalText } from "../presentation.js";
import type { PreferenceRepository, SelectedPreference } from "../revision-preferences.js";
import { quickPreferencesHeight, workspaceFrame, workspaceLayout, type PanelPlacement } from "../workspace-overlay.js";

const DRAFT_CHECKLIST_MAX_WIDTH = 80;

interface DraftPreferencesOptions {
  draft: string;
  initial: SelectedPreference[];
  repository: PreferenceRepository;
  sessionOverride?(key: string): boolean | undefined;
  tui: TUI;
  theme: Theme;
  keys: KeybindingsManager;
  placement: PanelPlacement;
  submit(selected: readonly SelectedPreference[]): string | undefined;
  cancel(): void;
}

export function mountDraftPreferences({ draft, initial, repository, sessionOverride, tui, theme, keys, placement, submit, cancel }: DraftPreferencesOptions):
  Component & Focusable & { dispose(): void; returnsToEditor(): boolean } {
  let selected = initial;
  let error: string | undefined;
  let focused = false;
  const excerpt = sanitizeTerminalText(draft).replace(/\s+/gu, " ").trim();
  const picker = new InlinePreferences(repository, () => ({ selected, sessionOverride, save: (next) => { selected = next; error = undefined; return undefined; } }),
    theme, keys, () => tui.requestRender(), { manage: false, heading: "Preferences · This draft", editDefaults: true });
  picker.setTarget(0, true);
  return {
    get focused() { return focused; },
    set focused(value: boolean) { focused = value; picker.focused = value; },
    returnsToEditor: () => picker.hints === "select",
    invalidate: () => picker.invalidate(),
    dispose: () => picker.dispose(),
    handleInput(data) {
      if (isKeyRelease(data)) return;
      const action = picker.handleInput(data);
      if (action === "back") cancel();
      else if (action === "submit") error = submit(selected);
      tui.requestRender();
    },
    render(width) {
      const { rows } = tui.terminal;
      const cap = quickPreferencesHeight(rows);
      const layout = workspaceLayout(width, rows, placement, cap);
      const cols = layout.innerWidth;
      const mode = picker.hints;
      const compact = cols < 40;
      const defaultKeys = picker.defaultShortcuts;
      const defaultHints: KeyHint[] = defaultKeys.length ? [[defaultKeys.join("/"), compact ? "Defaults"
        : defaultKeys.length === 2 ? "Project/global defaults" : defaultKeys[0] === "g" ? "Project default" : "Global default"]] : [];
      const hints: KeyHint[] = mode === "select"
        ? compact ? [["Esc", ""], ["↵", "Refine"], ["Space", "✓"], ...defaultHints]
          : [["Esc", "Cancel"], ["Enter", "Refine"], ["Space", "Draft"], ...defaultHints, ["/", "Search"], ["o", "Read"], ["c", "Clear"]]
        : mode === "search" ? [["Esc", "Back"], ["Enter", "Results"]] : [["Esc", "Back"], ["↑↓", "Scroll"]];
      const chrome = panelHeader({ ...layout, headerHeight: 0, separatorHeight: 0 }, [], [],
        fittingKeyHints(hints, cols, theme, compact ? " " : " · "));
      const height = chrome.layout.bodyHeight;
      const showOriginal = mode !== "read" && height >= 6;
      const warning = error || (showOriginal ? picker.warning : "");
      const feedback = picker.defaultFeedback ?? (warning ? { text: warning, color: "warning" as const } : undefined);
      const detail = feedback ? theme.fg(feedback.color, sanitizeTerminalText((feedback.color === "muted" ? "" : "⚠ ") + feedback.text))
        : showOriginal ? theme.fg("muted", `Original: ${excerpt}`) : undefined;
      const listRoom = height - Number(!!detail && height > 1);
      const listHeight = mode === "read" ? listRoom : Math.min(listRoom, picker.listHeight());
      const listWidth = mode === "read" ? cols : Math.min(cols, DRAFT_CHECKLIST_MAX_WIDTH);
      const list = picker.render(listWidth, listHeight, !feedback, false);
      // A group boundary can leave one row unused in a full list viewport. Keep the frame stable.
      if (mode !== "read") while (list.length < listHeight) list.push("");
      const body = detail ? height > 1 ? [list[0] ?? "", detail, ...list.slice(1)] : [detail] : list;
      return workspaceFrame(width, rows, chrome.render(body, (line) => theme.fg("borderMuted", line), true), theme, placement, focused, cap);
    },
  };
}
