import { isKeyRelease, isKeyRepeat, parseKey, truncateToWidth, visibleWidth, wrapTextWithAnsi,
  type Component, type Focusable, type KeybindingsManager, type TUI } from "@earendil-works/pi-tui";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { InlinePreferences } from "../inline-preferences.js";
import { COMPACT_HINT_WIDTH, COMPACT_SEPARATOR_WIDTH, compactKey, formatKeyHint, keyHelpSections, fittingKeyHints, fittingStyledHints, hintSeparator, type KeyHint } from "../key-hints.js";
import { fittingHints, panelHeader } from "../panel-layout.js";
import { READING_WIDTH, sanitizeTerminalText } from "../presentation.js";
import { composeRevision, type PreferenceRepository, type RevisionPreference, type SelectedPreference } from "../revision-preferences.js";
import { quickDraftHeight, quickPanelHeight, workspaceFrame, workspaceLayout, workspaceViewport, type PanelPlacement } from "../workspace-overlay.js";
import { makePromptInput, type PromptInput } from "../prompt-input.js";
import { requirementsDocument } from "./requirements-document.js";
import { PreferenceClicks } from "./preference-navigation.js";

const NOTES = 0;
const SAVED = 1;
const REFINE: KeyHint = ["Enter", "Refine"];
const TOGGLE: KeyHint = ["Space", "Toggle"];
const MOVE: KeyHint = ["↑↓", "Move"];
const SKILL: KeyHint = ["s", "Skills"];
const MODEL: KeyHint = ["m", "Model"];
const TEMPORARY: KeyHint = ["t", "Edit requirements"];
const WORKSPACE: KeyHint = ["w", "Workspace"];
const CANCEL: KeyHint = ["Esc", "Cancel"];
const EDITOR: KeyHint = ["Esc", "Editor"];
const DISCARD: KeyHint = ["d", "Discard draft options"];
const BACK: KeyHint = ["Esc", "Back"];
const HELP: KeyHint = ["?", "Help"];
const SAVED_REQUIREMENTS: KeyHint = ["r", "Saved requirements"];
const REVIEW: KeyHint = ["v", "Review requirements"];
const READ: KeyHint = ["o", "Read highlighted item"];
const SEARCH: KeyHint = ["/", "Search"];
const CLEAR: KeyHint = ["Ctrl+X", "Clear this list's selection"];

type DraftView = "main" | "saved" | "help" | "discard" | "temporary" | "requirements";

