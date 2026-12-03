import { stripVTControlCharacters } from "node:util";
import { isKeyRelease, matchesKey, parseKey, type KeyId, type TUI, type TuiAltScreen, type TuiMainScreen } from "@earendil-works/pi-tui";
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { QuickPreviewNotes } from "../config.js";
import type { RefineController } from "../controller.js";
import type { TaskDisplayRecord } from "../history.js";
import { formatBindingKey } from "../key-hints.js";
import { canChooseQuickModel, isQuickRunning, QuickReader, quickRevisionPreview, quickTarget, renderEmptyQuick, type QuickQuestion } from "../quick-preview.js";
import type { AnimateRun } from "../ui/run-spinner.js";
import type { TaskPanelPosition } from "../task-panel.js";
import type { RefineWorkspace } from "../workspace.js";
import type { PanelPlacement } from "../workspace-overlay.js";
import type { TuiOperations } from "../adapters/tui-operations.js";
import type { createRequestFlows } from "./request-flows.js";

export type QuickSelection = { kind: "empty" } | { kind: "task"; id: number; remembered: Map<number, number> };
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
  shortcut: KeyId | null;
  notesMode: QuickPreviewNotes;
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
  check, model, shortcut, notesMode, undoKey, close }: QuickMount) {
  const session = controller.getSessionId();
  const round = controller.getRoundId();
  const reader = new QuickReader(notesMode !== "hidden", workspace.shortcutHelp);
  let expandOnReady = notesMode === "expanded";
  let page: "reader" | "workspace" | "revision" | "preferences" = "reader";
  const empty = selection.kind === "empty";
  const task = selection.kind === "task" ? { ...selection } : undefined;
  let pendingWrite: { question: QuickQuestion; editor: string; version: number } | undefined;
  let frame: { version: number; rows: number; columns: number; lines: readonly string[] } | undefined;
  const currentSession = () => ctx.sessionManager.getSessionId() === session && controller.getSessionId() === session;
  const records = () => controller.getTaskDisplayRecords().filter(r => r.input.roundId === round && r.archivedAt === undefined);
  const record = () => task && round !== undefined && currentSession() && controller.getRoundId() === round
    ? records().find(r => r.id === task.id) : undefined;
  const runGroup = (all: readonly TaskDisplayRecord[], target: TaskDisplayRecord) => all.filter(r =>
    r.taskId === target.taskId && (!reader.expanded || r.candidate || r.id === target.id || quickRevisionPreview(r) !== undefined));
  const editorChanged = (target: TaskDisplayRecord, text: string) => !!text && text !== target.input.draft &&
    !records().some(r => r.taskId === target.taskId && r.acceptedAt !== undefined && r.candidate?.text === text);
  const select = (id: number) => {
    if (!task) return;
    task.id = id;
    const target = record();
    Object.assign(position, { selectedId: id, selectedTaskId: target?.status === "unsent" ? target.taskId : undefined, scroll: 0 });
    if (target) task.remembered.set(target.taskId, id);
    pendingWrite = undefined;
    frame = undefined;
  };
  if (task) select(task.id);
  const ask = (id: number, question: QuickQuestion, editor: string) => {
    pendingWrite = { question, editor, version: controller.getRunVersion(id) };
    frame = undefined;
  };
  const accept = (id: number, text: string) => {
    if (!controller.applyResult(id)) return;
    const token = controller.getCandidateToken();
    if (!token || !controller.acceptCandidate(token, text, true, value => ctx.ui.setEditorText(value))) return;
    close();
    ctx.ui.notify(`Prompt refined. ${undoKey ? `${formatBindingKey(undoKey)} to undo.` : "/refine restore to undo."}`, "info");
  };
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
    get inPreferences() { return page === "preferences"; },
    empty,
    get viewedId() { return page === "workspace" ? undefined : task?.id; },
    get returnsToEditor() {
      if (page !== "reader") return false;
      if (empty) return currentSession();
      const target = record();
      return !reader.help && !pendingWrite && !!target &&
        (isQuickRunning(target) ? !target.input.revision : !reader.expanded);
    },
    valid: () => empty ? currentSession() : !!record(),
    back() {
      if (empty && quickTarget(controller.getTaskDisplayRecords(), controller.getRoundId(), ctx.ui.getEditorText())) {
        close();
        return;
      }
      page = "reader";
      if (task) select(task.id);
      else workspace.openTasks();
    },
    followRun(next: number, source: "revision" | "model") {
      const target = record();
      if (page === "workspace" || !target || !records().some(r => r.id === next && r.taskId === target.taskId)) return;
      select(next);
      if (source === "model") reader.expanded = false;
    },
    render(width: number, focused: boolean, animateRun: AnimateRun) {
      if (empty) return currentSession() ? renderEmptyQuick(width, tui.terminal.rows, theme, focused) : [];
      const target = record();
      if (!target) return [];
      const { id } = target;
      if (expandOnReady && target.status === "generated" && target.candidate && !reader.help && !pendingWrite) {
        expandOnReady = false;
        reader.expanded = true;
      }
      reader.focused = focused;
      const group = runGroup(records(), target);
      const runPosition = group.length > 1 ? { current: group.findIndex(r => r.id === id) + 1, total: group.length } : undefined;
      const text = ctx.ui.getEditorText();
      const { rows, columns } = tui.terminal;
      // A revision still waiting for its first result isn't a comparison on its own.
      const comparison = group.filter(run => run.candidate || !run.input.revision).length > 1 ? group : undefined;
      const lines = reader.render(width, rows, target, runPosition, editorChanged(target, text),
        (target.status === "generating" ? controller.getRunElapsed(id) : target.elapsedSeconds) ?? 0,
        theme, placement, { hideKey: shortcut ?? undefined, question: pendingWrite?.question, animateRun, comparison });
      frame = reader.acceptVisible || reader.confirmationVisible ? { rows, columns, lines, version: controller.getRunVersion(id) } : undefined;
      return lines;
    },
    input(data: string): boolean {
      const target = record();
      if (empty ? !currentSession() : !target) { close(); return true; }
      if (shortcut && matchesKey(data, shortcut) && page !== "workspace" && !workspace.choosingPreferences()) { close(); return true; }
      if (page === "workspace") return false;
      if (isKeyRelease(data)) return true;
      if (page !== "reader") {
        workspace.handleInput(data);
        if (!workspace.inQuickChild()) page = "reader";
        return true;
      }
      const key = parseKey(data) ?? (["home", "end"] as const).find(k => matchesKey(data, k));
      if (!target) {
        if (key === "escape" || key === "q") close();
        else if (key === "w") { workspace.openTasks(); page = "workspace"; }
        else if (key === "p") {
          workspace.openDraftPreferences();
          if (workspace.inQuickChild()) page = "preferences";
        }
        return true;
      }
      const { id } = target;
      if (pendingWrite) {
        if (key !== "y" && key !== "escape" && key !== "q") return true;
        const { editor: text, version, question: { action } } = pendingWrite;
        const confirmed = key === "y" && ctx.ui.getEditorText() === text && controller.getRunVersion(id) === version && visibleFrame(id);
        pendingWrite = undefined;
        frame = undefined;
        if (!confirmed) return true;
        if (action === "replace") accept(id, text);
        else {
          if (editorChanged(target, text) && operations.create(text).kind !== "captured") {
            ctx.ui.notify("Could not protect the current draft. Editor unchanged.", "warning"); return true;
          }
          if (text) ctx.ui.setEditorText("");
          close();
        }
        return true;
      }
      if (key === "?") reader.help = !reader.help;
      else if (key === "escape" || key === "q") {
        if (reader.help) reader.help = false;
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
      else if (key === "left" || key === "right") {
        const group = runGroup(records(), target);
        const offset = group.findIndex(r => r.id === id) + (key === "right" ? 1 : -1);
        select(group[(offset + group.length) % group.length]!.id);
      } else if (key === "w") { select(id); workspace.openTasks(); page = "workspace"; }
      else if (key === "v" && !isQuickRunning(target) && (reader.expanded || target.candidate)) {
        expandOnReady = false;
        reader.expanded = !reader.expanded;
      } else if (key === "a" && target.candidate && visibleFrame(id)) {
        const text = ctx.ui.getEditorText();
        if (editorChanged(target, text)) ask(id, { action: "replace", text: "Replace editor? The current text differs from the original prompt." }, text);
        else accept(id, text);
      }
      else if (key === "f" && target.candidate) { workspace.openRevision(id, target.candidate.text); if (workspace.inQuickChild()) page = "revision"; }
      else if (key === "enter" && target.status === "unsent") run(id);
      else if (key === "r" && ["cancelled","interrupted","error"].includes(target.status)) {
        const validation = check(ctx, target.input.draft, target.input.model);
        if ("error" in validation) ctx.ui.notify(validation.error, "warning");
        else {
          const result = controller.rerunRecord(id, target.input.model, target.input.thinkingLevel);
          if (result.kind === "started") select(result.recordId);
          else ctx.ui.notify(`Retry unavailable (${result.kind}). Existing work kept.`, "warning");
        }
      } else if (key === "m" && canChooseQuickModel(target, reader.expanded)) model(id);
      else if (reader.expanded || isQuickRunning(target)) return true;
      else if (key === "n") {
        const text = ctx.ui.getEditorText();
        ask(id, { action: "new", text: editorChanged(target, text) ? "Start a new draft? The editor contains unsaved text." : "Start a new draft?" }, text);
      } else if (key === "p" && (target.candidate || target.status === "unsent")) {
        workspace.openDraftPreferences(id, target.status === "unsent");
        if (workspace.inQuickChild()) page = "preferences";
      }
      return true;
    },
  };
}
