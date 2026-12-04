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
const FIELD_WIDTH = "Preferences".length + 2;
const REFINE: KeyHint = ["Enter", "Refine"];
const MODEL: KeyHint = ["m", "Model"];
const CHOOSE_MODEL: KeyHint = ["m", "Choose model"];
const PREFERENCES: KeyHint = ["p", "Preferences"];
const TOGGLE: KeyHint = ["Space", "Toggle"];
const CANCEL: KeyHint = ["Esc", "Cancel"];
const BACK: KeyHint = ["Esc", "Back"];
const READ: KeyHint = ["o", "Read"];
const HELP: KeyHint = ["?", "Help"];
const SEARCH: KeyHint = ["/", "Search"];
const DEFAULTS: KeyHint = ["→", "Defaults"];

type DraftView = "summary" | "preferences" | "defaults" | "help";

interface DraftRequestOptions {
  initial: SelectedPreference[];
  repository: PreferenceRepository;
  tui: TUI;
  theme: Theme;
  keys: KeybindingsManager;
  placement: PanelPlacement;
  model(): { name: string; thinking?: ModelThinkingLevel; selected: boolean };
  chooseModel(): void;
  submit(selected: readonly SelectedPreference[]): string | undefined;
  cancel(): void;
}

function modelLine(name: string, thinking: ModelThinkingLevel | undefined, width: number, theme: Theme, summary: boolean): string {
  const label = width >= 30 && summary ? theme.fg("muted", "Model".padEnd(FIELD_WIDTH))
    : width >= 18 ? theme.fg("text", theme.bold("Model")) + "  " : "";
  const level = theme.fg("muted", ` · ${thinking ?? "—"}`);
  const room = width - visibleWidth(label + level);
  const model = sanitizeTerminalText(name).replaceAll("\n", " ");
  return room > 0 ? label + theme.fg("text", truncateToWidth(model, room, "…")) + level : truncateToWidth(model, width, "…");
}

function preferencesLine(selected: readonly SelectedPreference[], width: number, theme: Theme): string {
  const label = width >= 30 ? "Preferences".padEnd(FIELD_WIDTH) : width >= 20 ? "Preferences  " : width >= 12 ? "Prefs  " : "";
  const room = width - label.length;
  const names = selected.map(({ name }) => sanitizeTerminalText(name).replaceAll("\n", " ")).join(", ");
  const value = !selected.length ? "None" : visibleWidth(names) <= room ? names : `${selected.length} selected`;
  return theme.fg("muted", label) + theme.fg(selected.length ? "text" : "muted", truncateToWidth(value, room, "…"));
}

function draftHints(width: number, theme: Theme, focused: boolean,
  { summary, modelSelected, showDefaults }: { summary: boolean; modelSelected: boolean; showDefaults: boolean }): string {
  const full = width >= 52;
  const compact = width >= 33;
  const refine: KeyHint = full ? REFINE : ["↵", compact ? "Refine" : ""];
  const model: KeyHint = compact ? (modelSelected ? MODEL : CHOOSE_MODEL) : ["m", ""];
  const edit: KeyHint = summary ? (full ? PREFERENCES : ["p", compact ? "Prefs" : ""]) : full ? TOGGLE : ["Space", ""];
  const back: KeyHint = full ? (summary ? CANCEL : BACK) : ["Esc", ""];
  const primary = modelSelected ? refine : model;
  const secondary: KeyHint[] = width >= 68 ? [READ, HELP] : [["?", ""], ["o", ""]];
  const rest = [...(modelSelected ? [model] : []), edit, back,
    ...(summary ? [] : [...secondary, SEARCH, ...(showDefaults ? [DEFAULTS] : [])])];
  return fittingHints([
    focused ? theme.fg("accent", theme.bold(primary.filter(Boolean).join(" "))) : formatKeyHint(primary, theme),
    ...rest.map(hint => formatKeyHint(hint, theme)),
  ], width, theme.fg("muted", width < 19 ? " " : " · "));
}

