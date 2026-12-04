import { isKeyRelease, isKeyRepeat, parseKey, truncateToWidth, visibleWidth, type Component, type Focusable, type KeybindingsManager, type TUI } from "@earendil-works/pi-tui";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { InlinePreferences } from "../inline-preferences.js";
import { formatKeyHint, keyHelpSections, fittingKeyHints, type KeyHint } from "../key-hints.js";
import { fittingHints, panelHeader } from "../panel-layout.js";
import { READING_WIDTH, sanitizeTerminalText } from "../presentation.js";
import { renderPreferenceSummary } from "../preference-row.js";
import { preferenceKey, type PreferenceRepository, type SelectedPreference } from "../revision-preferences.js";
import { quickPanelHeight, workspaceFrame, workspaceLayout, workspaceViewport, type PanelPlacement } from "../workspace-overlay.js";
import { PreferenceDefaultsView } from "./preference-defaults-view.js";
import { PreferenceClicks, preferenceHeading, preferencePanes } from "./preference-navigation.js";

const LIST_TAB = "This draft";
const REFINE: KeyHint = ["Enter", "Refine"];
const MODEL: KeyHint = ["m", "Model"];
const TOGGLE: KeyHint = ["Space", "Toggle"];
const CANCEL: KeyHint = ["Esc", "Cancel"];
const READ: KeyHint = ["o", "Read"];
const HELP: KeyHint = ["?", "Help"];
const SEARCH: KeyHint = ["/", "Search"];
const DEFAULTS: KeyHint = ["→", "Defaults"];

interface DraftRequestOptions {
  initial: SelectedPreference[];
  repository: PreferenceRepository;
  tui: TUI;
  theme: Theme;
  keys: KeybindingsManager;
  placement: PanelPlacement;
  model(): { name: string; thinking?: ModelThinkingLevel };
  chooseModel(): void;
  submit(selected: readonly SelectedPreference[]): string | undefined;
  cancel(): void;
}

function modelLine(name: string, thinking: ModelThinkingLevel | undefined, width: number, theme: Theme): string {
  const label = width >= 18 ? theme.fg("text", theme.bold("Model")) + "  " : "";
  const level = theme.fg("muted", ` · ${thinking ?? "—"}`);
  const room = width - visibleWidth(label + level);
  const model = sanitizeTerminalText(name).replaceAll("\n", " ");
  return room > 0 ? label + theme.fg("text", truncateToWidth(model, room, "…")) + level : truncateToWidth(model, width, "…");
}

function draftHints(width: number, theme: Theme, focused: boolean, showDefaults: boolean): string {
  const core: KeyHint[] = width >= 50 ? [REFINE, MODEL, TOGGLE, CANCEL]
    : width >= 33 ? [["↵", "Refine"], MODEL, ["Space", ""], ["Esc", ""]]
    : [["↵", ""], ["m", ""], ["Space", ""], ["Esc", ""]];
  const secondary: KeyHint[] = width >= 68 ? [READ, HELP] : [["?", ""], ["o", ""]];
  const [primary, ...rest] = [...core, ...secondary, SEARCH, ...(showDefaults ? [DEFAULTS] : [])];
  return fittingHints([
    focused ? theme.fg("accent", theme.bold(primary!.filter(Boolean).join(" "))) : formatKeyHint(primary!, theme),
    ...rest.map(hint => formatKeyHint(hint, theme)),
  ], width, theme.fg("muted", width < 19 ? " " : " · "));
}

