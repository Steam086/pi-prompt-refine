import { isKeyRelease, isKeyRepeat, mixColors, parseKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component, type Focusable, type KeybindingsManager, type TUI } from "@earendil-works/pi-tui";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { InlinePreferences } from "../inline-preferences.js";
import { formatKeyHint, keyHelpSections, fittingKeyHints, type KeyHint } from "../key-hints.js";
import { fittingHints, panelHeader } from "../panel-layout.js";
import { READING_WIDTH, sanitizeTerminalText } from "../presentation.js";
import { composeRevision, preferenceKey, type PreferenceRepository, type SelectedPreference } from "../revision-preferences.js";
import { quickDraftHeight, quickPanelHeight, workspaceFrame, workspaceLayout, workspaceViewport, type PanelPlacement } from "../workspace-overlay.js";
import { PreferenceDefaultsView } from "./preference-defaults-view.js";
import { makePromptInput, type PromptInput } from "../prompt-input.js";
import { requirementsDocument } from "./requirements-document.js";
import { PreferenceClicks, preferenceHeading } from "./preference-navigation.js";
import { skillEntry } from "./skill-picker.js";

const LIST_TAB = "This draft";
const DRAFT_PANEL_WIDTH = 76;
const PREFERENCES_ACTION = { id: "preferences", label: "Preferences", key: "p" } as const;
const MODEL_ACTION = { id: "model", label: "Change model", key: "m" } as const;
const DRAFT_ACTIONS = [{ id: "refine", label: "Refine draft", key: "Enter" }, PREFERENCES_ACTION, MODEL_ACTION] as const;
const SETUP_ACTIONS = [{ ...MODEL_ACTION, label: "Choose model…" }, PREFERENCES_ACTION] as const;
type DraftAction = (typeof DRAFT_ACTIONS | typeof SETUP_ACTIONS)[number];

const REFINE: KeyHint = ["Enter", "Refine"];
const MODEL: KeyHint = ["m", "Model"];
const WORKSPACE = ["w", "Workspace"] as const;
const CHOOSE_MODEL: KeyHint = ["Enter", "Choose model"];
const TOGGLE: KeyHint = ["Space", "Toggle"];
const BACK: KeyHint = ["Esc", "Back"];
const READ: KeyHint = ["o", "Read"];
const HELP: KeyHint = ["?", "Help"];
const SEARCH: KeyHint = ["/", "Search"];
const DEFAULTS: KeyHint = ["→", "Defaults"];
const TEMPORARY: KeyHint = ["t", "Edit requirements"];
const REVIEW: KeyHint = ["v", "Review requirements"];

type DraftView = "summary" | "preferences" | "defaults" | "help" | "temporary" | "requirements";

interface DraftRequestOptions {
  initial: SelectedPreference[];
  repository: PreferenceRepository;
  tui: TUI;
  theme: Theme;
  keys: KeybindingsManager;
  placement: PanelPlacement;
  model(): { name: string; thinking?: ModelThinkingLevel; selected: boolean };
  chooseModel(): void;
  skill?(): string | undefined;
  chooseSkill?(): void;
  openWorkspace(): void;
  maxChars(): number;
  submit(selected: readonly SelectedPreference[], temporaryInstruction: string, fromChecklist: boolean): string | undefined;
  cancel(): void;
}

function modelValue(name: string, thinking: ModelThinkingLevel | undefined, width: number, theme: Theme): string {
  if (width < 1) return "";
  const level = thinking === undefined ? "" : theme.fg("muted", ` · ${thinking}`);
  const room = width - visibleWidth(level);
  const model = sanitizeTerminalText(name).replaceAll("\n", " ");
  return room > 0 ? theme.fg("text", truncateToWidth(model, room, "…")) + level : truncateToWidth(model, width, "…");
}