interface DraftRequestOptions {
  initial: SelectedPreference[];
  initialTemporary?: string;
  empty: boolean;
  returnToEditor(selected: SelectedPreference[], temporaryInstruction: string): void;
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

function heading(info: ReturnType<DraftRequestOptions["model"]>, width: number, theme: Theme, focused: boolean, skill?: string): string {
  const title = skill ? truncateToWidth(`s Skill  ${skill}`, Math.min(width, Math.max(16, Math.floor(width / 2))), "…")
    : truncateToWidth(`${focused ? "▪ " : "  "}Refine`, width, "…");
  const name = info.selected ? singleLine(info.name) : "No optimizer model";
  const room = Math.max(0, width - visibleWidth(title) - 2);
  const level = info.thinking === undefined ? "" : ` · ${info.thinking}`;
  const modelHint = theme.fg("muted", " · ") + formatKeyHint(MODEL, theme);
  const compactHint = theme.fg("muted", ` · ${MODEL[0]}`);
  const nameWidth = visibleWidth(name);
  const hint = room >= Math.min(nameWidth, 16) + visibleWidth(level + modelHint) ? modelHint
    : room >= Math.min(nameWidth, 10) + visibleWidth(compactHint) ? compactHint : "";
  const modelRoom = room - visibleWidth(hint);
  const thinking = modelRoom - visibleWidth(level) >= Math.min(nameWidth, 10) ? level : "";
  const model = theme.fg("muted", truncateToWidth(name, modelRoom - visibleWidth(thinking), "…") + thinking) + hint;
  return theme.fg(focused ? "accent" : "muted", theme.bold(title))
    + " ".repeat(width - visibleWidth(title + model)) + model;
}

function statusRow(label: string, value: string, primary: KeyHint, width: number, theme: Theme, secondary?: KeyHint): string {
  const labelWidth = width >= 24 ? 14 : visibleWidth(label) + 1;
  const room = width - labelWidth - 1;
  if (room <= 1) return theme.fg("muted", truncateToWidth(label, width, "…"));
  const full = formatKeyHint(primary, theme) + (secondary ? theme.fg("muted", " · ") + formatKeyHint(secondary, theme) : "");
  const compact = theme.fg("muted", secondary ? `${primary[0]} · ${secondary[0]}` : primary[0]);
  const hintRoom = room - Math.min(12, visibleWidth(value || "None"));
  const hints = visibleWidth(full) <= hintRoom ? full : visibleWidth(compact) <= hintRoom ? compact : theme.fg("muted", primary[0]);
  const text = theme.fg(value ? "text" : "dim", truncateToWidth(value || "None", room - visibleWidth(hints), "…"));
  return theme.fg("muted", label.padEnd(labelWidth)) + text
    + " ".repeat(width - labelWidth - visibleWidth(text + hints)) + hints;
}

function draftFooter(width: number, rows: number, theme: Theme, focused: boolean, empty: boolean): string[] {
  const twoRows = rows >= 6 || (rows >= 3 && width < 33);
  const sep = hintSeparator(width < COMPACT_SEPARATOR_WIDTH);
  if (empty) {
    const editor: KeyHint = width >= 10 ? EDITOR : ["Esc", ""];
    const options = [HELP, WORKSPACE, DISCARD];
    return twoRows ? [fittingKeyHints([editor, TOGGLE, MOVE], width, theme, sep), fittingKeyHints(options, width, theme, sep)]
      : [fittingKeyHints([editor, ...options, TOGGLE, MOVE], width, theme, sep)];
  }
  const compact = width < (twoRows ? 27 : 33);
  const primary = !compact || width >= (twoRows ? 18 : 22) ? REFINE.join(" ") : width >= 14 ? "↵ Refine" : "↵";
  const refine = theme.fg(focused ? "accent" : "muted", theme.bold(primary));
  const toggle: KeyHint = compact ? [TOGGLE[0], ""] : TOGGLE;
  const move: KeyHint = compact ? [MOVE[0], ""] : MOVE;
  const cancel: KeyHint = width >= (twoRows ? 10 : 40) ? EDITOR : [EDITOR[0], ""];
  const separator = theme.fg("muted", sep);
  const actions = (hints: KeyHint[]) => fittingStyledHints([{ key: REFINE[0], text: refine, role: "primary" },
    ...hints.map(hint => ({ key: hint[0], text: formatKeyHint(hint, theme) }))], width, separator);
  if (twoRows) return [actions([toggle, move]), fittingKeyHints([cancel, HELP, WORKSPACE], width, theme, sep)];
  const room = width - visibleWidth(primary + cancel.join(" ").trimEnd() + sep.repeat(3));
  const help: KeyHint = room >= visibleWidth(TOGGLE.join(" ") + HELP.join(" ")) ? HELP : ["?", ""];
  const choice: KeyHint = room >= visibleWidth(TOGGLE.join(" ") + help[0]) ? toggle : [TOGGLE[0], ""];
  return [actions([cancel, help, choice, move, WORKSPACE])];
}

export function mountDraftRequest({ empty, initial, initialTemporary = "", returnToEditor, repository, tui, theme, keys, placement,
  model, chooseModel, skill, chooseSkill, openWorkspace, maxChars, submit, cancel }: DraftRequestOptions):
  Component & Focusable & { dispose(): void; returnsToEditor(): boolean } {
  let selected = initial;
  let temporaryInstruction = initialTemporary;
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
  const redraw = () => tui.requestRender();
  const clicks = new PreferenceClicks();
  const picker = new InlinePreferences(repository, (id) => ({
    selected, save: (next) => { selected = next; error = undefined; return undefined; },
    include: id === NOTES ? isNote : isSavedRequirement,
    title: id === NOTES ? "Result notes" : "Saved requirements",
  }), theme, keys, redraw, { manage: false, simple: true });
  const initialLoad = picker.setTarget(NOTES, true);
  let pendingToggles = 0;
  let afterLoad: (() => void) | undefined;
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
    if (empty) return;
    if (model().selected) error = submit(selected, temporaryInstruction, draftBodyRows());
    else openModel();
  };