export function mountDraftRequest({ initial, repository, tui, theme, keys, placement, model, chooseModel, submit, cancel }: DraftRequestOptions):
  Component & Focusable & { dispose(): void; returnsToEditor(): boolean } {
  let selected = initial;
  let error: string | undefined;
  let focused = false;
  let showingDefaults = false;
  let help = false;
  let helpScroll = 0;
  let helpEnd = 0;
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
    set focused(value: boolean) { focused = value; picker.focused = value && !showingDefaults && !help; },
    returnsToEditor: () => !showingDefaults && !help && picker.hints === "select",
    invalidate: () => { clicks.clear(); picker.invalidate(); },
    dispose: () => { clicks.clear(); picker.dispose(); defaults.dispose(); },
    handleMouse: (event) => focused ? clicks.handle({ ...event, x: event.x - edge, y: event.y - edge }) : undefined,
    handleInput(data) {
      if (isKeyRelease(data)) return;
      const key = parseKey(data);
      const back = keys.matches(data, "tui.select.cancel");
      clicks.clear();
      if (showingDefaults) {
        if (key === "left" || back) switchView();
        else { defaults.handleInput(data, keys); redraw(); }
        return;
      }
      if (help) {
        if (back || key === "?") { help = false; picker.focused = focused; }
        else if (key === "up") helpScroll = Math.max(0, helpScroll - 1);
        else if (key === "down") helpScroll = Math.min(helpEnd, helpScroll + 1);
      } else if (picker.hints === "select" && key === "right" && defaults.supported) switchView();
      else if (picker.hints === "select" && key === "m") { error = undefined; chooseModel(); }
      else if (picker.hints === "select" && key === "?") {
        help = true;
        helpScroll = 0;
        picker.focused = false;
      } else if (!isKeyRepeat(data) || !keys.matches(data, "tui.input.submit")) {
        const action = picker.handleInput(data);
        if (action === "back") cancel();
        else if (action === "submit") error = submit(selected);
      }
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
      const brand = theme.fg(focused ? "accent" : "muted", theme.bold("● Refine")) + theme.fg("muted", " ·");
      const page = help ? "Help" : mode === "read" ? "Read preference" : LIST_TAB;
      const heading = defaults.supported && !help && mode !== "read"
        ? preferenceHeading(layout, theme, brand, LIST_TAB, showingDefaults, clicks, switchView, "start")
        : brand + theme.fg("text", ` ${page}`);
      const hints = showingDefaults ? defaults.hints(cols, theme) : !help && mode === "select" ? draftHints(cols, theme, focused, defaults.supported)
        : fittingKeyHints(mode === "search" && !help ? [["Esc", "Back"], ["Enter", "Results"]]
          : [["Esc", cols < 8 ? "" : "Back"], ["↑↓", "Scroll"]], cols, theme);
      const chrome = panelHeader(layout, [heading], [], hints);
      const { bodyHeight, inset, headerHeight, separatorHeight, topSeparatorHeight } = chrome.layout;
      const y = topSeparatorHeight + headerHeight + separatorHeight;
      let body: readonly string[];
      if (showingDefaults) body = defaults.render(cols, bodyHeight, theme, clicks, inset, y);
      else if (help) {
        const lines = keyHelpSections([{ title: "This draft", hints: [REFINE, MODEL, TOGGLE, CANCEL, READ, SEARCH,
          ["↑↓", "Move"], ["c", "Clear selection"], ...(defaults.supported ? [DEFAULTS] : [])] }], Math.min(cols, READING_WIDTH), theme);
        helpEnd = Math.max(0, lines.length - bodyHeight);
        helpScroll = Math.min(helpScroll, helpEnd);
        body = lines.slice(helpScroll, helpScroll + bodyHeight);
      } else if (mode === "read") body = picker.render(Math.min(cols, READING_WIDTH), bodyHeight, false, false);
      else {
        const summary = model();
        const prefix = [modelLine(summary.name, summary.thinking, cols, theme)];
        if (error) prefix.push(theme.fg("warning", truncateToWidth(sanitizeTerminalText(error).replaceAll("\n", " "), cols, "…")));
        else if (bodyHeight >= 8) prefix.push("");
        const listHeight = bodyHeight - prefix.length;
        const panes = preferencePanes(cols, listHeight, true, theme);
        const list = picker.render(panes.leftWidth, listHeight, !error, false, (key, row) => {
          clicks.add(inset, y + prefix.length + row, panes.leftWidth, () => { picker.toggleRow(key); error = undefined; });
        });
        const entry = picker.highlightedEntry;
        const offset = Number(listHeight >= 5);
        const detail = entry && panes.rightWidth ? renderPreferenceSummary(entry, panes.rightWidth, listHeight - offset, theme, false) : [];
        body = [...prefix, ...panes.join(list, detail.length && offset ? ["", ...detail] : detail)];
      }
      return workspaceFrame(width, rows, chrome.render(body, (line) => theme.fg("borderMuted", line)), theme, placement, focused, cap);
    },
  };
}
