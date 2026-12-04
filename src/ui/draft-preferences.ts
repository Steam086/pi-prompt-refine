import { isKeyRelease, isKeyRepeat, parseKey, truncateToWidth, visibleWidth, type Component, type Focusable, type KeybindingsManager, type TUI } from "@earendil-works/pi-tui";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { InlinePreferences } from "../inline-preferences.js";
import { formatKeyHint, keyHelpSections, fittingKeyHints, type KeyHint } from "../key-hints.js";
import { fittingHints, focusLabel, panelHeader } from "../panel-layout.js";
import { READING_WIDTH, sanitizeTerminalText } from "../presentation.js";
import { preferenceKey, type PreferenceRepository, type SelectedPreference } from "../revision-preferences.js";
import { quickPanelHeight, workspaceFrame, workspaceLayout, workspaceViewport, type PanelPlacement } from "../workspace-overlay.js";
import { PreferenceDefaultsView } from "./preference-defaults-view.js";
import { PreferenceClicks, preferenceHeading } from "./preference-navigation.js";

const LIST_TAB = "This draft";
const CHECKLIST_WIDTH = 64;
const REFINE: KeyHint = ["Enter", "Refine"];
const MODEL: KeyHint = ["m", "Model"];
const CHOOSE_MODEL: KeyHint = ["Enter", "Choose model"];
const PREFERENCES: KeyHint = ["p", "Preferences"];
const OPEN_PREFERENCES: KeyHint = ["Enter", "Open preferences"];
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

function modelValue(name: string, thinking: ModelThinkingLevel | undefined, width: number, theme: Theme): string {
  if (width < 1) return "";
  const level = thinking === undefined ? "" : theme.fg("muted", ` · ${thinking}`);
  const room = width - visibleWidth(level);
  const model = sanitizeTerminalText(name).replaceAll("\n", " ");
  return room > 0 ? theme.fg("text", truncateToWidth(model, room, "…")) + level : truncateToWidth(model, width, "…");
}

function preferencesLine(selected: readonly SelectedPreference[], width: number, theme: Theme, active: boolean): string {
  const row = summaryRow(width >= 14 ? "Preferences…" : "Prefs…", width, theme, active);
  const separator = " · ";
  const room = width - visibleWidth(row + separator);
  if (!selected.length || room < 1) return row;
  const names = selected.map(({ name }) => sanitizeTerminalText(name).replaceAll("\n", " ")).join(", ");
  if (visibleWidth(names) <= room) return row + theme.fg("muted", separator) + theme.fg("text", names);
  const count = `${selected.length} selected`;
  const compact = String(selected.length);
  return visibleWidth(compact) > room ? row : row + theme.fg("muted", separator + (visibleWidth(count) <= room ? count : compact));
}

function summaryRow(label: string, width: number, theme: Theme, active: boolean): string {
  return active ? focusLabel(theme, width, label, true) : "  " + focusLabel(theme, Math.max(0, width - 2), label, false);
}

function actionHints(primary: KeyHint, rest: KeyHint[], width: number, theme: Theme, focused: boolean): string {
  return fittingHints([
    focused ? theme.fg("accent", theme.bold(primary.filter(Boolean).join(" "))) : formatKeyHint(primary, theme),
    ...rest.map(hint => formatKeyHint(hint, theme)),
  ], width, theme.fg("muted", width < 19 ? " " : " · "));
}

function summaryHints(width: number, theme: Theme, focused: boolean, action: KeyHint): string {
  const full = width >= 72;
  const [key, label] = action;
  const primary: KeyHint = full ? action : [width >= 30 ? key : "↵", width >= 22 ? label.split(" ")[0]! : ""];
  return actionHints(primary, [full ? CANCEL : ["Esc", ""], ["↑↓", width >= 50 ? "Move" : ""],
    width >= 46 ? PREFERENCES : ["p", width >= 33 ? "Prefs" : ""], width >= 46 ? MODEL : ["m", ""]], width, theme, focused);
}

function checklistHints(width: number, theme: Theme, focused: boolean, modelSelected: boolean, showDefaults: boolean): string {
  const full = width >= 52;
  const compact = width >= 33;
  const primary: KeyHint = full ? (modelSelected ? REFINE : CHOOSE_MODEL)
    : ["↵", compact ? (modelSelected ? "Refine" : "Choose") : ""];
  const secondary: KeyHint[] = width >= 68 ? [READ, HELP] : [["o", ""], ["?", ""]];
  return actionHints(primary, [full ? BACK : ["Esc", ""], full ? TOGGLE : ["Space", ""], compact ? MODEL : ["m", ""],
    ...secondary, SEARCH, ...(showDefaults ? [DEFAULTS] : [])], width, theme, focused);
}

