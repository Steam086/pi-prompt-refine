import { isKeyRelease, isKeyRepeat, mixColors, parseKey, truncateToWidth, visibleWidth, wrapTextWithAnsi,
  type Component, type Focusable, type KeybindingsManager, type TUI } from "@earendil-works/pi-tui";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { t } from "../i18n/index.js";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { InlinePreferences } from "../inline-preferences.js";
import { formatKeyHint, keyHelpSections, fittingKeyHints, type KeyHint } from "../key-hints.js";
import { fittingHints, panelHeader } from "../panel-layout.js";
import { READING_WIDTH, sanitizeTerminalText } from "../presentation.js";
import { composeRevision, type PreferenceRepository, type RevisionPreference, type SelectedPreference } from "../revision-preferences.js";
import { quickDraftHeight, quickPanelHeight, workspaceFrame, workspaceLayout, workspaceViewport, type PanelPlacement } from "../workspace-overlay.js";
import { makePromptInput, type PromptInput } from "../prompt-input.js";
import { requirementsDocument } from "./requirements-document.js";
import { PreferenceClicks } from "./preference-navigation.js";

const DRAFT_PANEL_WIDTH = 76;
const NOTES = 0;
const SAVED = 1;
const REFINE: KeyHint = ["Enter", t("Refine")];
const TOGGLE: KeyHint = ["Space", t("Toggle")];
const MOVE: KeyHint = ["↑↓", t("Move")];
const SKILL: KeyHint = ["s", "Skills"];
const MODEL: KeyHint = ["m", "Model"];
const TEMPORARY: KeyHint = ["t", "Edit requirements"];
const WORKSPACE: KeyHint = ["w", "Workspace"];
const CANCEL: KeyHint = ["Esc", t("Cancel")];
const BACK: KeyHint = ["Esc", t("Back")];
const HELP: KeyHint = ["?", "Help"];
const SAVED_REQUIREMENTS: KeyHint = ["r", "Saved requirements"];
const REVIEW: KeyHint = ["v", "Review requirements"];
const READ: KeyHint = ["o", "Read highlighted item"];
const SEARCH: KeyHint = ["/", "Search"];
const CLEAR: KeyHint = ["c", "Clear this list's selection"];

type DraftView = "main" | "saved" | "help" | "temporary" | "requirements";

interface DraftRequestOptions {
  initial: SelectedPreference[];
  repository: PreferenceRepository;
  tui: TUI;
  theme: Theme;
  keys: KeybindingsManager;
  placement: PanelPlacement;
  model(): { name: string; thinking?: ModelThinkingLevel; selected: boolean };
  chooseModel(): void;
  skill(): string | undefined;
  chooseSkill(): void;
  openWorkspace(): void;
  maxChars(): number;
  submit(selected: readonly SelectedPreference[], temporaryInstruction: string, bodyRows: number): string | undefined;
  cancel(): void;
}

const singleLine = (text: string) => sanitizeTerminalText(text).replace(/\s+/gu, " ").trim();
const isNote = (entry: RevisionPreference) => entry.metadata?.kind === "result";
const isSavedRequirement = (entry: RevisionPreference) => !isNote(entry);

function heading(info: ReturnType<DraftRequestOptions["model"]>, width: number, theme: Theme, focused: boolean): string {
  const title = truncateToWidth("● Refine", width, "…");
  const name = info.selected ? singleLine(info.name) : t("No optimizer model");
  const room = Math.max(0, width - visibleWidth(title) - 2);
  const level = info.thinking === undefined ? "" : ` · ${info.thinking}`;
  const modelHint = theme.fg("dim", " · ") + formatKeyHint(MODEL, theme);
  const compactHint = theme.fg("dim", ` · ${MODEL[0]}`);
  const nameWidth = visibleWidth(name);
  const hint = room >= Math.min(nameWidth, 16) + visibleWidth(level + modelHint) ? modelHint
    : room >= Math.min(nameWidth, 10) + visibleWidth(compactHint) ? compactHint : "";
  const modelRoom = room - visibleWidth(hint);
  const thinking = modelRoom - visibleWidth(level) >= Math.min(nameWidth, 10) ? level : "";
  const model = theme.fg("muted", truncateToWidth(name, modelRoom - visibleWidth(thinking), "…")) + theme.fg("dim", thinking) + hint;
  return theme.fg(focused ? "accent" : "muted", theme.bold(title))
    + " ".repeat(width - visibleWidth(title + model)) + model;
}