function preferenceSummary(selected: readonly SelectedPreference[], room: number, hasTemporary: boolean): string {
  const separator = " · ";
  room -= visibleWidth(separator);
  if ((!selected.length && !hasTemporary) || room < 1) return "";
  const labels = selected.map(({ name }) => sanitizeTerminalText(name).replaceAll("\n", " "));
  if (hasTemporary) labels.push("temporary edit");
  const names = labels.join(", ");
  const count = hasTemporary ? `${selected.length} selected + edit` : `${selected.length} selected`;
  const compact = hasTemporary ? `${selected.length}+edit` : String(selected.length);
  if (visibleWidth(names) <= room) return separator + names;
  if (visibleWidth(count) <= room) return separator + count;
  return visibleWidth(compact) <= room ? separator + compact : "";
}

function actionRow(action: DraftAction, selected: readonly SelectedPreference[], width: number, theme: Theme, active: boolean, hasTemporary: boolean): string {
  const key = visibleWidth(action.key) + 2 < width ? action.key : "";
  const labelRoom = width - (key ? visibleWidth(key) + 1 : 0);
  const label = truncateToWidth(`${active ? "❯" : " "} ${action.label}`, labelRoom, "…");
  const detail = action.id === "preferences" ? preferenceSummary(selected, labelRoom - visibleWidth(label), hasTemporary) : "";
  const text = theme.fg(active ? "accent" : "text", active ? theme.bold(label) : label);
  const gap = " ".repeat(width - visibleWidth(label + detail + key));
  const row = text + (detail ? theme.fg("muted", detail) : "") + gap + theme.fg(active ? "accent" : "dim", key);
  // Pi's custom-message surface shares the accent hue in both built-in themes.
  return active ? theme.bg("customMessageBg", row) : row;
}

function summaryHeading(info: ReturnType<DraftRequestOptions["model"]>, width: number, theme: Theme, focused: boolean): string {
  const title = truncateToWidth("● Refine", width, "…");
  const name = info.selected ? sanitizeTerminalText(info.name).replaceAll("\n", " ") : "No optimizer model";
  const room = width - visibleWidth(title) - 2;
  const thinking = info.thinking === undefined ? "" : ` · ${info.thinking}`;
  const model = visibleWidth(name + thinking) <= room
    ? theme.fg("muted", name) + theme.fg("dim", thinking)
    : theme.fg("muted", truncateToWidth(name, room, "…"));
  return theme.fg(focused ? "accent" : "muted", theme.bold(title))
    + " ".repeat(width - visibleWidth(title + model)) + model;
}

function summaryHints(width: number, theme: Theme): string {
  const workspace = WORKSPACE.join(" ");
  const text = [`↑↓ Move · Enter Select · Esc Cancel · ${workspace}`, `↑↓ · Enter · Esc · ${workspace}`, "↑↓ · Enter · Esc", "Enter Esc", "Esc"]
    .find((hint) => visibleWidth(hint) <= width) ?? "";
  return text ? theme.fg("dim", text) : "";
}

function actionHints(primary: KeyHint, rest: KeyHint[], width: number, theme: Theme, focused: boolean): string {
  return fittingHints([
    focused ? theme.fg("accent", theme.bold(primary.filter(Boolean).join(" "))) : formatKeyHint(primary, theme),
    ...rest.map(hint => formatKeyHint(hint, theme)),
  ], width, theme.fg("muted", width < 19 ? " " : " · "));
}

function checklistHints(width: number, theme: Theme, focused: boolean, modelSelected: boolean, showDefaults: boolean): string {
  const full = width >= 52;
  const compact = width >= 33;
  const primary: KeyHint = full ? (modelSelected ? REFINE : CHOOSE_MODEL)
    : ["↵", compact ? (modelSelected ? "Refine" : "Choose") : ""];
  const secondary: KeyHint[] = width >= 68 ? [READ, HELP] : [["o", ""], ["?", ""]];
  return actionHints(primary, [full ? BACK : ["Esc", ""], full ? TOGGLE : ["Space", ""], compact ? MODEL : ["m", ""],
    ...secondary, ["t/v", ""], SEARCH, ...(showDefaults ? [DEFAULTS] : [])], width, theme, focused);
}