export function mountDraftRequest({ initial, repository, tui, theme, keys, placement, model, chooseModel, submit, cancel }: DraftRequestOptions):
  Component & Focusable & { dispose(): void; returnsToEditor(): boolean } {
  let selected = initial;
  let error: string | undefined;
  let focused = false;
  let view: DraftView = "summary";
  let preferencesFocused = false;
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
  const openModel = () => { error = undefined; chooseModel(); };
  const confirm = () => {
    if (model().selected) error = submit(selected);
    else openModel();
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
      } else if ((view === "summary" || picker.hints === "select") && key === "m") openModel();
      else if (view === "summary") {
        if (back || key === "q") cancel();
        else if (key === "p") showView("preferences");
        else if (key === "down" || key === "up") preferencesFocused = key === "down";
        else if (!isKeyRepeat(data) && keys.matches(data, "tui.input.submit")) {
          if (preferencesFocused) showView("preferences");
          else confirm();
        }
      } else if (picker.hints === "select" && key === "right" && defaults.supported) switchDefaults();
      else if (picker.hints === "select" && key === "?") {
        helpScroll = 0;
        showView("help");
      } else if (!isKeyRepeat(data) || !keys.matches(data, "tui.input.submit")) {
        const action = picker.handleInput(data);
        if (action === "back") showView("summary");
        else if (action === "submit") confirm();
      }
      redraw();
    },
    render(width) {
      clicks.clear();
      const { rows } = tui.terminal;
      const summary = view === "summary";
      const quickCap = quickPanelHeight(rows);
      const framed = workspaceViewport(width, rows, placement, quickCap).framed;
      const summaryRows = 4 + (framed ? 2 : 0) + Number(!!error);
      const cap = summary ? Math.min(quickCap, summaryRows) : quickCap;
      edge = Number(workspaceViewport(width, rows, placement, cap).framed);
      const layout = workspaceLayout(width, rows, placement, cap);
      const cols = layout.innerWidth;
      const mode = picker.hints;
      const modelInfo = model();
      const brand = theme.fg(focused ? "accent" : "muted", theme.bold("● Refine")) + theme.fg("muted", " ·");
      const page = view === "help" ? "Help" : mode === "read" ? "Read preference" : LIST_TAB;
      const heading = summary ? brand + " " + (modelInfo.selected
        ? modelValue(modelInfo.name, modelInfo.thinking, cols - visibleWidth(brand) - 1, theme)
        : theme.fg("muted", "No optimizer model"))
        : defaults.supported && (view === "defaults" || (view === "preferences" && mode !== "read"))
        ? preferenceHeading(layout, theme, brand, LIST_TAB, view === "defaults", clicks, switchDefaults, "start")
        : brand + theme.fg("text", ` ${page}`);
      const runHint = modelInfo.selected ? REFINE : CHOOSE_MODEL;
      const hints = summary ? summaryHints(cols, theme, focused, preferencesFocused ? OPEN_PREFERENCES : runHint)
        : view === "defaults" ? defaults.hints(cols, theme) : view === "preferences" && mode === "select"
        ? checklistHints(cols, theme, focused, modelInfo.selected, defaults.supported)
        : fittingKeyHints(view === "preferences" && mode === "search" ? [BACK, ["Enter", "Results"]]
          : [["Esc", cols < 8 ? "" : "Back"], ["↑↓", "Scroll"]], cols, theme);
      const chrome = panelHeader(summary ? { ...layout, separatorHeight: 0 } : layout, [heading], [], hints);
      const { bodyHeight, inset, headerHeight, separatorHeight, topSeparatorHeight } = chrome.layout;
      const y = topSeparatorHeight + headerHeight + separatorHeight;
      const warning = error && theme.fg("warning", truncateToWidth(sanitizeTerminalText(error).replaceAll("\n", " "), cols, "…"));
      let body: readonly string[];
      if (summary) {
        const run = summaryRow(modelInfo.selected ? "Refine draft" : "Choose model…", cols, theme, focused && !preferencesFocused);
        const prefs = preferencesLine(selected, cols, theme, focused && preferencesFocused);
        const showBoth = bodyHeight >= (warning ? 3 : 2);
        const choices = showBoth ? [run, prefs] : [preferencesFocused ? prefs : run];
        body = warning ? (showBoth ? [...choices, warning] : [warning, ...choices]) : choices;
        const preferenceRow = showBoth ? 1 : preferencesFocused ? Number(!!warning) : -1;
        if (preferenceRow >= 0 && preferenceRow < bodyHeight) clicks.add(inset, y + preferenceRow, visibleWidth(prefs), () => {
          preferencesFocused = true;
          showView("preferences");
        });
      } else if (view === "defaults") body = defaults.render(cols, bodyHeight, theme, clicks, inset, y);
      else if (view === "help") {
        const lines = keyHelpSections([{ title: "This draft", hints: [runHint, MODEL, TOGGLE, BACK, READ, SEARCH,
          ["↑↓", "Move"], ["c", "Clear selection"], ...(defaults.supported ? [DEFAULTS] : [])] }], Math.min(cols, READING_WIDTH), theme);
        helpEnd = Math.max(0, lines.length - bodyHeight);
        helpScroll = Math.min(helpScroll, helpEnd);
        body = lines.slice(helpScroll, helpScroll + bodyHeight);
      } else if (mode === "read") body = picker.render(Math.min(cols, READING_WIDTH), bodyHeight, false, false);
      else {
        const modelLabel = cols >= 18 ? theme.fg("muted", "Model  ") : "";
        const prefix = bodyHeight > (warning ? 2 : 1)
          ? [modelLabel + modelValue(modelInfo.name, modelInfo.thinking, cols - visibleWidth(modelLabel), theme)] : [];
        if (warning) prefix.push(warning);
        else if (bodyHeight >= 8) prefix.push("");
        const listHeight = bodyHeight - prefix.length;
        const listWidth = Math.min(cols, CHECKLIST_WIDTH);
        const list = picker.render(listWidth, listHeight, !error, false, (key, row) => {
          clicks.add(inset, y + prefix.length + row, listWidth, () => { picker.toggleRow(key); error = undefined; });
        });
        body = [...prefix, ...list];
      }
      return workspaceFrame(width, rows, chrome.render(body, (line) => theme.fg("borderMuted", line)), theme, placement, focused, cap);
    },
  };
}