function statusRow(label: string, value: string, primary: KeyHint, width: number, theme: Theme, secondary?: KeyHint): string {
  const labelWidth = width >= 24 ? 14 : visibleWidth(label) + 1;
  const room = width - labelWidth - 1;
  if (room <= 1) return theme.fg("muted", truncateToWidth(label, width, "…"));
  const full = formatKeyHint(primary, theme) + (secondary ? theme.fg("dim", " · ") + formatKeyHint(secondary, theme) : "");
  const compact = theme.fg("dim", secondary ? `${primary[0]} · ${secondary[0]}` : primary[0]);
  const hintRoom = room - Math.min(12, visibleWidth(value || t("None")));
  const hints = visibleWidth(full) <= hintRoom ? full : visibleWidth(compact) <= hintRoom ? compact : theme.fg("dim", primary[0]);
  const text = theme.fg(value ? "text" : "dim", truncateToWidth(value || t("None"), room - visibleWidth(hints), "…"));
  return theme.fg("muted", label.padEnd(labelWidth)) + text
    + " ".repeat(width - labelWidth - visibleWidth(text + hints)) + hints;
}

function draftFooter(width: number, rows: number, theme: Theme, focused: boolean): string[] {
  const twoRows = rows >= 6 || (rows >= 3 && width < 33);
  const compact = width < (twoRows ? 27 : 33);
  const primary = !compact || width >= (twoRows ? 18 : 22) ? REFINE.join(" ") : width >= 14 ? "↵ Refine" : "↵";
  const refine = theme.fg(focused ? "accent" : "muted", theme.bold(primary));
  const toggle: KeyHint = compact ? [TOGGLE[0], ""] : TOGGLE;
  const move: KeyHint = compact ? [MOVE[0], ""] : MOVE;
  const cancel: KeyHint = width >= (twoRows ? 10 : 40) ? CANCEL : [CANCEL[0], ""];
  const separator = theme.fg("muted", compact ? " " : " · ");
  const actions = (hints: KeyHint[]) => fittingHints([refine, ...hints.map(hint => formatKeyHint(hint, theme))], width, separator);
  if (twoRows) return [actions([toggle, move]), fittingKeyHints([cancel, WORKSPACE, HELP], width, theme)];
  return [actions(compact ? [cancel, toggle, move, HELP] : [toggle, cancel, move, WORKSPACE, HELP])];
}