  const renderFrame = (width: number, rows: number, lines: string[], cap: number) =>
    workspaceFrame(width, rows, lines, theme, placement, focused, cap);
  const warning = (cols: number) => error ? theme.fg("warning", truncateToWidth(singleLine(error), cols, "…")) : "";
  const renderMain = (width: number, rows: number) => {
    const cap = quickDraftHeight(width, rows, placement, draftBodyRows());
    const viewport = workspaceViewport(width, rows, placement, cap);
    const layout = workspaceLayout(width, rows, placement, cap);
    edge = Number(viewport.framed);
    const { inset, innerWidth: cols } = layout;
    const footer = draftFooter(cols, viewport.rows, theme, focused, empty);
    // In short terminals keep the actions and a selectable note ahead of decoration.
    const bodyRoom = viewport.rows - footer.length;
    const showWarning = !!error && bodyRoom > 1;
    const summaryRoom = bodyRoom - (viewport.rows >= 6 ? 2 : 1) - Number(showWarning) - Number(empty && bodyRoom > 0);
    const savedCount = selected.filter(isSavedRequirement).length;
    const requirementSummary = [savedCount ? `${savedCount} saved` : "", singleLine(temporaryInstruction)].filter(Boolean).join(" · ");
    const listWidth = Math.min(cols, READING_WIDTH);
    const selectedSkill = singleLine(skill() ?? "");
    const compactSkill = !!selectedSkill && summaryRoom < 3;
    const skillHint: KeyHint = compactSkill && requirementSummary ? ["v", "Requirements"] : ["s", "Select"];
    const divider = summaryRoom >= 5 ? [theme.fg("borderMuted", "─".repeat(cols))] : [];
    const emptyNotice = () => fittingHints([
      theme.fg("muted", truncateToWidth(cols >= 34 ? "No prompt to refine yet." : "No prompt yet", cols, "…")),
      ...(summaryRoom < 3 && !compactSkill ? [formatKeyHint(SKILL, theme)] : []),
      ...(summaryRoom < 2 ? [formatKeyHint(["t/r", ""], theme)] : []),
    ], cols, theme.fg("muted", " · "));
    const prefix = [
      ...(summaryRoom >= 1 ? [heading(model(), cols, theme, focused, summaryRoom === 1 ? selectedSkill : undefined)] : []),
      ...divider,
      ...(summaryRoom >= 3 || (compactSkill && summaryRoom === 2)
        ? [statusRow(compactSkill && requirementSummary ? "s Skill" : "Skill", selectedSkill, skillHint, listWidth, theme)] : []),
      ...(summaryRoom >= 2 && !compactSkill ? [statusRow("Requirements", requirementSummary, [TEMPORARY[0], "Edit"], listWidth, theme, [SAVED_REQUIREMENTS[0], "Saved"])] : []),
      ...(empty && bodyRoom > 0 ? [emptyNotice()] : summaryRoom >= 6 ? [""] : []),
      ...(showWarning ? [warning(cols)] : []),
    ];
    const listHeight = bodyRoom - prefix.length - divider.length;
    const list = picker.render(listWidth, listHeight, !error, false, (key, row) => {
      clicks.add(inset, prefix.length + row, listWidth, () => picker.toggleRow(key));
    });
    return renderFrame(width, rows, [...prefix, ...list, ...Array<string>(Math.max(0, listHeight - list.length)).fill(""), ...divider, ...footer]
      .map(line => " ".repeat(inset) + line), cap);
  };

