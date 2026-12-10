import { stripVTControlCharacters } from "node:util";
import { isKeyRelease, isKeyRepeat, matchesKey, parseKey, type KeyId, type TUI, type TuiAltScreen, type TuiMainScreen } from "@earendil-works/pi-tui";
import { copyToClipboard, type ExtensionContext, type Theme } from "@earendil-works/pi-coding-agent";
import type { QuickPreviewNotes } from "../config.js";
import type { RefineController } from "../controller.js";
import type { TaskDisplayRecord } from "../history.js";
import { formatBindingKey } from "../key-hints.js";
import { sanitizeCopiedText } from "../presentation.js";
import { canOpenQuickWorkspace, isQuickRunning, QUICK_NOTE_KEYS, QuickReader, type QuickQuestion } from "../quick-preview.js";
import type { AnimateRun } from "../ui/run-spinner.js";
import type { TaskPanelPosition } from "../task-panel.js";
import type { RefineWorkspace } from "../workspace.js";
import type { PanelPlacement } from "../workspace-overlay.js";
import type { TuiOperations } from "../adapters/tui-operations.js";
import type { createRequestFlows } from "./request-flows.js";
import type { createEditorActions } from "./editor-actions.js";
import type { NativeSkill } from "./skills.js";
import { t } from "../i18n/index.js";

export type QuickSelection = { kind: "task"; id: number; remembered: Map<number, number> };
interface QuickMount {
  selection: QuickSelection;
  controller: RefineController;
  ctx: ExtensionContext;
  theme: Theme;
  placement: PanelPlacement;
  tui: TUI;
  position: TaskPanelPosition;
  workspace: RefineWorkspace;
  run(id: number): void;
  operations: TuiOperations;
  check: ReturnType<typeof createRequestFlows>["checkOptimization"];
  model(id: number): void;
  selectedSkill(task: TaskDisplayRecord): NativeSkill | undefined;
  chooseSkill(task: TaskDisplayRecord): void;
  acceptIntoEditor: ReturnType<typeof createEditorActions>["acceptIntoEditor"];
  shortcut: KeyId | null;
  notesMode: QuickPreviewNotes;
  draftBodyRows?: number;
  undoKey?: KeyId;
  close(): void;
}

function frameOnScreen(tui: TUI, lines: readonly string[]): boolean {
  const host = tui as TUI & Partial<Pick<TuiAltScreen, "getScreenLines"> & Pick<TuiMainScreen, "captureRenderState">>;
  const state = host.captureRenderState?.();
  const screen = state ? state.previousLines.slice(state.previousViewportTop, state.previousViewportTop + tui.terminal.rows)
    : host.getScreenLines?.();
  if (!screen) return true;
  const plain = (line: string) => stripVTControlCharacters(line).trimEnd().normalize("NFKD");
  const expected = lines.map(plain);
  const visible = screen.map(plain);
  return visible.some((line, start) => line === expected[0] && expected.every((text, i) => visible[start + i] === text));
}

