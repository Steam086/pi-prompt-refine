import { stripVTControlCharacters } from "node:util";
import { isKeyRelease, matchesKey, parseKey, type KeyId, type TUI, type TuiAltScreen, type TuiMainScreen } from "@earendil-works/pi-tui";
import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { RefineController } from "../controller.js";
import type { TaskDisplayRecord } from "../history.js";
import { isQuickRunning, QuickReader, quickRevisionPreview } from "../quick-preview.js";
import type { TaskPanelPosition } from "../task-panel.js";
import type { RefineWorkspace } from "../workspace.js";
import type { PanelPlacement } from "../workspace-overlay.js";
import type { TuiOperations } from "../adapters/tui-operations.js";
import type { createRequestFlows } from "./request-flows.js";

export interface QuickSelection { id: number; remembered: Map<number, number> }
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
  close(): void;
}

function confirmationOnScreen(tui: TUI, lines: readonly string[]): boolean {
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
  check, model, shortcut, close }: QuickMount) {
  const session = controller.getSessionId();
  const round = controller.getRoundId();
  const reader = new QuickReader();
  let page: "reader" | "workspace" | "revision" | "preferences" = "reader";
  let id = selection.id;
  let confirm: { id: number; action: "accept" | "new"; text: string; version: number } | undefined;
  let renderedVersion: number | undefined;
  let confirmationFrame: { rows: number; columns: number; lines: readonly string[] } | undefined;
  const current = () => ctx.sessionManager.getSessionId() === session && controller.getSessionId() === session &&
    round !== undefined && controller.getRoundId() === round;
  const records = () => controller.getTaskDisplayRecords().filter(r => r.input.roundId === round && r.archivedAt === undefined);
  const record = () => current() ? records().find(r => r.id === id) : undefined;
  const runGroup = (all: readonly TaskDisplayRecord[], target: TaskDisplayRecord) => all.filter(r =>
    r.taskId === target.taskId && (!reader.expanded || r.candidate || r.id === target.id || quickRevisionPreview(r) !== undefined));
  const select = (next: number) => {
    id = next;
    const target = record();
    Object.assign(position, { selectedId: id, selectedTaskId: target?.status === "unsent" ? target.taskId : undefined, scroll: 0 });
    if (target) selection.remembered.set(target.taskId, id);
    renderedVersion = undefined;
  };
  select(id);
  const guardedWrite = (action: "accept" | "new", confirmed = false) => {
    const target = record();
    if (!target) return;
    const text = ctx.ui.getEditorText();
    const safe = !text.length || text === target.input.draft || records().some(r => r.taskId === target.taskId &&
      r.acceptedAt !== undefined && r.candidate?.text === text);
    if (!confirmed) {
      confirm = { id, action, text, version: controller.getRunVersion(id) };
      reader.confirmationVisible = false;
      confirmationFrame = undefined;
      reader.confirmationPreview = action === "accept";
      reader.question = action === "new" ? (safe ? "Start a new draft?" : "Start a new draft? The editor contains unsaved text.")
        : (safe ? "Accept this result into the editor?" : "Replace editor? The editor has changed since this prompt was captured.");
      return;
    }
    if (action === "new") {
      if (!safe && operations.create(text).kind !== "captured") {
        ctx.ui.notify("Could not protect the current draft. Editor unchanged.", "warning"); return;
      }
      if (text) ctx.ui.setEditorText("");
    } else {
      if (!controller.applyResult(id)) return;
      const token = controller.getCandidateToken();
      if (!token || !controller.acceptCandidate(token, text, true, value => ctx.ui.setEditorText(value))) return;
    }
    close();
  };
  return {
    get reading() { return page === "reader"; },
    get inWorkspace() { return page === "workspace"; },
    get viewedId() { return page === "workspace" ? undefined : id; },
    valid: () => !!record(),
    back() { page = "reader"; select(id); },
    followRun(next: number, source: "revision" | "model") {
      const target = record();
      if (page === "workspace" || !target || !records().some(r => r.id === next && r.taskId === target.taskId)) return;
      select(next);
      if (source === "model") reader.expanded = false;
    },
    render(width: number, focused: boolean) {
      const target = record();
      if (!target) return [];
      reader.focused = focused;
      renderedVersion = controller.getRunVersion(id);
      const current = records();
      const group = runGroup(current, target);
      const tasks = [...new Set(current.map(r => r.taskId))];
      const index = group.length > 1 ? `${group.findIndex(r => r.id === id) + 1}/${group.length}`
        : tasks.length > 1 ? `${tasks.indexOf(target.taskId) + 1}/${tasks.length}` : "";
      const text = ctx.ui.getEditorText();
      const { rows, columns } = tui.terminal;
      const lines = reader.render(width, rows, target, index, group.length > 1,
        !!text && text !== target.input.draft && !current.some(r => r.taskId === target.taskId && r.acceptedAt && r.candidate?.text === text),
        (target.status === "generating" ? controller.getRunElapsed(id) : target.elapsedSeconds) ?? 0, theme, placement);
      confirmationFrame = reader.confirmationVisible ? { rows, columns, lines } : undefined;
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
      if (confirm) {
        const pending = confirm;
        confirm = undefined;
        reader.question = undefined;
        const { rows, columns } = tui.terminal;
        if (key === "y" && confirmationFrame?.rows === rows && confirmationFrame.columns === columns &&
          pending.id === id && ctx.ui.getEditorText() === pending.text && controller.getRunVersion(id) === pending.version) {
          if (placement === "dock" && !confirmationOnScreen(tui, confirmationFrame.lines)) {
            ctx.ui.notify("Confirmation wasn't fully visible. Resize the terminal and try again.", "warning");
          } else guardedWrite(pending.action, true);
        }
        return true;
      }
      if (key === "?") reader.help = !reader.help;
      else if (key === "escape" || key === "q") {
        if (reader.help) reader.help = false;
        else if (reader.expanded) reader.expanded = false;
        else close();
      } else if (key && ["up","down","pageUp","pageDown","home","end"].includes(key)) reader.scroll(key);
      else if (reader.help) return true;
      else if (key === "left" || key === "right") {
        const group = runGroup(records(), target);
        const offset = group.findIndex(r => r.id === id) + (key === "right" ? 1 : -1);
        select(group[(offset + group.length) % group.length]!.id);
      } else if (key === "w") { select(id); workspace.openTasks(); page = "workspace"; }
      else if (key === "v" && (reader.expanded || target.candidate)) reader.expanded = !reader.expanded;
      else if (key === "a" && target.candidate && renderedVersion === controller.getRunVersion(id)) guardedWrite("accept");
      else if (key === "f" && target.candidate) { workspace.openRevision(id, target.candidate.text); if (workspace.inQuickChild()) page = "revision"; }
      else if (key === "enter" && target.status === "unsent") run(id);
      else if (key === "x" && isQuickRunning(target)) operations.stop(id);
      else if (key === "r" && ["cancelled","interrupted","error"].includes(target.status)) {
        const validation = check(ctx, target.input.draft, target.input.model);
        if ("error" in validation) ctx.ui.notify(validation.error, "warning");
        else {
          const result = controller.rerunRecord(id, target.input.model, target.input.thinkingLevel);
          if (result.kind === "started") select(result.recordId);
          else ctx.ui.notify(`Retry unavailable (${result.kind}). Existing work kept.`, "warning");
        }
      } else if (reader.expanded) return true;
      else if (key === "n") guardedWrite("new");
      else if (key === "p" && (target.candidate || target.status === "unsent")) {
        workspace.openDraftPreferences(id, target.status === "unsent"); page = "preferences";
      } else if (key === "m" && !isQuickRunning(target)) model(id);
      return true;
    },
  };
}