  function handleInput(data: string): void {
    if (disposed || isKeyRelease(data)) return;
    const key = parseKey(data);
    const back = keys.matches(data, "tui.select.cancel");
    const enter = keys.matches(data, "tui.input.submit");
    clicks.clear();
    if (view === "discard") {
      if (key === "y" && !isKeyRepeat(data)) cancel();
      else if (back || key === "n") showView("main");
    } else if (view === "temporary" && temporaryEditor) {
      if (back) {
        error = undefined;
        showView("main");
        temporaryEditor = undefined;
      } else if (key === "ctrl+s") {
        const text = temporaryEditor.editor.getExpandedText();
        const limit = maxChars();
        if (composeRevision(selected, text).length > limit) error = `Editing requirements exceed ${limit} characters.`;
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
      else {
        const leave = () => returnToEditor(selected, temporaryInstruction);
        if (pendingToggles > 0) afterLoad = leave;
        else leave();
      }
    } else if (view === "main" && key === DISCARD[0]) showView("discard");
    else if (enter) {
      if (!empty && !isKeyRepeat(data)) {
        if (view === "main" && pendingToggles > 0) afterLoad = confirm;
        else confirm();
      }
    } else if (view === "main" && key === "space" && picker.loading && initialLoad) {
      // A Space arriving with the open shortcut still applies to the first ranked note.
      pendingToggles++;
      if (pendingToggles === 1) void initialLoad.then(() => {
        if (disposed || view !== "main" || picker.hints !== "select") {
          pendingToggles = 0;
          afterLoad = undefined;
          return;
        }
        for (let count = pendingToggles; count > 0; count--) picker.handleInput(" ");
        pendingToggles = 0;
        const action = afterLoad;
        afterLoad = undefined;
        if (focused) action?.();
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
    handleMouse: (event) => focused ? clicks.handle({ ...event, x: event.x - edge, y: event.y - edge }) : undefined,
    handleInput,
    render(availableWidth) {
      clicks.clear();
      const width = availableWidth;
      const { rows } = tui.terminal;
      const mode = picker.hints;
      if (view === "main" && mode === "select") return renderMain(width, rows);

      const cap = quickPanelHeight(rows);
      edge = Number(workspaceViewport(width, rows, placement, cap).framed);
      const layout = workspaceLayout(width, rows, placement, cap);
      const cols = layout.innerWidth;
      const brand = theme.fg(focused ? "accent" : "muted", theme.bold(`${focused ? "▪ " : "  "}Refine`)) + theme.fg("muted", " ·");
      const page = view === "discard" ? "Discard draft options?" : view === "temporary" ? "Temporary requirements" : view === "requirements" ? "Full requirements"
        : view === "help" ? "Help" : mode === "read" ? (view === "saved" ? "Read requirement" : "Read result note")
        : mode === "search" ? "Search" : "This draft";
      const childSep = hintSeparator(cols < COMPACT_SEPARATOR_WIDTH);
      const childCompact = cols < COMPACT_HINT_WIDTH;
      const savedSubmit: KeyHint = [compactKey(REFINE[0], childCompact), REFINE[1]];
      const hints = view === "discard" ? fittingKeyHints([["y", "Discard"], BACK], cols, theme, childSep) : view === "temporary" ? fittingKeyHints([CANCEL, [compactKey("Ctrl+S", childCompact), "Save"],
        [compactKey("Enter", childCompact), "Newline"]], cols, theme, childSep) : view === "saved" && mode === "select"
        ? fittingKeyHints([...(!empty ? [savedSubmit] : []), BACK, TOGGLE, HELP, [READ[0], "Read"]], cols, theme, childSep)
        : fittingKeyHints(listing() && mode === "search" ? [BACK, [compactKey("Enter", childCompact), "Results"]]
          : [["Esc", cols < 8 ? "" : "Back"], ["↑↓", "Scroll"]], cols, theme, childSep);
      const chrome = panelHeader(layout, [brand + theme.fg("text", ` ${page}`)], [], hints);
      const { bodyHeight, inset, headerHeight, separatorHeight, topSeparatorHeight } = chrome.layout;
      let body: readonly string[];
      if (view === "discard") body = wrapTextWithAnsi("Discard this draft’s options? The Pi editor text will not change.", cols);
      else if (view === "temporary" && temporaryEditor) {
        const showWarning = !!error && bodyHeight > 1;
        body = [...(showWarning ? [warning(cols)] : []), ...temporaryEditor.render(cols, bodyHeight - Number(showWarning))];
      } else if (view === "requirements" || view === "help") {
        if (view === "requirements" && requirementsLines?.width !== cols) {
          requirementsLines = { width: cols, lines: requirements.split("\n").flatMap((line) =>
            wrapTextWithAnsi(sanitizeTerminalText(line), Math.min(cols, READING_WIDTH))) };
        }
        const primary: KeyHint[] = empty ? [] : [REFINE];
        const lines = view === "requirements" ? requirementsLines!.lines : keyHelpSections([{
          title: "", hints: helpParent === "main"
            ? [...primary, TOGGLE, ["↑↓", "Move between notes"], SKILL, MODEL, TEMPORARY, WORKSPACE, SAVED_REQUIREMENTS, REVIEW, READ, SEARCH, CLEAR,
              ["Esc/q", "Keep choices and return to the Pi editor"], DISCARD]
            : [...primary, TOGGLE, ["↑↓", "Move between requirements"], READ, SEARCH, CLEAR, MODEL, BACK],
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