export function mountDraftRequest({ initial, repository, tui, theme, keys, placement, model, chooseModel, skill, chooseSkill, openWorkspace, maxChars, submit, cancel }: DraftRequestOptions):
  Component & Focusable & { dispose(): void; returnsToEditor(): boolean } {
  let selected = initial;
  let temporaryInstruction = "";
  let temporaryEditor: PromptInput | undefined;
  let requirements = "";
  let requirementsLines: { width: number; lines: string[] } | undefined;
  let requirementsViewport = 1;
  let error: string | undefined;
  let focused = false;
  let view: DraftView = "summary";
  let menuIndex = 0;
  let helpScroll = 0;
  let helpEnd = 0;
  let edge = 0;
  let leftInset = 0;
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
    if (temporaryEditor) temporaryEditor.editor.focused = focused && view === "temporary";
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
    if (model().selected) error = submit(selected, temporaryInstruction, view === "preferences");
    else openModel();
  };
  const runAction = { refine: confirm, preferences: () => showView("preferences"), model: openModel };

  const renderFrame = (width: number, rows: number, lines: string[], cap: number) => {
    const { borderAccent, borderMuted, customMessageBg } = theme.colors;
    const border = focused ? mixColors(borderAccent, customMessageBg, .45) : borderMuted;
    const frame = workspaceFrame(width, rows, lines, theme, placement, focused, cap,
      { border: (line) => theme.style(line, { fg: border }) });
    return leftInset ? frame.map((line) => " ".repeat(leftInset) + line) : frame;
  };

  const renderSummary = (width: number, rows: number, info: ReturnType<DraftRequestOptions["model"]>) => {
    const cap = quickDraftHeight(width, rows, placement, !!error);
    const viewport = workspaceViewport(width, rows, placement, cap);
    edge = Number(viewport.framed);
    const padding = viewport.width >= 24 ? 1 : 0;
    const cols = viewport.width - padding * 2;
    const { borderMuted, customMessageBg } = theme.colors;
    const actions = info.selected ? DRAFT_ACTIONS : SETUP_ACTIONS;
    const warning = error && theme.fg("warning", truncateToWidth(sanitizeTerminalText(error).replaceAll("\n", " "), cols, "…"));
    const footer = viewport.rows >= 2 ? summaryHints(cols, theme) : "";
    const available = viewport.rows - Number(!!footer) - Number(!!warning);
    const header = available > 1 && available !== DRAFT_ACTIONS.length;
    const showSkill = !!chooseSkill && available > Number(header) + actions.length;
    const divider = available >= 5 && (!showSkill || available > Number(header) + actions.length + 1);
    const blank = !showSkill && available >= 6;
    const menuRows = available - Number(header) - Number(divider) - Number(blank) - Number(showSkill);
    const visibleActions = menuRows >= actions.length ? actions : menuRows > 0 ? [actions[menuIndex]!] : [];
    const body = [
      ...(header ? [summaryHeading(info, cols, theme, focused)] : []),
      ...(blank ? [""] : []),
      ...visibleActions.map((action, row) => {
        if (action.id === "preferences") clicks.add(padding, Number(header) + Number(blank) + row, cols, () => {
          menuIndex = actions.indexOf(PREFERENCES_ACTION);
          runAction.preferences();
        });
        return actionRow(action, selected, cols, theme, focused && actions[menuIndex] === action, !!temporaryInstruction.trim());
      }),
      ...Array<string>(Math.max(0, menuRows - visibleActions.length)).fill(""),
      ...(showSkill ? [skillEntry(skill?.(), cols, theme)] : []),
      ...(warning ? [warning] : []),
      ...(divider ? [theme.style("─".repeat(cols), { fg: mixColors(borderMuted, customMessageBg, .45) })] : []),
      ...(footer ? [footer] : []),
    ];
    return renderFrame(width, rows, body.map((line) => " ".repeat(padding) + line), cap);
  };
  return {
    get focused() { return focused; },
    set focused(value: boolean) {
      focused = value;
      picker.focused = value && view === "preferences";
      if (temporaryEditor) temporaryEditor.editor.focused = value && view === "temporary";
    },
    returnsToEditor: () => view === "summary",
    invalidate: () => { clicks.clear(); picker.invalidate(); temporaryEditor?.editor.invalidate(); },
    dispose: () => { clicks.clear(); picker.dispose(); defaults.dispose(); },
    handleMouse: (event) => focused ? clicks.handle({ ...event, x: event.x - leftInset - edge, y: event.y - edge }) : undefined,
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
      if (view === "temporary" && temporaryEditor) {
        if (back) {
          error = undefined;
          showView("preferences");
          temporaryEditor = undefined;
        } else if (key === "ctrl+s") {
          const text = temporaryEditor.editor.getExpandedText();
          const limit = maxChars();
          if (composeRevision(selected, text).length > limit) {
            error = `Editing requirements exceed ${limit} characters.`;
          } else {
            temporaryInstruction = text;
            error = undefined;
            showView("preferences");
            temporaryEditor = undefined;
          }
        } else temporaryEditor.handleInput(data);
      } else if (view === "requirements") {
        if (back) showView("preferences");
        else if (key === "home") helpScroll = 0;
        else if (key === "end") helpScroll = helpEnd;
        else if (key === "up" || key === "down" || key === "pageUp" || key === "pageDown") {
          const delta = key === "up" ? -1 : key === "down" ? 1 : (key === "pageUp" ? -1 : 1) * requirementsViewport;
          helpScroll = Math.max(0, Math.min(helpEnd, helpScroll + delta));
        }
      } else if (view === "help") {
        if (back || key === "?") showView("preferences");
        else if (key === "up") helpScroll = Math.max(0, helpScroll - 1);
        else if (key === "down") helpScroll = Math.min(helpEnd, helpScroll + 1);
      } else if (view === "summary") {
        const actions = model().selected ? DRAFT_ACTIONS : SETUP_ACTIONS;
        if (back || key === "q") cancel();
        else if (key === WORKSPACE[0]) openWorkspace();
        else if (key === "s" && chooseSkill && !isKeyRepeat(data)) chooseSkill();
        else if (key === "down") menuIndex = Math.min(menuIndex + 1, actions.length - 1);
        else if (key === "up") menuIndex = Math.max(menuIndex - 1, 0);
        else {
          const action = keys.matches(data, "tui.input.submit")
            ? (!isKeyRepeat(data) ? actions[menuIndex] : undefined)
            : actions.find((item) => item.key === key);
          if (action) runAction[action.id]();
        }
      } else if (picker.hints === "select" && key === TEMPORARY[0]) {
        temporaryEditor = makePromptInput(tui, theme);
        temporaryEditor.editor.setText(temporaryInstruction);
        error = undefined;
        showView("temporary");
      } else if (picker.hints === "select" && key === REVIEW[0]) {
        requirements = requirementsDocument(selected, temporaryInstruction);
        requirementsLines = undefined;
        helpScroll = 0;
        showView("requirements");
      } else if (picker.hints === "select" && key === "s" && chooseSkill && !isKeyRepeat(data)) chooseSkill();
      else if (picker.hints === "select" && key === MODEL_ACTION.key) runAction.model();
      else if (picker.hints === "select" && key === "right" && defaults.supported) switchDefaults();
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
    render(availableWidth) {
      clicks.clear();
      const width = Math.min(availableWidth, DRAFT_PANEL_WIDTH);
      leftInset = placement === "overlay" ? Math.floor((availableWidth - width) / 2) : 0;
      const { rows } = tui.terminal;
      const modelInfo = model();
      if (view === "summary") return renderSummary(width, rows, modelInfo);
      const cap = quickPanelHeight(rows);
      edge = Number(workspaceViewport(width, rows, placement, cap).framed);
      const layout = workspaceLayout(width, rows, placement, cap);
      const cols = layout.innerWidth;
      const mode = picker.hints;
      const brand = theme.fg(focused ? "accent" : "muted", theme.bold("● Refine")) + theme.fg("muted", " ·");
      const page = view === "temporary" ? "This run · editing requirements" : view === "requirements" ? "Full requirements"
        : view === "help" ? "Help" : mode === "read" ? "Read preference" : LIST_TAB;
      const heading = defaults.supported && (view === "defaults" || (view === "preferences" && mode !== "read"))
        ? preferenceHeading(layout, theme, brand, LIST_TAB, view === "defaults", clicks, switchDefaults, "start")
        : brand + theme.fg("text", ` ${page}`);
      const runHint = modelInfo.selected ? REFINE : CHOOSE_MODEL;
      const hints = view === "temporary" ? fittingKeyHints([["Esc", "Cancel"], [cols < 30 ? "^S" : "Ctrl+S", "Save"],
        [cols < 40 ? "↵" : "Enter", "Newline"]], cols, theme) : view === "defaults" ? defaults.hints(cols, theme) : view === "preferences" && mode === "select"
        ? checklistHints(cols, theme, focused, modelInfo.selected, defaults.supported)
        : fittingKeyHints(view === "preferences" && mode === "search" ? [BACK, ["Enter", "Results"]]
          : [["Esc", cols < 8 ? "" : "Back"], ["↑↓", "Scroll"]], cols, theme);
      const chrome = panelHeader(layout, [heading], [], hints);
      const { bodyHeight, inset, headerHeight, separatorHeight, topSeparatorHeight } = chrome.layout;
      const y = topSeparatorHeight + headerHeight + separatorHeight;
      const warning = error && theme.fg("warning", truncateToWidth(sanitizeTerminalText(error).replaceAll("\n", " "), cols, "…"));
      let body: readonly string[];
      if (view === "temporary" && temporaryEditor) {
        body = [...(warning && bodyHeight > 1 ? [warning] : []),
          ...temporaryEditor.render(cols, bodyHeight - Number(!!warning && bodyHeight > 1))];
      } else if (view === "requirements") {
        if (requirementsLines?.width !== cols) {
          requirementsLines = { width: cols, lines: requirements.split("\n").flatMap((line) =>
            wrapTextWithAnsi(sanitizeTerminalText(line), Math.min(cols, READING_WIDTH))) };
        }
        requirementsViewport = bodyHeight;
        helpEnd = Math.max(0, requirementsLines.lines.length - bodyHeight);
        helpScroll = Math.min(helpScroll, helpEnd);
        body = requirementsLines.lines.slice(helpScroll, helpScroll + bodyHeight);
      } else if (view === "defaults") body = defaults.render(cols, bodyHeight, theme, clicks, inset, y);
      else if (view === "help") {
        const lines = keyHelpSections([{ title: "This draft", hints: [runHint, MODEL, TOGGLE, BACK, TEMPORARY, REVIEW, READ, SEARCH,
          ...(chooseSkill ? [["s", "Skill"] as const] : []), ["↑↓", "Move"], ["c", "Clear selection"],
          ...(defaults.supported ? [DEFAULTS] : [])] }], Math.min(cols, READING_WIDTH), theme);
        helpEnd = Math.max(0, lines.length - bodyHeight);
        helpScroll = Math.min(helpScroll, helpEnd);
        body = lines.slice(helpScroll, helpScroll + bodyHeight);
      } else if (mode === "read") body = picker.render(Math.min(cols, READING_WIDTH), bodyHeight, false, false);
      else {
        const modelLabel = cols >= 18 ? theme.fg("muted", "Model  ") : "";
        const prefix = bodyHeight > (warning ? 2 : 1)
          ? [modelLabel + modelValue(modelInfo.name, modelInfo.thinking, cols - visibleWidth(modelLabel), theme)] : [];
        if (warning) prefix.push(warning);
        else if (bodyHeight >= 8) {
          const editingHints = fittingKeyHints([["t", temporaryInstruction.trim() ? "Edit temporary requirements" : "Temporary requirements"],
            ["v", "Review"]], cols, theme);
          prefix.push(editingHints);
        }
        if (chooseSkill && mode === "select" && bodyHeight - prefix.length >= 3) prefix.push(skillEntry(skill?.(), cols, theme));
        const listHeight = bodyHeight - prefix.length;
        const list = picker.render(cols, listHeight, !error, false, (key, row) => {
          clicks.add(inset, y + prefix.length + row, cols, () => { picker.toggleRow(key); error = undefined; });
        });
        body = [...prefix, ...list];
      }
      return renderFrame(width, rows, chrome.render(body, (line) => theme.fg("borderMuted", line)), cap);
    },
  };
}