export function mountDraftRequest({ initial, repository, tui, theme, keys, placement, model, chooseModel, submit, cancel }: DraftRequestOptions):
  Component & Focusable & { dispose(): void; returnsToEditor(): boolean } {
  let selected = initial;
  let error: string | undefined;
  let focused = false;
  let view: DraftView = "summary";
  let helpScroll = 0;
  let helpEnd = 0;
  let edge = 0;
  const redraw = () => tui.requestRender();
  const clicks = new PreferenceClicks();
  const picker = new InlinePreferences(repository, () => ({ selected, save: (next) => { selected = next; error = undefined; return undefined; } }),
    theme, keys, redraw, { manage: false, simple: true });
  const defaults = new PreferenceDefaultsView(repository, () => picker.preferenceLibrary, (library) => picker.setLibrary(library), () => picker.loading, redraw);
  picker.setTarget(0, true);
  const showView = (next: DraftView) => {
    view = next;
    clicks.clear();
    picker.focused = focused && view === "preferences";
    redraw();
  };
  const switchDefaults = () => {
    if (!defaults.supported || defaults.saving) return;
    if (view === "defaults") { showView("preferences"); return; }
    const entry = picker.highlightedEntry;
    defaults.open(entry && preferenceKey(entry));
    showView("defaults");
  };
  return {
    get focused() { return focused; },
    set focused(value: boolean) { focused = value; picker.focused = value && view === "preferences"; },
    returnsToEditor: () => view === "summary",
    invalidate: () => { clicks.clear(); picker.invalidate(); },
    dispose: () => { clicks.clear(); picker.dispose(); defaults.dispose(); },
    handleMouse: (event) => focused ? clicks.handle({ ...event, x: event.x - edge, y: event.y - edge }) : undefined,
    handleInput(data) {
      if (isKeyRelease(data)) return;
      const key = parseKey(data);
      const back = keys.matches(data, "tui.select.cancel");
      clicks.clear();
      if (view === "defaults") {
        if (key === "left" || back) switchDefaults();
        else { defaults.handleInput(data, keys); redraw(); }
        return;
      }
      if (view === "help") {
        if (back || key === "?") showView("preferences");
        else if (key === "up") helpScroll = Math.max(0, helpScroll - 1);
        else if (key === "down") helpScroll = Math.min(helpEnd, helpScroll + 1);
      } else if ((view === "summary" || picker.hints === "select") && key === "m") { error = undefined; chooseModel(); }
      else if (view === "summary") {
        if (back || key === "q") cancel();
        else if (key === "p") showView("preferences");
        else if (!isKeyRepeat(data) && keys.matches(data, "tui.input.submit")) error = submit(selected);
      } else if (picker.hints === "select" && key === "right" && defaults.supported) switchDefaults();
      else if (picker.hints === "select" && key === "?") {
        helpScroll = 0;
        showView("help");
      } else if (!isKeyRepeat(data) || !keys.matches(data, "tui.input.submit")) {
        const action = picker.handleInput(data);
        if (action === "back") showView("summary");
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
      const summary = view === "summary";
      const modelInfo = model();
      const brand = theme.fg(focused ? "accent" : "muted", theme.bold("● Refine")) + theme.fg("muted", " ·");
      const page = view === "help" ? "Help" : !summary && mode === "read" ? "Read preference" : LIST_TAB;
      const heading = defaults.supported && (view === "defaults" || (view === "preferences" && mode !== "read"))
        ? preferenceHeading(layout, theme, brand, LIST_TAB, view === "defaults", clicks, switchDefaults, "start")
        : brand + theme.fg("text", ` ${page}`);
      const hints = view === "defaults" ? defaults.hints(cols, theme) : summary || (view === "preferences" && mode === "select")
        ? draftHints(cols, theme, focused, { summary, modelSelected: modelInfo.selected, showDefaults: defaults.supported })
        : fittingKeyHints(view === "preferences" && mode === "search" ? [BACK, ["Enter", "Results"]]
          : [["Esc", cols < 8 ? "" : "Back"], ["↑↓", "Scroll"]], cols, theme);
      const chrome = panelHeader(layout, [heading], [], hints);
      const { bodyHeight, inset, headerHeight, separatorHeight, topSeparatorHeight } = chrome.layout;
      const y = topSeparatorHeight + headerHeight + separatorHeight;
      const modelSummary = modelLine(modelInfo.name, modelInfo.thinking, cols, theme, summary);
      const warning = error && theme.fg("warning", truncateToWidth(sanitizeTerminalText(error).replaceAll("\n", " "), cols, "…"));
      let body: readonly string[];
      if (summary) {
        const prefs = preferencesLine(selected, cols, theme);
        const hasRoomForPreferences = bodyHeight >= (warning ? 3 : 2);
        body = warning && !hasRoomForPreferences ? [warning, modelSummary] : [modelSummary, prefs, ...(warning ? [warning] : [])];
        if (hasRoomForPreferences) clicks.add(inset, y + 1, visibleWidth(prefs), () => showView("preferences"));
      } else if (view === "defaults") body = defaults.render(cols, bodyHeight, theme, clicks, inset, y);
      else if (view === "help") {
        const modelHint = modelInfo.selected ? [REFINE, MODEL] : [CHOOSE_MODEL];
        const lines = keyHelpSections([{ title: "This draft", hints: [...modelHint, TOGGLE, BACK, READ, SEARCH,
          ["↑↓", "Move"], ["c", "Clear selection"], ...(defaults.supported ? [DEFAULTS] : [])] }], Math.min(cols, READING_WIDTH), theme);
        helpEnd = Math.max(0, lines.length - bodyHeight);
        helpScroll = Math.min(helpScroll, helpEnd);
        body = lines.slice(helpScroll, helpScroll + bodyHeight);
      } else if (mode === "read") body = picker.render(Math.min(cols, READING_WIDTH), bodyHeight, false, false);
      else {
        const prefix = bodyHeight > (warning ? 2 : 1) ? [modelSummary] : [];
        if (warning) prefix.push(warning);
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