export function mountDraftRequest({ initial, repository, tui, theme, keys, placement, model, chooseModel, skill, chooseSkill, openWorkspace, maxChars, submit, cancel }: DraftRequestOptions):
  Component & Focusable & { dispose(): void; returnsToEditor(): boolean } {
  let selected = initial;
  let temporaryInstruction = "";
  let temporaryEditor: PromptInput | undefined;
  let requirements = "";
  let requirementsLines: { width: number; lines: string[] } | undefined;
  let documentViewport = 1;
  let error: string | undefined;
  let focused = false;
  let view: DraftView = "main";
  let helpParent: "main" | "saved" = "main";
  let scroll = 0;
  let scrollEnd = 0;
  let edge = 0;
  let leftInset = 0;
  const redraw = () => tui.requestRender();
  const clicks = new PreferenceClicks();
  const picker = new InlinePreferences(repository, (id) => ({
    selected, save: (next) => { selected = next; error = undefined; return undefined; },
    include: id === NOTES ? isNote : isSavedRequirement,
    title: id === NOTES ? t("Result Notes") : t("Saved requirements"),
  }), theme, keys, redraw, { manage: false, simple: true });
  const initialLoad = picker.setTarget(NOTES, true);
  let pendingToggles = 0;
  let submitAfterLoad = false;
  let disposed = false;
  const listing = () => view === "main" || view === "saved";
  const showView = (next: DraftView) => {
    view = next;
    if (listing()) picker.setTarget(next === "saved" ? SAVED : NOTES, true);
    clicks.clear();
    picker.focused = focused && listing();
    if (temporaryEditor) temporaryEditor.editor.focused = focused && view === "temporary";
    redraw();
  };
  const openModel = () => { error = undefined; chooseModel(); };
  const draftBodyRows = () => 8 + Math.min(6, picker.preferredHeight(NOTES, 4)) + Number(!!error);
  const confirm = () => {
    if (model().selected) error = submit(selected, temporaryInstruction, draftBodyRows());
    else openModel();
  };

  const renderFrame = (width: number, rows: number, lines: string[], cap: number) => {
    const { borderAccent, borderMuted, customMessageBg } = theme.colors;
    const border = focused ? mixColors(borderAccent, customMessageBg, .45) : borderMuted;
    const frame = workspaceFrame(width, rows, lines, theme, placement, focused, cap,
      { border: (line) => theme.style(line, { fg: border }) });
    return leftInset ? frame.map((line) => " ".repeat(leftInset) + line) : frame;
  };
  const warning = (cols: number) => error ? theme.fg("warning", truncateToWidth(singleLine(error), cols, "…")) : "";
  const renderMain = (width: number, rows: number) => {
    const cap = quickDraftHeight(width, rows, placement, draftBodyRows());
    const viewport = workspaceViewport(width, rows, placement, cap);
    edge = Number(viewport.framed);
    const padding = viewport.width >= 24 ? 1 : 0;
    const cols = viewport.width - padding * 2;
    const footer = draftFooter(cols, viewport.rows, theme, focused);
    // In short terminals keep the actions and a selectable note ahead of decoration.
    const bodyRoom = viewport.rows - footer.length;
    const showWarning = !!error && bodyRoom > 1;
    const summaryRoom = bodyRoom - (viewport.rows >= 6 ? 2 : 1) - Number(showWarning);
    const savedCount = selected.filter(isSavedRequirement).length;
    const requirementSummary = [savedCount ? `${savedCount} saved` : "", singleLine(temporaryInstruction)].filter(Boolean).join(" · ");
    const { borderMuted, customMessageBg } = theme.colors;
    const divider = summaryRoom >= 5
      ? [theme.style("─".repeat(cols), { fg: mixColors(borderMuted, customMessageBg, .45) })] : [];
    const prefix = [
      ...(summaryRoom >= 1 ? [heading(model(), cols, theme, focused)] : []),
      ...divider,
      ...(summaryRoom >= 3 ? [statusRow("Skill", singleLine(skill() ?? ""), [SKILL[0], t("Select")], cols, theme)] : []),
      ...(summaryRoom >= 2 ? [statusRow("Requirements", requirementSummary, [TEMPORARY[0], t("Edit")], cols, theme, [SAVED_REQUIREMENTS[0], t("Saved")])] : []),
      ...(summaryRoom >= 6 ? [""] : []),
      ...(showWarning ? [warning(cols)] : []),
    ];
    const listHeight = bodyRoom - prefix.length - divider.length;
    const list = picker.render(cols, listHeight, !error, false, (key, row) => {
      clicks.add(padding, prefix.length + row, cols, () => picker.toggleRow(key));
    });
    return renderFrame(width, rows, [...prefix, ...list, ...Array<string>(Math.max(0, listHeight - list.length)).fill(""), ...divider, ...footer]
      .map(line => " ".repeat(padding) + line), cap);
  };

  function handleInput(data: string): void {
    if (disposed || isKeyRelease(data)) return;
    const key = parseKey(data);
    const back = keys.matches(data, "tui.select.cancel");
    const enter = keys.matches(data, "tui.input.submit");
    clicks.clear();
    if (view === "temporary" && temporaryEditor) {
      if (back) {
        error = undefined;
        showView("main");
        temporaryEditor = undefined;
      } else if (key === "ctrl+s") {
        const text = temporaryEditor.editor.getExpandedText();
        const limit = maxChars();
        if (composeRevision(selected, text).length > limit) error = t("Editing requirements exceed {limit} characters.", { limit });
        else {
          temporaryInstruction = text;
          error = undefined;
          showView("main");
          temporaryEditor = undefined;
        }
      } else temporaryEditor.handleInput(data);
    } else if (view === "requirements" || view === "help") {
      if (back || (view === "help" && key === "?")) showView(view === "help" ? helpParent : "main");
      else if (key === "home") scroll = 0;
      else if (key === "end") scroll = scrollEnd;
      else if (key === "up" || key === "down" || key === "pageUp" || key === "pageDown") {
        const delta = key === "up" ? -1 : key === "down" ? 1 : (key === "pageUp" ? -1 : 1) * documentViewport;
        scroll = Math.max(0, Math.min(scrollEnd, scroll + delta));
      }
    } else if (picker.hints !== "select") picker.handleInput(data);
    else if (back || key === "q") {
      if (view === "saved") showView("main");
      else cancel();
    } else if (enter) {
      if (!isKeyRepeat(data)) {
        if (view === "main" && pendingToggles > 0) submitAfterLoad = true;
        else confirm();
      }
    } else if (view === "main" && key === "space" && picker.loading && initialLoad) {
      // A Space arriving with the open shortcut still applies to the first ranked note.
      pendingToggles++;
      if (pendingToggles === 1) void initialLoad.then(() => {
        if (disposed || view !== "main" || picker.hints !== "select") {
          pendingToggles = 0;
          submitAfterLoad = false;
          return;
        }
        for (let count = pendingToggles; count > 0; count--) picker.handleInput(" ");
        pendingToggles = 0;
        if (submitAfterLoad && focused) confirm();
        submitAfterLoad = false;
        redraw();
      });
    } else if (key === "?") {
      scroll = 0;
      helpParent = view === "saved" ? "saved" : "main";
      showView("help");
    } else if (view === "main" && key === TEMPORARY[0]) {
      temporaryEditor = makePromptInput(tui, theme);
      temporaryEditor.editor.setText(temporaryInstruction);
      error = undefined;
      showView("temporary");
    } else if (view === "main" && key === REVIEW[0]) {
      requirements = requirementsDocument(selected, temporaryInstruction);
      requirementsLines = undefined;
      scroll = 0;
      showView("requirements");
    } else if (view === "main" && key === SAVED_REQUIREMENTS[0]) showView("saved");
    else if (view === "main" && key === WORKSPACE[0]) openWorkspace();
    else if (view === "main" && key === SKILL[0] && !isKeyRepeat(data)) chooseSkill();
    else if (key === MODEL[0]) openModel();
    else if (key !== "tab" && key !== "shift+tab") picker.handleInput(data);
    redraw();
  }

  return {
    get focused() { return focused; },
    set focused(value: boolean) {
      focused = value;
      picker.focused = value && listing();
      if (temporaryEditor) temporaryEditor.editor.focused = value && view === "temporary";
    },
    returnsToEditor: () => view === "main" && picker.hints === "select",
    invalidate: () => { clicks.clear(); picker.invalidate(); temporaryEditor?.editor.invalidate(); },
    dispose: () => { disposed = true; clicks.clear(); picker.dispose(); },
    handleMouse: (event) => focused ? clicks.handle({ ...event, x: event.x - leftInset - edge, y: event.y - edge }) : undefined,
    handleInput,
    render(availableWidth) {
      clicks.clear();
      const width = Math.min(availableWidth, DRAFT_PANEL_WIDTH);
      leftInset = placement === "overlay" ? Math.floor((availableWidth - width) / 2) : 0;
      const { rows } = tui.terminal;
      const mode = picker.hints;
      if (view === "main" && mode === "select") return renderMain(width, rows);

      const cap = quickPanelHeight(rows);
      edge = Number(workspaceViewport(width, rows, placement, cap).framed);
      const layout = workspaceLayout(width, rows, placement, cap);
      const cols = layout.innerWidth;
      const brand = theme.fg(focused ? "accent" : "muted", theme.bold("● Refine")) + theme.fg("muted", " ·");
      const page = view === "temporary" ? t("Temporary requirements") : view === "requirements" ? t("Full requirements") : view === "help" ? t("Help") : mode === "read" ? (view === "saved" ? t("Read requirement") : t("Read result note"))
        : mode === "search" ? t("Search") : t("This draft");
      const hints = view === "temporary" ? fittingKeyHints([CANCEL, [cols < 30 ? "^S" : "Ctrl+S", t("Save")],
        [cols < 40 ? "↵" : "Enter", "Newline"]], cols, theme) : view === "saved" && mode === "select"
        ? fittingKeyHints([REFINE, BACK, TOGGLE, HELP], cols, theme)
        : fittingKeyHints(listing() && mode === "search" ? [BACK, ["Enter", t("Results")]]
          : [["Esc", cols < 8 ? "" : t("Back")], ["↑↓", t("Scroll")]], cols, theme);
      const chrome = panelHeader(layout, [brand + theme.fg("text", ` ${page}`)], [], hints);
      const { bodyHeight, inset, headerHeight, separatorHeight, topSeparatorHeight } = chrome.layout;
      let body: readonly string[];
      if (view === "temporary" && temporaryEditor) {
        const showWarning = !!error && bodyHeight > 1;
        body = [...(showWarning ? [warning(cols)] : []), ...temporaryEditor.render(cols, bodyHeight - Number(showWarning))];
      } else if (view === "requirements" || view === "help") {
        if (view === "requirements" && requirementsLines?.width !== cols) {
          requirementsLines = { width: cols, lines: requirements.split("\n").flatMap((line) =>
            wrapTextWithAnsi(sanitizeTerminalText(line), Math.min(cols, READING_WIDTH))) };
        }
        const lines = view === "requirements" ? requirementsLines!.lines : keyHelpSections([{
          title: "", hints: helpParent === "main"
            ? [REFINE, TOGGLE, ["↑↓", t("Move between notes")], SKILL, MODEL, TEMPORARY, WORKSPACE, SAVED_REQUIREMENTS, REVIEW, READ, SEARCH, CLEAR, CANCEL]
            : [TOGGLE, ["↑↓", t("Move between requirements")], READ, SEARCH, CLEAR, BACK],
        }], Math.min(cols, READING_WIDTH), theme);
        documentViewport = bodyHeight;
        scrollEnd = Math.max(0, lines.length - bodyHeight);
        scroll = Math.min(scroll, scrollEnd);
        body = lines.slice(scroll, scroll + bodyHeight);
      } else if (mode === "read") body = picker.render(Math.min(cols, READING_WIDTH), bodyHeight, false, false);
      else {
        const showWarning = !!error && bodyHeight > 1;
        const y = topSeparatorHeight + headerHeight + separatorHeight + Number(showWarning);
        body = [...(showWarning ? [warning(cols)] : []), ...picker.render(cols, bodyHeight - Number(showWarning), !error, false,
          (key, row) => clicks.add(inset, y + row, cols, () => picker.toggleRow(key)))];
      }
      return renderFrame(width, rows, chrome.render(body, (line) => theme.fg("borderMuted", line)), cap);
    },
  };
}