export function mountQuick({ selection, controller, ctx, theme, placement, tui, position, workspace, run, operations,
  check, model, selectedSkill, chooseSkill, acceptIntoEditor, shortcut, notesMode, draftBodyRows = 7, undoKey, close }: QuickMount) {
  const session = controller.getSessionId();
  const round = controller.getRoundId();
  const reader = new QuickReader(notesMode !== "hidden", workspace.shortcutHelp);
  let pendingBodyRows: number | undefined = draftBodyRows;
  let expandOnReady = notesMode === "expanded";
  let page: "reader" | "workspace" | "revision" | "preferences" = "reader";
  let copyingNote = false;
  const task = { ...selection };
  let pendingWrite: { question: QuickQuestion; editor: string; version: number; noteIndex?: number } | undefined;
  let frame: { version: number; rows: number; columns: number; lines: readonly string[]; accept: boolean; copy: boolean } | undefined;
  const currentSession = () => ctx.sessionManager.getSessionId() === session && controller.getSessionId() === session;
  const records = () => controller.getTaskDisplayRecords().filter(r => r.input.roundId === round && r.archivedAt === undefined);
  const record = () => round !== undefined && currentSession() && controller.getRoundId() === round
    ? records().find(r => r.id === task.id) : undefined;
  const runGroup = (target: TaskDisplayRecord) => records().filter(r => r.taskId === target.taskId);
  const editorChanged = (target: TaskDisplayRecord, text: string) => {
    if (!text || text === target.input.draft) return false;
    const acceptedId = controller.getAcceptedEditorRecordId(text);
    return !records().some(r => r.taskId === target.taskId && r.acceptedAt !== undefined &&
      (r.candidate?.text === text || r.id === acceptedId));
  };
  const focusNote = (index?: number) => {
    if (reader.noteIndex === index) return;
    reader.noteIndex = index;
    frame = undefined;
  };
  const select = (id: number) => {
    task.id = id;
    const target = record();
    Object.assign(position, { selectedId: id, selectedTaskId: target?.status === "unsent" ? target.taskId : undefined, scroll: 0 });
    if (target) task.remembered.set(target.taskId, id);
    focusNote();
    pendingWrite = undefined;
    frame = undefined;
  };
  select(task.id);
  const ask = (id: number, question: QuickQuestion, editor: string, noteIndex?: number) => {
    pendingWrite = { question, editor, version: controller.getRunVersion(id), noteIndex };
    frame = undefined;
  };
  const undoHint = undoKey ? `${formatBindingKey(undoKey)} to undo.` : "/refine restore to undo.";
  const accept = (id: number, text: string, noteIndex?: number) => {
    if (!controller.applyResult(id)) return;
    const token = controller.getCandidateToken();
    if (!token || !acceptIntoEditor(ctx, token, text, true, noteIndex)) return;
    close();
    ctx.ui.notify(`${noteIndex === undefined ? "Prompt refined." : "Prompt and selected note in editor."} ${undoHint}`, "info");
  };
  const copyNote = async (text: string) => {
    copyingNote = true;
    try {
      const copied = await copyToClipboard(text).then(() => true, () => false);
      if (!currentSession()) return;
      if (!copied) tui.terminal.write(`\x1b]52;c;${Buffer.from(text, "utf8").toString("base64")}\x07`);
      ctx.ui.notify(copied ? t("Result note copied.") : t("Clipboard request sent to the terminal."), "info");
    } catch {
      if (currentSession()) ctx.ui.notify(t("Could not copy the result note. Press a to accept the result with this note."), "warning");
    } finally { copyingNote = false; }
  };
  const canPickSkill = (target: TaskDisplayRecord) => target.status === "generated" || target.status === "unsent";
  const visibleFrame = (id: number) => {
    const { rows, columns } = tui.terminal;
    if (!frame || frame.rows !== rows || frame.columns !== columns || frame.version !== controller.getRunVersion(id)) return false;
    if (placement !== "dock" || frameOnScreen(tui, frame.lines)) return true;
    ctx.ui.notify("Refine wasn't fully visible. Resize the terminal and try again.", "warning");
    return false;
  };
  return {
    get reading() { return page === "reader"; },
    get inWorkspace() { return page === "workspace"; },
    get viewedId() { return page === "workspace" ? undefined : task.id; },
    get returnsToEditor() {
      if (page !== "reader") return false;
      const target = record();
      return !reader.help && reader.noteIndex === undefined && !pendingWrite && !!target &&
        (isQuickRunning(target) ? !target.input.revision : !reader.expanded);
    },
    valid: () => !!record(),
    back() {
      page = "reader";
      select(task.id);
    },
    followRun(next: number) {
      const target = record();
      if (page === "workspace" || !target || !runGroup(target).some(r => r.id === next)) return;
      select(next);
    },
    render(width: number, focused: boolean, animateRun: AnimateRun) {
      const target = record();
      if (!target) return [];
      const { id } = target;
      const group = runGroup(target);
      if ((pendingBodyRows !== undefined || expandOnReady) && !reader.help && !pendingWrite &&
          group.some(r => r.status === "generated" && r.candidate)) {
        pendingBodyRows = undefined;
        if (expandOnReady) {
          expandOnReady = false;
          reader.expanded = true;
        }
      }
      reader.focused = focused;
      const runPosition = group.length > 1 ? { current: group.findIndex(r => r.id === id) + 1, total: group.length } : undefined;
      const text = ctx.ui.getEditorText();
      const { rows, columns } = tui.terminal;
      const lines = reader.render(width, rows, target, runPosition, editorChanged(target, text),
        (target.status === "generating" ? controller.getRunElapsed(id) : target.elapsedSeconds) ?? 0,
        theme, placement, { hideKey: shortcut ?? undefined, question: pendingWrite?.question, animateRun, draftBodyRows: pendingBodyRows,
          skill: canPickSkill(target) ? { name: selectedSkill(target)?.name } : undefined });
      frame = reader.acceptVisible || reader.copyVisible || reader.confirmationVisible
        ? { rows, columns, lines, version: controller.getRunVersion(id), accept: reader.acceptVisible, copy: reader.copyVisible } : undefined;
      return lines;
    },
    input(data: string): boolean {
      const target = record();
      if (!target) { close(); return true; }
      if (shortcut && matchesKey(data, shortcut) && page !== "workspace" && !workspace.choosingPreferences()) { close(); return true; }
      if (page === "workspace") return false;
      if (isKeyRelease(data)) return true;
      if (page !== "reader") {
        workspace.handleInput(data);
        if (!workspace.inQuickChild()) page = "reader";
        return true;
      }
      const key = parseKey(data) ?? (["home", "end"] as const).find(k => matchesKey(data, k));
      const { id } = target;
      if (pendingWrite) {
        if (key !== "y" && key !== "escape" && key !== "q") return true;
        const { editor: text, version, noteIndex, question: { action } } = pendingWrite;
        const confirmed = key === "y" && ctx.ui.getEditorText() === text && controller.getRunVersion(id) === version && visibleFrame(id);
        pendingWrite = undefined;
        frame = undefined;
        if (!confirmed) return true;
        if (action === "replace") accept(id, text, noteIndex);
        else {
          if (editorChanged(target, text) && operations.create(text).kind !== "captured") {
            ctx.ui.notify(t("Could not protect the current draft. Editor unchanged."), "warning"); return true;
          }
          if (text) ctx.ui.setEditorText("");
          close();
        }
        return true;
      }
      const notes = target.status === "generated" ? target.candidate?.additional : undefined;
      const digit = QUICK_NOTE_KEYS.findIndex(shortcut => shortcut === key);
      const noteIndex = reader.noteIndex;
      if (key === "?") {
        reader.help = !reader.help;
        frame = undefined;
        return true;
      }
      if (!reader.help && notes?.length) {
        if (digit >= 0 && notes[digit]) { focusNote(digit); return true; }
        if (key === "tab" || key === "shift+tab") {
          const count = notes.length + 1;
          const next = ((noteIndex ?? -1) + 1 + (key === "tab" ? 1 : -1) + count) % count;
          focusNote(next === 0 ? undefined : next - 1);
          return true;
        }
      }
      if (key === "escape" || key === "q") {
        if (reader.help) reader.help = false;
        else if (noteIndex !== undefined) focusNote();
        else if (isQuickRunning(target)) {
          operations.stop(id);
          const parent = target.input.revision && records().find(r => r.id === target.parentId && r.candidate);
          if (parent) select(parent.id);
          else close();
        }
        else if (reader.expanded) reader.expanded = false;
        else close();
      } else if (key && ["up","down","pageUp","pageDown","home","end"].includes(key)) reader.scroll(key);
      else if (reader.help) return true;
      else if (key === "left" || key === "right" || key === "shift+left" || key === "shift+right") {
        const group = runGroup(target);
        if (group.length > 1) {
          const offset = group.findIndex(r => r.id === id) + (key === "right" || key === "shift+right" ? 1 : -1);
          select(group[(offset + group.length) % group.length]!.id);
        }
      } else if (key === "a" && target.candidate && frame?.accept && !isKeyRepeat(data) && visibleFrame(id)) {
        const text = ctx.ui.getEditorText();
        if (editorChanged(target, text)) {
          ask(id, { action: "replace", text: t("Replace editor? The current text differs from the original prompt.") }, text, noteIndex);
        } else accept(id, text, noteIndex);
      } else if (key === "s" && canPickSkill(target) && !isKeyRepeat(data)) {
        frame = undefined;
        chooseSkill(target);
      } else if (noteIndex !== undefined) {
        if (key === "v") focusNote();
        else if (key === "enter" && frame?.copy && !copyingNote && !isKeyRepeat(data) && visibleFrame(id)) {
          const text = notes?.[noteIndex]?.text;
          if (text !== undefined) void copyNote(sanitizeCopiedText(text));
        }
      } else if (key === "w" && canOpenQuickWorkspace(target)) { select(id); workspace.openTasks(); page = "workspace"; }
      else if (key === "v" && !isQuickRunning(target) && (reader.expanded || target.candidate)) {
        pendingBodyRows = undefined;
        expandOnReady = false;
        reader.expanded = !reader.expanded;
      } else if (key === "f" && target.candidate) { workspace.openRevision(id, target.candidate.text); if (workspace.inQuickChild()) page = "revision"; }
      else if (key === "enter" && !isKeyRepeat(data) && target.status === "unsent") run(id);
      else if (key === "r" && ["cancelled","interrupted","error"].includes(target.status)) {
        const validation = check(ctx, target.input.draft, target.input.model);
        if ("error" in validation) ctx.ui.notify(validation.error, "warning");
        else {
          const result = controller.rerunRecord(id, target.input.model, target.input.thinkingLevel);
          if (result.kind === "started") select(result.recordId);
          else ctx.ui.notify(`Retry unavailable (${result.kind}). Existing work kept.`, "warning");
        }
      } else if (key === "m") model(id);
      else if (reader.expanded || isQuickRunning(target)) return true;
      else if (key === "n") {
        const text = ctx.ui.getEditorText();
        ask(id, { action: "new", text: editorChanged(target, text) ? t("Start a new draft? The editor contains unsaved text.") : t("Start a new draft?") }, text);
      } else if (key === "p" && (target.candidate || target.status === "unsent")) {
        workspace.openDraftPreferences(id, target.status === "unsent");
        if (workspace.inQuickChild()) page = "preferences";
      }
      return true;
    },
  };
}
