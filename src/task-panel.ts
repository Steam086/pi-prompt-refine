import { stripVTControlCharacters } from "node:util";
import { parseKey, sliceByColumn, truncateToWidth, visibleWidth, wrapTextWithAnsi, type KeybindingsManager, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { ReadingMouse, type ReadingRegion } from "./ui/reading-mouse.js";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { selectTaskOriginal, taskGroups, type TaskDisplayRecord } from "./history.js";
import { runId, taskId } from "./app/operation-contract.js";
import type { HistoryStorageStatus } from "./history-store.js";
import { compactFocusHeading, fittingHints, focusHeading, panelConfirmation, panelHeader, panelLayout, workspaceTabs, type PanelLayoutProvider } from "./panel-layout.js";
import { COMPACT_HINT_WIDTH, COMPACT_SEPARATOR_WIDTH, compactKey, confirmationKeyHints, fittingKeyHints, hintSeparator, passiveHeaderHints, type KeyHint } from "./key-hints.js";
import { sanitizeTerminalText } from "./presentation.js";
import { selectionRange } from "./selection-window.js";
import type { InlinePreferences } from "./inline-preferences.js";
import { TaskContent, pending, type TaskPane, type TaskRow as Row } from "./ui/task-content.js";
import { renderTaskDocument, type TaskDocument } from "./ui/task-documents.js";
import type { AnimateRun } from "./ui/run-spinner.js";
import { renderInactivePreferences, renderTaskPreferences } from "./ui/task-preferences.js";

interface EditorDraft {
  text: string;
  resume(): void;
}

export interface TaskPanelActions {
  records(): readonly TaskDisplayRecord[];
  skillName?(record: TaskDisplayRecord): string | undefined;
  editorDraft?(): EditorDraft | undefined;
  returnToQuick?: boolean;
  elapsedSeconds?(id: number): number | undefined;
  appliedId(): number | undefined;
  activate(id: number): boolean;
  run(id: number): void;
  stop(id: number): void;
  deleteRecords?(ids: readonly number[]): boolean;
  editOriginal?(id?: number): void;
  chooseModel?(id: number): void;
  accept?(id: number): void;
  revise?(id: number): void;
  preferences?(id?: number, original?: boolean): void;
  auditPreferences?(id: number, original: boolean): void;
  shortcutHelp?: readonly string[];
  inlinePreferences?: InlinePreferences;
  sessionPreferences?: boolean;
  launchModel?(): string;
  showOptimizerQuota?(): boolean;
  historyStorage?(): HistoryStorageStatus;
}
export interface TaskPanelPosition {
  selectedId?: number;
  selectedTaskId?: number;
  scroll?: number;
  scrolls?: Record<string, number>;
  topRowKey?: string;
}

const EARLIER = "earlier";
const EDITOR_DRAFT = "editor-draft";
type ListRow = Row | typeof EARLIER | typeof EDITOR_DRAFT;

interface TaskEntries {
  source: readonly TaskDisplayRecord[];
  editorDraft?: EditorDraft;
  rows: ListRow[];
  positions: Map<string, number>;
  prompts: number;
  earlierCount: number;
  runs: number;
  earlierPending: number;
}

/** Two-level original/run tree. Selection and scroll belong to identities, never row indexes. */
export class TaskPanel {
  private deletion?: { ids: number[]; label: string };
  isConfirmingDelete(): boolean { return !!this.deletion; }
  ownsInput(): boolean { return !!this.deletion || !!this.document || this.preferenceFocus; }
  private preferenceFocus = false;
  private earlierFocused = false;
  private editorDraftFocused = false;
  private editorDraftScroll = 0;
  // A view opened while current may outlive its round. Keep only that view,
  // not archived tree rows, until the user explicitly leaves it.
  private viewedRow?: Row;
  private viewedCurrent = false;
  private retainedEarlier = false;
  private document?: TaskDocument;
  private reading = false;
  private referenceOnly = false;
  private inspecting = false;
  private compareId?: number;
  private singlePane = false;
  private original = false;
  private viewport = 1;
  private listCapacity?: number;
  private listViewport?: { selectionKey: string; height: number; showRunMeta: boolean; topRowKey?: string };
  private top = 0;
  private navigationDirection = 1;
  private readonly projections = new Map<boolean, TaskEntries>();
  private rowLines = new WeakMap<Row, { width: number; showRunMeta: boolean; elapsed?: number; showCursor: boolean; variants: Map<boolean, string[]> }>();
  private notice = "";
  private noticeColor: "muted" | "warning" | "error" = "muted";
  private readonly readingMouse = new ReadingMouse();
  private readingRegions: ReadingRegion[] = [];
  // Keep requested anchors separate from effective offsets. A taller viewport
  // may reveal earlier lines near the end, but must not erase the compact anchor.
  private renderedScrolls = new Map<string, number>();
  private rememberRenderedScroll(key: string, offset: number): void {
    if (this.renderedScrolls.size >= 200 && !this.renderedScrolls.has(key)) this.renderedScrolls.delete(this.renderedScrolls.keys().next().value!);
    this.renderedScrolls.set(key, offset);
  }
  constructor(
    private readonly actions: TaskPanelActions,
    private readonly theme: Theme,
    private readonly rows: () => number,
    private readonly keys: KeybindingsManager,
    private earlierExpanded = false,
    private readonly position: TaskPanelPosition = {},
    private readonly layout: PanelLayoutProvider = (width) => panelLayout(width, this.rows()),
    private readonly expansionHint?: () => KeyHint | undefined,
    private readonly content = new TaskContent(theme),
  ) {}
  canExpand(): boolean { return !this.referenceOnly && !this.deletion && !this.document &&
    (!this.preferenceFocus || this.actions.inlinePreferences?.hints !== "search"); }
  /** Initial tree/summary demand only. Never select, render or clamp a live pane. */
  preferredBodyHeight(innerWidth: number): number {
    const entries = this.entries();
    const key = this.selectionKey();
    const row = this.rowAt(entries, key) ?? this.defaultRow(entries);
    if (key === EDITOR_DRAFT || row === EDITOR_DRAFT) return entries.rows.length;
    if (!row || row === EARLIER) return this.renderEmptyBody(innerWidth, Infinity, !this.referenceOnly && !!this.actions.editOriginal).length;
    const rightWidth = innerWidth >= 72 ? innerWidth - Math.min(innerWidth >= 120 ? 48 : 36, Math.floor(innerWidth / 3)) - 3 : innerWidth;
    const inline = this.inline(row);
    const summary = row.original ? this.originalHeight(row, rightWidth) + (inline ? 1 + inline.preferredHeight(row.record.id) : 0)
      : this.paneHeader(row, rightWidth).length + 3 + this.content.wrapped(sanitizeTerminalText(row.record.candidate?.text ?? row.record.input.draft), rightWidth).length;
    return Math.max(entries.rows.length, summary);
  }
  invalidate(): void {
    this.content.invalidate();
    this.rowLines = new WeakMap();
  }
  setNotice(text: string, color: "muted" | "warning" | "error" = "muted"): void { this.notice = text; this.noticeColor = color; }
  openList(focusEditorDraft = false): void {
    this.inspecting = false; this.compareId = undefined; this.singlePane = false;
    this.reading = false; this.preferenceFocus = false; this.original = false; this.document = undefined;
    if (this.retainedEarlier || focusEditorDraft) this.viewedRow = undefined;
    this.retainedEarlier = false;
    this.editorDraftFocused = focusEditorDraft;
  }
  /** Preserve the source and reading position while a revision owns focus. */
  snapshot(referenceOnly = false): TaskPanel {
    const records = Object.freeze(this.actions.records().map((record) => ({
      ...record, elapsedSeconds: this.elapsedSeconds(record), input: { ...record.input },
      candidate: record.candidate && { ...record.candidate },
    })));
    const appliedId = this.actions.appliedId();
    const panel = new TaskPanel({ ...this.actions, elapsedSeconds: undefined, inlinePreferences: undefined, editorDraft: undefined,
      records: () => records, appliedId: () => appliedId },
      this.theme, this.rows, this.keys, this.earlierExpanded, structuredClone(this.position), this.layout);
    panel.referenceOnly = referenceOnly;
    panel.inspecting = this.inspecting; panel.compareId = this.compareId; panel.reading = this.reading;
    panel.earlierFocused = this.earlierFocused; panel.singlePane = this.singlePane;
    panel.original = this.original; panel.top = this.top; panel.navigationDirection = this.navigationDirection;
    panel.viewedRow = this.viewedRow; panel.viewedCurrent = this.viewedCurrent; panel.retainedEarlier = this.retainedEarlier;
    panel.notice = this.notice; panel.noticeColor = this.noticeColor;
    return panel;
  }
  openEarlier(focusEarlier: boolean): void {
    const previous = this.selectionKey();
    this.openList();
    this.earlierExpanded = true;
    const entries = this.entries();
    const previousRow = this.rowAt(entries, previous);
    const firstEarlier = entries.rows.find(row => typeof row !== "string" && row.record.archivedAt !== undefined);
    this.select(focusEarlier && previousRow?.record.archivedAt === undefined && firstEarlier ? firstEarlier
      : previousRow ?? this.defaultRow(entries));
  }
  get copyingSinglePane(): boolean {
    if (!this.singlePane || this.document || this.deletion) return false;
    const entries = this.entries(this.earlierExpanded || this.retainedEarlier);
    return !!this.comparedRow(this.rowAt(entries, this.selectionKey()), entries.source);
  }
  private comparedRow(selected: Row | undefined, history: readonly TaskDisplayRecord[]): Row | undefined {
    if (!this.inspecting || this.compareId === undefined || !selected?.record.candidate || selected.original) return;
    const other = this.rowAt(this.entries(this.earlierExpanded || this.retainedEarlier, history), runId(this.compareId));
    if (other?.record.candidate && other.record.id !== selected.record.id && other.record.taskId === selected.record.taskId) return other;
  }
  private entries(expanded = this.earlierExpanded, history = this.actions.records()): TaskEntries {
    const editorDraft = this.actions.editorDraft?.();
    const cached = this.projections.get(expanded);
    if (cached?.source === history && cached.editorDraft === editorDraft) return cached;
    const groupRows = (groups: TaskDisplayRecord[][]) => groups.flatMap((records) => {
      const source = selectTaskOriginal(records)!;
      const children = records.filter((r) => r.status !== "unsent").sort((a, b) => b.id - a.id);
      return [{ record: source, original: true, records },
        ...children.map((record) => ({ record, original: false, records }))];
    });
    const current = taskGroups(history);
    const currentRows = groupRows(current);
    const older = history.filter((record) => record.archivedAt !== undefined);
    const earlierCount = new Set(older.map((record) => record.taskId)).size;
    const rows: ListRow[] = editorDraft ? [EDITOR_DRAFT, ...currentRows] : [...currentRows];
    if (earlierCount) {
      rows.push(EARLIER);
      if (expanded) rows.push(...groupRows(taskGroups(older, true)));
    }
    const entries = { source: history, editorDraft, rows, prompts: current.length, runs: currentRows.length - current.length,
      positions: new Map(rows.map((row, index) => [this.rowKey(row), index])),
      earlierCount, earlierPending: older.filter(pending).length };
    // Published journal snapshots are immutable. Other readers may update rows in place.
    if (Object.isFrozen(history)) this.projections.set(expanded, entries);
    return entries;
  }
  private rowKey(row: ListRow): string {
    return typeof row === "string" ? row : row.original ? taskId(row.record.taskId) : runId(row.record.id);
  }
  private selectionKey(): string {
    if (this.editorDraftFocused && this.actions.editorDraft?.()) return EDITOR_DRAFT;
    if (this.earlierFocused && this.position.selectedId === undefined) return EARLIER;
    return this.position.selectedTaskId !== undefined ? taskId(this.position.selectedTaskId)
      : this.position.selectedId !== undefined ? runId(this.position.selectedId) : "";
  }
  private rowAt(entries: TaskEntries, key: string): Row | undefined {
    const row = entries.rows[entries.positions.get(key) ?? -1];
    return typeof row === "string" ? undefined : row;
  }
  private defaultRow(entries: TaskEntries): ListRow | undefined {
    const appliedId = this.actions.appliedId();
    return (appliedId === undefined ? undefined : this.rowAt(entries, runId(appliedId)))
      ?? entries.rows.find(row => row !== EARLIER) ?? entries.rows[0];
  }
  private elapsedSeconds(record: TaskDisplayRecord): number | undefined {
    return (record.status === "generating" ? this.actions.elapsedSeconds?.(record.id) : undefined) ?? record.elapsedSeconds;
  }
  private withElapsed(row: Row): Row {
    const elapsedSeconds = this.elapsedSeconds(row.record);
    return elapsedSeconds === row.record.elapsedSeconds ? row : { ...row, record: { ...row.record, elapsedSeconds } };
  }
  private select(row: ListRow | undefined): void {
    const record = typeof row === "string" ? undefined : row;
    this.editorDraftFocused = row === EDITOR_DRAFT;
    if (!this.editorDraftFocused) {
      this.earlierFocused = row === EARLIER;
      this.position.selectedTaskId = record?.original ? record.record.taskId : undefined;
      this.position.selectedId = record?.record.id;
      this.position.scroll = record ? this.position.scrolls?.[this.rowKey(record)] ?? 0 : 0;
    }
    this.original = false;
    this.viewedRow = record;
    this.viewedCurrent = !!record && record.record.archivedAt === undefined;
    this.retainedEarlier = false;
  }
  private selected(entries = this.entries()): Row | undefined {
    const key = this.selectionKey();
    if (key === EDITOR_DRAFT || key === EARLIER && entries.earlierCount) return;
    let row = this.rowAt(entries, key);
    if (row?.record.archivedAt !== undefined && this.viewedRow && this.rowKey(this.viewedRow) === key &&
      (this.viewedCurrent || this.retainedEarlier)) {
      this.retainedEarlier = true;
      this.viewedRow = row;
      return row;
    }
    if (!row && !this.earlierExpanded && this.viewedRow && this.rowKey(this.viewedRow) === key) {
      row = this.rowAt(this.entries(true, entries.source), key);
      if (row?.record.archivedAt !== undefined) {
        this.retainedEarlier = true;
        this.viewedRow = row;
        return row;
      }
    }
    this.retainedEarlier = false;
    if (!row) {
      const fallback = this.defaultRow(entries);
      if (fallback !== undefined || key) this.select(fallback);
      row = typeof fallback === "string" ? undefined : fallback;
    }
    this.viewedRow = row;
    this.viewedCurrent = !!row && row.record.archivedAt === undefined;
    return row;
  }
  private scroll(row: Row, delta: number): void {
    this.position.scroll = Math.max(0, (this.renderedScrolls.get(this.rowKey(row)) ?? this.position.scroll ?? 0) + delta);
    this.renderedScrolls.delete(this.rowKey(row));
    (this.position.scrolls ??= {})[this.rowKey(row)] = this.position.scroll;
  }
  private canOpenPreferences(row?: Row): boolean {
    return !!this.actions.preferences && (row?.record.archivedAt === undefined || this.canChoosePreferences(row)) && !row?.record.input.contextUnavailable;
  }
  private canChoosePreferences(row?: Row): boolean {
    return !!(row?.original && row.record.status === "unsent" && !this.retainedEarlier
      && !row.record.input.contextUnavailable && this.actions.preferences);
  }
  private inline(row?: Row): InlinePreferences | undefined {
    return !this.referenceOnly && !this.inspecting && row?.record.archivedAt === undefined && this.canChoosePreferences(row) &&
      this.actions.inlinePreferences?.available(row!.record.id) ? this.actions.inlinePreferences : undefined;
  }
  private canOptimize(row?: Row): boolean {
    return !!row?.original && row.record.status === "unsent" && !row.record.input.contextUnavailable && !this.retainedEarlier;
  }
  private refineModelLabel(width: number): string {
    const model = sanitizeTerminalText(this.actions.launchModel?.() ?? "selected model").replace(/\n/g, " ");
    const id = model.slice(model.indexOf("/") + 1) || model;
    // Preserve the qualified identity first, then the full ID before truncating anything.
    const choices = [["Refine model: ", model], ["Model: ", model], ["Model: ", id], ["", id]] as const;
    const [label, name] = choices.find(([label, name]) => visibleWidth(label + name) <= width)
      ?? ["", stripVTControlCharacters(truncateToWidth(id, width, "…"))];
    return (label ? this.theme.fg("muted", label) : "") + this.theme.fg("text", name);
  }
  private runOriginal(row: Row): void {
    this.actions.run(row.record.id);
    // Failed starts retain the original and focus. Successful starts follow only
    // this explicit target, never whichever candidate completed in the meantime.
    const started = this.rowAt(this.entries(), runId(row.record.id));
    if (started) {
      this.preferenceFocus = false; this.reading = false;
      this.actions.inlinePreferences?.setTarget(undefined, false);
      this.select(started);
    }
  }
  handleInput(data: string, refineKey = false): boolean {
    const parsed = parseKey(data);
    const key = parsed?.toLowerCase();
    if (this.document) {
      if (this.document.kind === "usage" && key === "p" && !refineKey) {
        const { row } = this.document;
        this.actions.auditPreferences?.(row.record.id, row.original);
        return true;
      }
      if (key === "q" || refineKey || this.keys.matches(data, "tui.select.cancel")) this.document = undefined;
      else if (key === "up" || key === "pageup") this.document.scroll = Math.max(0, this.document.scroll - (key === "up" ? 1 : this.viewport));
      else if (key === "down" || key === "pagedown") this.document.scroll += key === "down" ? 1 : this.viewport;
      else if (key === "home") this.document.scroll = 0;
      else if (key === "end") this.document.scroll = Number.MAX_SAFE_INTEGER;
      return true;
    }
    if (this.deletion) {
      if (key === "y") {
        const target = this.deletion;
        this.deletion = undefined;
        const removed = this.actions.deleteRecords?.(target.ids);
        this.openList();
        this.content.invalidate();
        this.setNotice(removed ? "Deleted" : "Request changed; deletion cancelled", removed ? "muted" : "warning");
      } else if (key === "n" || key === "q" || refineKey || this.keys.matches(data, "tui.select.cancel")) {
        this.deletion = undefined;
      }
      return true;
    }
    const entries = this.entries();
    const inlineRow = this.selected(entries);
    if (this.compareId !== undefined && !this.comparedRow(inlineRow, entries.source)) {
      this.compareId = undefined;
      this.singlePane = false;
    }
    if (this.copyingSinglePane && (key === "v" || this.keys.matches(data, "tui.select.cancel"))) {
      this.singlePane = false;
      return true;
    }
    if (this.compareId !== undefined && this.keys.matches(data, "tui.select.cancel")) {
      this.compareId = undefined; this.singlePane = false; this.original = false;
      return true;
    }
    if (this.retainedEarlier && (key === "q" || refineKey || this.keys.matches(data, "tui.select.cancel"))) {
      this.openList(); this.selected(entries);
      return true;
    }
    if (this.inspecting && (key === "q" || refineKey || this.keys.matches(data, "tui.select.cancel"))) {
      this.openList();
      return true;
    }
    if (refineKey && !this.preferenceFocus) return false;
    const inline = this.inline(inlineRow);
    this.actions.inlinePreferences?.setTarget(inline ? inlineRow!.record.id : undefined, this.preferenceFocus);
    if (this.preferenceFocus && !inline) {
      this.preferenceFocus = false; this.reading = false;
      this.setNotice("Original changed or already started; no selection applied.", "warning");
      return true;
    }
    if (inline && !this.preferenceFocus && (key === "tab" || key === "shift+tab")) {
      this.preferenceFocus = true; this.reading = false;
      inline.setTarget(inlineRow!.record.id, true);
      return true;
    }
    if (inline && this.preferenceFocus) {
      const action = inline.handleInput(data, refineKey);
      if (action === "back") { this.preferenceFocus = false; this.reading = false; inline.setTarget(inlineRow!.record.id, false); }
      else if (action === "manage") this.actions.preferences?.(inlineRow!.record.id, true);
      else if (action === "submit") this.runOriginal(inlineRow!);
      return true;
    }
    if (inline && key === "o") {
      this.reading = !this.reading;
      return true;
    }
    if (key === "?" || (key === "b" && this.actions.historyStorage)) {
      this.document = { kind: key === "?" ? "help" : "storage", scroll: 0 };
      return true;
    }
    if (key && !["up", "down", "pageup", "pagedown", "tab"].includes(key)) this.notice = "";
    this.noticeColor = this.notice ? this.noticeColor : "warning";
    const row = inlineRow;
    if (key === "u" && row && row.record.status !== "unsent") {
      this.document = { kind: "usage", row, scroll: 0 };
      return true;
    }
    if (key === "v" && this.comparedRow(row, entries.source)) {
      this.singlePane = true;
      return true;
    }
    if (key === "d") {
      if (row && this.actions.deleteRecords) this.deletion = {
        ids: (row.original ? row.records : [row.record]).map((record) => record.id),
        label: row.original ? `original prompt and all ${row.records.length} request(s)` : `run #${row.record.id}`,
      };
      else this.notice = "Select an original or request to delete";
      return true;
    }
    if (row?.record.input.contextUnavailable && ["m", "g", "f"].includes(key ?? "")) {
      this.notice = "Background not saved · Press i to copy into current round";
      return true;
    }
    if (key === "tab") {
      if (this.compareId !== undefined && row) {
        const other = this.comparedRow(row, entries.source);
        if (other) { this.compareId = row.record.id; this.select(other); }
      } else if ((row || this.selectionKey() === EDITOR_DRAFT) && !this.inspecting && !this.retainedEarlier) this.reading = !this.reading;
      return true;
    }
    if (this.keys.matches(data, "tui.select.confirm")) {
      if (this.selectionKey() === EDITOR_DRAFT) entries.editorDraft?.resume();
      else if (!this.inspecting && this.selectionKey() === EARLIER && entries.earlierCount) {
        this.earlierExpanded = !this.earlierExpanded;
      } else if (!this.inspecting && row && this.canOptimize(row)) {
        this.runOriginal(row);
      } else if (row) { this.inspecting = true; this.reading = true; }
      return true;
    }
    if (key === "n") {
      if (!this.inspecting) this.actions.editOriginal?.();
      else this.notice = "Return to the list to create a new original (n).";
      return true;
    }
    if (key === "i") {
      if (row) this.actions.editOriginal?.(row.record.id);
      else this.notice = "No original selected · Press n to create one";
      return true;
    }
    if (key === "m") {
      if (row) this.actions.chooseModel?.(row.record.id);
      else this.notice = "Select an original or request first";
      return true;
    }
    if (key === "x") {
      if (row && !row.original && pending(row.record)) this.actions.stop(row.record.id);
      else this.notice = "Select a queued or running request to stop";
      return true;
    }
    if (key === "a") {
      if (row && !row.original && row.record.candidate) this.actions.accept?.(row.record.id);
      else this.notice = "Select a request with a result to accept";
      return true;
    }
    if (this.inspecting && key === "c") {
      const peers = row?.records.filter((record) => record.id !== row.record.id && record.candidate) ?? [];
      if (!peers.length || row?.original) this.notice = "No other result for this original to compare";
      const index = peers.findIndex((record) => record.id === this.compareId);
      this.compareId = row && !row.original && row.record.candidate ? peers[index + 1]?.id : undefined;
      this.singlePane = false; this.original = false;
      return true;
    }
    if (this.inspecting && key === "o") {
      if (!row || row.original || !row.record.candidate) {
        this.notice = "No result/reference pair for this item";
        return true;
      }
      if (this.compareId !== undefined) this.document = { kind: "reference", row, scroll: 0 };
      else this.original = !this.original;
      return true;
    }
    if (this.actions.sessionPreferences && (parsed === "P" || key === "shift+p")) {
      this.actions.preferences?.();
      return true;
    }
    if (key === "p") {
      if (this.canOpenPreferences(row)) this.actions.preferences!(row?.record.id, row?.original);
      else this.notice = row && row.record.status !== "unsent" ? "Submitted preferences · Press u for Usage" : "Preferences unavailable";
      return true;
    }
    if (key === "g") {
      this.notice = "Press m to run the original with a model";
      return true;
    }
    if (key === "f") {
      if (row && !row.original && row.record.candidate && this.actions.revise) {
        this.inspecting = true; this.reading = true; this.original = false;
        this.actions.revise(row.record.id);
      } else this.notice = "Select a request with a result and saved background to revise";
      return true;
    }
    if (this.inspecting && key === "e") {
      if (row && !row.original && row.record.candidate && this.actions.activate(row.record.id)) return false;
      this.notice = "Select an available result to edit";
      return true;
    }
    const page = this.reading || this.inspecting || this.retainedEarlier ? this.viewport : this.listCapacity ?? 1;
    const delta = key === "up" ? -1 : key === "down" ? 1 : key === "pageup" ? -page : key === "pagedown" ? page : 0;
    if (delta) {
      if (this.reading && this.selectionKey() === EDITOR_DRAFT) {
        this.scrollEditorDraft(Math.max(0, (this.renderedScrolls.get(EDITOR_DRAFT) ?? this.editorDraftScroll) + delta));
      } else if (row && (this.reading || this.inspecting || this.retainedEarlier)) {
        if (this.inspecting && this.compareId === undefined && !row.original && row.record.candidate && this.original) {
          const key = `${this.rowKey(row)}-reference`;
          const scrolls = this.position.scrolls ??= {};
          scrolls[key] = Math.max(0, (this.renderedScrolls.get(key) ?? scrolls[key] ?? 0) + delta);
          this.renderedScrolls.delete(key);
        } else this.scroll(row, delta);
      }
      else {
        this.navigationDirection = Math.sign(delta);
        const { rows, positions } = entries;
        const index = positions.get(this.selectionKey()) ?? -1;
        this.select(rows[Math.max(0, Math.min(rows.length - 1, index + delta))]);
      }
      return true;
    }
    if (key === "h" || key === "u") return true;
    // Main actions never leak to a different, previously applied result.
    if (["e", "c", "o", "s", "[", "]", "d", "z", "r", "?", "v"].includes(key ?? "")) {
      this.notice = key === "e" ? "Press i to edit the original, or Enter then e to edit the result"
        : "Action unavailable here · Inspect the selected request with Enter";
      return true;
    }
    return false;
  }
  private headerOptions(row: Row) {
    return { inline: !!this.inline(row), preferences: !!this.actions.preferences,
      taskPreview: !this.inspecting && !this.referenceOnly && !this.preferenceFocus && !this.retainedEarlier,
      inspecting: this.inspecting, referenceOnly: this.referenceOnly };
  }
  private originalHeight(row: Row, width: number): number {
    return this.content.originalHeight(row, width, this.headerOptions(row));
  }
  private paneHeader(row: Row, width: number): string[] {
    return this.content.paneHeader(this.withElapsed(row), width, this.headerOptions(row));
  }
  private pane(row: Row, width: number, height: number, active = true, previewDetails = false, showInline = true,
    origin?: { x: number; y: number }, animateRun?: AnimateRun, headingFocused?: boolean): string[] {
    const inline = showInline && this.inline(row);
    if (inline && (headingFocused === undefined || height >= 3)) {
      return renderInactivePreferences(inline, width, height, this.originalHeight(row, width) + Number(headingFocused !== undefined),
        (bounded) => this.pane(row, width, bounded, active, false, false, origin, undefined, headingFocused));
    }
    const key = this.rowKey(row);
    if (previewDetails) this.position.scrolls ??= {};
    const result = this.content.pane(this.withElapsed(row), width, height, {
      ...this.headerOptions(row), original: this.original,
      scroll: active ? this.position.scroll ?? 0 : this.position.scrolls?.[key] ?? 0,
      referenceScroll: this.position.scrolls?.[`${key}-reference`] ?? 0, animateRun, headingFocused,
    }, previewDetails);
    if (active) {
      for (const { reference, offset } of result.offsets) this.rememberRenderedScroll(`${key}${reference ? "-reference" : ""}`, offset);
      this.viewport = result.viewport;
    }
    if (origin && height > 0) this.registerReadingPane(result, origin, key, (scrollKey, offset, reference) => {
      (this.position.scrolls ??= {})[scrollKey] = offset;
      this.renderedScrolls.delete(scrollKey);
      if (active && !reference) this.position.scroll = offset;
    });
    return result.lines;
  }
  private scrollEditorDraft(offset: number): void {
    this.editorDraftScroll = offset;
    this.renderedScrolls.delete(EDITOR_DRAFT);
  }
  private editorDraftPane(text: string, width: number, height: number, origin: { x: number; y: number }): string[] {
    const result = this.content.editorDraftPane(text, width, height, this.editorDraftScroll, this.reading);
    this.viewport = result.viewport;
    this.rememberRenderedScroll(EDITOR_DRAFT, result.offsets[0]!.offset);
    this.registerReadingPane(result, origin, EDITOR_DRAFT, (_, offset) => this.scrollEditorDraft(offset));
    return result.lines;
  }
  private registerReadingPane(pane: TaskPane, origin: { x: number; y: number }, key: string,
    onScroll: (scrollKey: string, offset: number, reference: boolean) => void): void {
    for (const document of pane.documents) {
      const scrollKey = document.reference ? `${key}-reference` : key;
      let offset = document.offset;
      this.readingRegions.push({
        key: scrollKey, x: origin.x + document.x, y: origin.y + document.y, width: document.width, lines: document.lines,
        scroll: (delta) => {
          offset = Math.max(0, Math.min(document.maxOffset, offset + delta));
          onScroll(scrollKey, offset, document.reference);
        },
      });
    }
  }
  handleReadingMouse(event: TuiMouseEvent, copy: (text: string) => void) {
    return this.readingMouse.handle(event, copy);
  }
  clearReadingSelection(): void { this.readingMouse.clear(); }
  private renderDocument(width: number): string[] {
    const document = this.document!;
    const row = document.kind === "help" ? this.selected() : undefined;
    const latest = document.kind === "usage" ? this.actions.records().find(record => record.id === document.row.record.id) : undefined;
    if (latest && document.kind === "usage" && latest !== document.row.record) {
      document.row = { ...document.row, record: latest };
    }
    const result = renderTaskDocument(this.layout(width), document, {
      shortcutHelp: this.actions.shortcutHelp,
      row, storage: this.actions.historyStorage, notice: this.notice, noticeColor: this.noticeColor,
      inspecting: this.inspecting, reading: this.reading, retainedEarlier: this.retainedEarlier,
      compareId: this.compareId, inline: !!this.inline(row), preferences: this.canOpenPreferences(row),
      earlier: this.selectionKey() === EARLIER, audit: !!this.actions.auditPreferences,
      editorDraft: this.selectionKey() === EDITOR_DRAFT ? "selected" : this.actions.editorDraft?.() ? "available" : undefined,
      returnToQuick: this.actions.returnToQuick,
      sessionPreferences: this.actions.sessionPreferences,
      revise: !!this.actions.revise, deleteRecords: !!this.actions.deleteRecords, expansion: document.kind === "help" ? this.expansionHint?.() : undefined,
    }, this.theme, this.content);
    document.scroll = result.scroll;
    this.viewport = result.viewport;
    return result.lines;
  }
  private renderList(entries: TaskEntries, selected: Row | undefined, width: number, height: number,
    showRunMeta: boolean, showCursor: boolean): string[] {
    const { rows, positions } = entries;
    const selectionKey = this.selectionKey();
    const viewport = this.listViewport;
    const previousTop = entries.editorDraft && viewport?.topRowKey === EDITOR_DRAFT ? EDITOR_DRAFT : this.position.topRowKey;
    const rowHeight = (row: ListRow) => showRunMeta && typeof row !== "string" && !row.original ? 2 : 1;
    const hasGap = (index: number, row: ListRow) => showRunMeta && index > 0 && rows[index - 1] !== EARLIER
      && (typeof row === "string" || row.original);
    const { start, end } = selectionRange(rows.length, positions.get(selectionKey) ?? 0, height,
      positions.get(previousTop ?? "") ?? this.top, this.navigationDirection, {
        first: (index) => rowHeight(rows[index]!),
        next: (index) => rowHeight(rows[index]!) + Number(hasGap(index, rows[index]!)),
        preserveStart: !!previousTop && (!viewport ||
          viewport.selectionKey === selectionKey && viewport.height === height && viewport.showRunMeta === showRunMeta),
      });
    this.listCapacity = Math.max(1, end - start);
    this.top = start;
    const topRow = rows[start];
    const topRowKey = topRow && this.rowKey(topRow);
    this.listViewport = { selectionKey, height, showRunMeta, topRowKey };
    if (topRowKey !== EDITOR_DRAFT) this.position.topRowKey = topRowKey;
    return rows.slice(start, end).flatMap((row, offset) => {
      const gap = offset > 0 && hasGap(start + offset, row) ? [""] : [];
      if (row === EARLIER) return [...gap, this.earlierHeading(entries, width, showCursor)];
      if (row === EDITOR_DRAFT) return [...gap, this.renderEditorDraft(entries.editorDraft!.text, width, selectionKey === row, showCursor)];
      const active = row === selected;
      const elapsed = rowHeight(row) > 1 ? this.elapsedSeconds(row.record) : undefined;
      let cache = this.rowLines.get(row);
      if (!cache || cache.width !== width || cache.showRunMeta !== showRunMeta || cache.elapsed !== elapsed || cache.showCursor !== showCursor) {
        cache = { width, showRunMeta, elapsed, showCursor, variants: new Map() };
        this.rowLines.set(row, cache);
      }
      let lines = cache.variants.get(active);
      if (!lines) {
        lines = this.renderListRow(row, width, active, showRunMeta, showCursor, elapsed);
        cache.variants.set(active, lines);
      }
      return [...gap, ...lines];
    });
  }
  private renderListRow(row: Row, leftWidth: number, active: boolean, showRunMeta: boolean, showCursor: boolean,
    elapsedSeconds?: number): string[] {
    const { record } = row;
    const inset = record.archivedAt !== undefined ? "   " : " ";
    const marker = active && showCursor ? "›" : " ";
    const clip = (text: string, columns = leftWidth) => stripVTControlCharacters(truncateToWidth(text, columns, "…"));
    const primary = (text: string) => this.theme.fg("text", active ? this.theme.bold(text) : text);
    const cursor = (text: string) => active && text.startsWith("›")
      ? this.theme.fg("accent", this.theme.bold("›")) : primary(text.slice(0, 1));
    const highlight = (line: string) => active
      ? this.theme.bg("selectedBg", line + " ".repeat(Math.max(0, leftWidth - visibleWidth(line)))) : line;
    if (row.original) {
      const status = record.status === "unsent" ? `◦ Unsent ·${record.input.preferences?.length ? ` P:${record.input.preferences.length} ·` : ""}` : "▾";
      const prefix = `${marker}${inset}${status} `;
      const draft = sanitizeTerminalText(record.input.draft).replace(/\s+/g, " ").trim() || "Empty prompt";
      const room = Math.max(0, leftWidth - visibleWidth(prefix));
      const tail = record.status === "unsent" ? 0 : Math.floor(room / 2);
      const draftWidth = visibleWidth(draft);
      const excerpt = tail && draftWidth > room
        ? clip(draft, room - tail) + sliceByColumn(draft, draftWidth - tail, tail, true) : draft;
      const label = clip(prefix + excerpt);
      return [highlight(cursor(label) + primary(label.slice(1)))];
    }
    const lastChild = !row.records.some((other) => other.status !== "unsent" && other.id < record.id);
    const prefix = `${marker}${inset}${lastChild ? "└─" : "├─"} `;
    const badge = this.content.badge(record);
    const ambiguous = !showRunMeta && row.records.some(({ input }) => input.model.id === record.input.model.id && input.model.provider !== record.input.model.provider);
    const model = sanitizeTerminalText(record.input.model.id);
    const provider = ambiguous ? sanitizeTerminalText(` · ${record.input.model.provider}`) : "";
    const effort = record.input.thinkingLevel ? ` · ${record.input.thinkingLevel}` : "";
    const room = leftWidth - visibleWidth(prefix + badge) - 1;
    const showEffort = effort !== "" && visibleWidth(model + effort + provider) <= room;
    const identity = showEffort ? model + effort + provider : clip(model + provider, Math.max(1, room));
    const label = `${prefix}${identity}${" ".repeat(Math.max(1, leftWidth - visibleWidth(prefix + identity + badge)))}${badge}`;
    const clean = clip(label);
    const badgeAt = Math.min(clean.length, label.length - badge.length);
    const gutterEnd = Math.min(prefix.length, badgeAt);
    const status = clean.slice(badgeAt);
    const coloredStatus = status.startsWith("⚠ ") ? this.theme.fg("warning", "⚠ ") + this.theme.fg(this.content.color(record), status.slice(2))
      : this.theme.fg(this.content.color(record), status);
    const modelEnd = showEffort ? gutterEnd + model.length : badgeAt;
    const title = cursor(clean) + primary(clean.slice(1, 1 + inset.length))
      + this.content.muted(clean.slice(1 + inset.length, gutterEnd)) + primary(clean.slice(gutterEnd, modelEnd))
      + (showEffort ? this.content.muted(effort) + primary(clean.slice(modelEnd + effort.length, badgeAt)) : "")
      + (active && showRunMeta ? this.theme.bold(coloredStatus) : coloredStatus);
    if (!showRunMeta) return [highlight(title)];
    const continuation = ` ${inset}${lastChild ? " " : "│"}  `;
    const detail = `${record.input.model.provider}${elapsedSeconds !== undefined ? ` · ${elapsedSeconds}s` : ""}`;
    const clipped = clip(sanitizeTerminalText(detail), leftWidth - visibleWidth(continuation));
    return [highlight(title), highlight(this.content.muted(continuation) + this.theme.fg("muted", clipped))];
  }
  private renderEditorDraft(text: string, width: number, active: boolean, showCursor: boolean): string {
    const firstLine = text.trimStart().split(/\r?\n/, 1)[0]!;
    const excerpt = sanitizeTerminalText(firstLine).replace(/\s+/g, " ").trim();
    const marker = width < 4 ? "" : active && showCursor ? this.theme.fg("accent", this.theme.bold("›")) + " " : "  ";
    const label = width >= 25 ? " · In Pi editor" : width >= 18 ? " · Pi editor" : width >= 9 ? " · Pi" : "";
    const title = truncateToWidth(excerpt, width - visibleWidth(marker + label), "…");
    const line = marker + this.theme.fg("text", active ? this.theme.bold(title) : title) + this.content.muted(label);
    return active ? this.theme.bg("selectedBg", line + " ".repeat(width - visibleWidth(line))) : line;
  }
  private renderEmptyBody(width: number, height: number, showNewDraft: boolean, center = false): readonly string[] {
    const title = wrapTextWithAnsi("No current prompts.", width).map(line => this.theme.fg("text", line));
    const body = [...title];
    if (showNewDraft) {
      const action = this.theme.fg("accent", this.theme.bold("n") + (width >= 11 ? " New draft" : width >= 5 ? " New" : ""));
      if (center) {
        const guide = wrapTextWithAnsi("Refine a prompt or create a new draft.", width);
        if (height >= title.length + guide.length + 3) body.push("", ...guide.map(line => this.content.muted(line)), "");
      }
      if (height <= title.length) body.length = 0;
      body.push(action);
    }
    if (!center) return body;
    const top = Math.max(0, Math.floor((height - body.length) / 2));
    return [...Array<string>(top).fill(""), ...body.map(line =>
      " ".repeat(Math.max(0, Math.floor((width - visibleWidth(line)) / 2))) + line)];
  }
  private earlierHeading(entries: TaskEntries, width: number, showCursor: boolean): string {
    const symbol = this.earlierExpanded ? "▾" : "▸";
    const active = this.selectionKey() === EARLIER;
    const marker = active && showCursor ? this.theme.fg("accent", this.theme.bold("›")) : " ";
    const heading = this.content.muted(`${symbol} Earlier`);
    const count = this.content.muted(`${entries.earlierCount} prompt${entries.earlierCount === 1 ? "" : "s"}`);
    const pending = entries.earlierPending;
    const running = pending ? this.theme.fg("warning", `${pending} running / queued`) : "";
    const concise = pending ? this.theme.fg("warning", `${pending} active`) : "";
    const available = width - 2;
    const separator = this.content.muted(" · ");
    const label = fittingHints([heading, count, running].filter(Boolean), available, separator);
    const fit = pending && !label.includes(running) ? fittingHints([heading, concise, count], available, separator) : label;
    const clipped = truncateToWidth(fit.startsWith(heading) ? fit : heading, Math.max(1, available), "…");
    const line = truncateToWidth(`${marker} ${clipped}`, width, "…");
    return active ? this.theme.bg("selectedBg", line + " ".repeat(Math.max(0, width - visibleWidth(line)))) : line;
  }
  render(width: number, animateRun?: AnimateRun): string[] {
    this.readingRegions = [];
    return this.readingMouse.render(this.renderPanel(width, animateRun), this.readingRegions, this.theme);
  }
  private renderPanel(width: number, animateRun?: AnimateRun): string[] {
    if (width < 1) return [];
    const layout = this.layout(width);
    if (this.document) return this.renderDocument(width);
    if (this.deletion) {
      const title = this.theme.fg("warning", this.theme.bold(`Delete ${this.deletion.label}?`));
      const hints = confirmationKeyHints(["Esc", "Cancel"], ["y", "Delete"], layout.innerWidth, this.theme);
      const details = this.content.wrapped("Running requests will be stopped. Queued requests and saved Refine history will be removed.",
        Math.min(layout.innerWidth, 56));
      return panelConfirmation(layout, title, hints, details, (text) => this.theme.fg("borderMuted", text));
    }
    const tabs = workspaceTabs(layout, "Prompts", this.theme);
    const entries = this.entries();
    const { rows, prompts, runs, earlierCount, editorDraft } = entries;
    const selected = this.selected(entries);
    const editorDraftFocused = this.selectionKey() === EDITOR_DRAFT;
    const inline = this.inline(selected);
    this.actions.inlinePreferences?.setTarget(inline ? selected!.record.id : undefined, this.preferenceFocus);
    if (inline && this.preferenceFocus && selected) return renderTaskPreferences(selected, inline, layout, tabs, this.theme, this.content,
      (columns, rows) => this.pane(selected, columns, rows, true, false, false), this.canExpand() ? this.expansionHint?.() : undefined,
      this.actions.showOptimizerQuota?.());
    const other = this.comparedRow(selected, entries.source);
    const previewDetails = this.inspecting && !other && !!selected && !selected.original && !!selected.record.candidate;
    const passiveHints = !this.inspecting && !this.retainedEarlier && !this.referenceOnly;
    const earlierFocused = this.selectionKey() === EARLIER && earlierCount > 0;
    const action = editorDraftFocused ? "Continue draft"
      : earlierFocused ? this.earlierExpanded ? "Collapse" : "Expand" : this.canOptimize(selected) ? "Optimize" : "Inspect";
    const restored = selected?.record.input.contextUnavailable;
    const run = selected && !selected.original ? selected.record : undefined;
    const stop = run && pending(run);
    const actionWidth = layout.innerWidth;
    const back: KeyHint = ["Esc", !passiveHints ? "Back" : editorDraft
      ? (actionWidth >= 24 ? "Back to draft" : "Back") : this.actions.returnToQuick ? "Back" : "Close"];
    // Reading the original does not change the action target. Name the result
    // explicitly here, even when the selected result itself is off screen.
    const skill = run?.candidate && !this.referenceOnly ? this.actions.skillName?.(run) : undefined;
    const editorHint = other && run ? layout.innerWidth < 42 ? `#${run.id}` : `Accept #${run.id}`
      : this.inspecting && this.original && actionWidth >= 32 ? "Accept result"
      : "Accept";
    const editorAction: KeyHint = ["a", skill ? `${editorHint} + skill` : editorHint];
    const compact = (hints: KeyHint[]): KeyHint[] => hints.map(([key, label]) => [compactKey(key, true), label]);
    const hasPromptRows = !!editorDraft || prompts > 0 || (earlierCount > 0 && this.earlierExpanded);
    const split = hasPromptRows && !this.inspecting && !this.retainedEarlier && actionWidth >= 72 && (!editorDraft || layout.bodyHeight >= 2);
    const showEmpty = passiveHints && !editorDraft && !prompts && (split || !this.reading);
    const bodyRoom = layout.bodyHeight + Number(layout.footerHeight > 1);
    const newDraftInBody = showEmpty && !!this.actions.editOriginal && bodyRoom > Number(split) + Number(earlierCount > 0);
    const usageHint: KeyHint[] = selected && selected.record.status !== "unsent" ? [["u", "Usage"]] : [];
    let footer: string;
    if (passiveHints) {
      const primary: KeyHint[] = selected || earlierFocused || editorDraftFocused ? [["Enter", action]] : [];
      const newDraft: KeyHint = ["n", actionWidth >= 44 ? "New draft" : "New"];
      if (!editorDraft && (!selected || showEmpty) && !newDraftInBody && this.actions.editOriginal) primary.push(newDraft);
      if (stop) primary.unshift(["x", "Stop"]);
      if (run?.candidate) primary.push(editorAction);
      const preferences: KeyHint[] = !inline && (selected || this.actions.sessionPreferences) && this.canOpenPreferences(selected)
        ? [["p", "Preferences"]] : this.actions.sessionPreferences ? [["P", "Preferences"]] : [];
      const storage: KeyHint[] = this.actions.historyStorage ? [["b", "Storage"]] : [];
      const focus: KeyHint[] = inline ? [["Tab", "Preferences"], ["o", this.reading ? "Select".padEnd(13) : "Read original"]]
        : selected ? [["Tab", this.reading ? "Select" : "Read  "]] : [];
      const scrollLabel = actionWidth < 86 ? "Scroll" : run?.candidate ? "Scroll result" : "Scroll preview";
      const selectLabel = (actionWidth < 86 ? "Select" : "Select prompt").padEnd(scrollLabel.length);
      const arrows: KeyHint[] = selected || editorDraft && (rows.length > 1 || this.reading)
        ? [["↑↓", this.reading ? scrollLabel : selectLabel]] : [];
      const create: KeyHint[] = editorDraft && this.actions.editOriginal ? [newDraft] : [];
      const compactBack: KeyHint = actionWidth < 9 || stop && actionWidth < 36 || showEmpty && !newDraftInBody && actionWidth < 16
        ? ["Esc", ""] : back;
      const compactPrimary: KeyHint[] = showEmpty && !newDraftInBody && actionWidth < 16 && this.actions.editOriginal
        ? [["n", actionWidth < 11 ? "" : "New"], ...compact(primary.filter(([key]) => key !== "n"))]
        : compact(primary).map(([key, label]) => stop && actionWidth < 36 && key === "↵" ? [key, ""] : [key, label]);
      const draftFocus: KeyHint = ["Tab", this.reading ? "Select" : "Read"];
      const tabsHint: KeyHint = ["←→", "Tabs"];
      footer = editorDraftFocused && actionWidth < 54
        ? fittingKeyHints([["Esc", actionWidth >= 23 ? "Back" : ""],
          ["↵", actionWidth >= 40 ? action : actionWidth >= 14 ? "Continue" : ""], ["Tab", actionWidth >= 34 ? draftFocus[1] : ""],
          ...arrows, ...create, ["?", "Help"], tabsHint, ...preferences, ...storage], actionWidth, this.theme, hintSeparator(actionWidth < COMPACT_SEPARATOR_WIDTH))
        : passiveHeaderHints(
          [back, ...primary, ...(editorDraftFocused ? [draftFocus] : []), ...create, ["?", "Help"], ...focus, ...arrows, ...usageHint, ...preferences, ...storage, tabsHint],
          [compactBack, ...compactPrimary, ...create, ["?", actionWidth < 40 && compactPrimary.filter(([, label]) => label).length >= 2 ? "" : "Help"],
            ["←→", actionWidth < 34 ? "" : "Tabs"], ...focus, ...arrows, ...usageHint, ...preferences, ...storage], actionWidth, this.theme);
    } else {
      const primary: KeyHint[] = !selected ? [["n", "New"]] : [
        ...(!this.inspecting ? [["Enter", action] as const] : []),
        ["i", restored ? "Copy to current" : "Edit original"], ...(!this.inspecting ? [["n", "New"] as const] : []),
        ...(!restored ? [["m", "Run model"] as const] : []),
      ];
      if (this.canOpenPreferences(selected)) primary.splice(this.inspecting ? 0 : 1, 0, ["p", "Preferences"]);
      if (stop) primary.unshift(["x", "Stop"]);
      if (run?.candidate) primary.unshift(editorAction);
      if (selected && this.actions.deleteRecords) primary.push(["d", "Delete"]);
      const secondary: KeyHint[] = [];
      if (this.canExpand()) {
        const expansion = this.expansionHint?.();
        if (expansion) secondary.push(expansion);
      }
      if (run?.candidate && !this.inspecting && !restored && this.actions.revise) secondary.push(["f", "Revise"]);
      if (this.inspecting && selected && run?.candidate) {
        secondary.push(["e", "Edit result"], ...(!restored ? [["f", "Revise"] as const] : []));
      }
      const actions = actionWidth < COMPACT_HINT_WIDTH ? compact(primary) : primary;
      const readingAction: KeyHint[] = other
        ? [["Tab", actionWidth < 64 ? "Switch" : "Switch target"]]
        : previewDetails ? [["o", this.original ? "Result" : actionWidth < 60 ? "Ref" : "Reference"]] : [];
      const view: KeyHint[] = other
        ? [...readingAction, ...(!this.singlePane ? [["v", actionWidth < 60 ? "Copy view" : "Single pane"] as const] : []),
          ["o", "Reference"]]
        : [...readingAction, ...(this.inspecting && run?.candidate && selected!.records.some(record => record.id !== run.id && record.candidate)
          ? [["c", "Compare"] as const] : [])];
      const narrow = actionWidth < 34 && !!run?.candidate && this.inspecting;
      const compactInspect = !other && actionWidth < 48;
      const core: KeyHint[] = other
        ? [narrow ? ["Esc", ""] : back, editorAction, ...(narrow ? [["Tab", ""] as const] : view), ...usageHint]
        : narrow ? [["Esc", ""], editorAction, ...(previewDetails ? [["o", ""] as const] : [])]
        : [back, ...actions.slice(0, 1), ...view, ...(compactInspect ? [] : usageHint)];
      const help: KeyHint = ["?", actionWidth < 56 && this.inspecting ? "" : "Help"];
      const remaining = actions.filter(([key]) => !core.some(([shown]) => key === shown));
      const contextual = restored && this.inspecting ? remaining.filter(([key]) => key === "i") : [];
      const scroll: KeyHint[] = this.inspecting ? [["↑↓", previewDetails && this.original ? "Scroll reference" : "Scroll result"]] : [];
      if (other) secondary.unshift(["c", "Next comparison"]);
      footer = fittingKeyHints([...core, ...contextual, help, ...(compactInspect ? usageHint : []), ...scroll, ...secondary, ...remaining.filter((hint) => !contextual.includes(hint))],
        actionWidth, this.theme, hintSeparator(actionWidth < COMPACT_SEPARATOR_WIDTH));
    }
    const title = this.inspecting ? (other ? "Compare results" : "Prompt details") : "Refine";
    const feedback = this.notice ? this.theme.fg(this.noticeColor, sanitizeTerminalText(this.notice)) : "";
    const earlier = this.retainedEarlier ? this.content.muted(layout.innerWidth >= 40 ? "Earlier · kept open" : "Earlier")
      : this.inspecting && selected?.record.archivedAt !== undefined ? this.content.muted("Earlier") : "";
    const inspectionSubtitle = this.inspecting && run && !other
      ? truncateToWidth(this.theme.fg("text", sanitizeTerminalText(`#${run.id} · ${run.input.model.id}`)), layout.innerWidth, "…") : "";
    const separator = this.content.muted(" · ");
    const model = passiveHints && !this.notice && action === "Optimize" ? this.refineModelLabel(layout.innerWidth) : "";
    const preference = model && !inline && this.canChoosePreferences(selected)
      ? this.content.muted(this.content.preferenceSummary(selected!.record).replace(/\n/g, " ")) : "";
    const counts = prompts && (selected || editorDraftFocused) ? this.content.muted(`${prompts} prompt${prompts === 1 ? "" : "s"} · ${runs} run${runs === 1 ? "" : "s"}`) : "";
    const browseStatus = fittingHints([model, preference, counts].filter(Boolean), layout.innerWidth, separator);
    const identity = this.retainedEarlier && run ? this.theme.fg("text", `#${run.id} ${sanitizeTerminalText(run.input.model.id)}`) : "";
    const skillLabel = skill ? truncateToWidth(`Skill  ${sanitizeTerminalText(skill).replaceAll("\n", " ")}`, actionWidth, "…") : "";
    const status = this.referenceOnly ? this.content.muted("Read-only reference") : this.notice ? feedback
      : fittingHints([skillLabel, earlier, identity || (this.inspecting ? inspectionSubtitle : browseStatus)].filter(Boolean), layout.innerWidth, separator);
    const header = [this.content.heading(title), status];
    const banners: string[] = [];
    if (layout.headerHeight === 1 && (this.notice || skill || model || this.retainedEarlier)) {
      header[0] = truncateToWidth(status || feedback || model, layout.innerWidth, "…");
    } else if (!layout.headerHeight && (this.notice || this.retainedEarlier)) banners.push(status || feedback);
    if (passiveHints && !this.notice && model && !restored && this.actions.showOptimizerQuota?.()) {
      banners.push(this.content.optimizerQuotaHint(layout.innerWidth));
    }
    const visibleTabs = layout.headerHeight < 2 && (this.notice || skill || this.retainedEarlier || model) ? []
      : layout.innerWidth < 38 && (this.inspecting || this.retainedEarlier) ? [] : tabs;
    const chrome = panelHeader(layout, header, visibleTabs, this.referenceOnly ? "" : footer);
    const height = Math.max(1, chrome.layout.bodyHeight - banners.length);
    const leftWidth = split ? Math.min(layout.innerWidth >= 120 ? 48 : 36, Math.floor(layout.innerWidth / 3)) : layout.innerWidth;
    const rightWidth = split ? layout.innerWidth - leftWidth - 3 : layout.innerWidth;
    const showRunMeta = split && layout.innerWidth >= 100 && chrome.layout.bodyHeight >= 24;
    const listHeight = height - Number(split);
    const emptyRoom = Math.max(0, listHeight - Number(earlierCount > 0));
    const empty = showEmpty && rows.length ? this.renderEmptyBody(leftWidth, emptyRoom, newDraftInBody).slice(0, emptyRoom) : [];
    const list = !this.inspecting && !this.retainedEarlier && (split || !this.reading && !this.preferenceFocus)
      && rows.length && listHeight > empty.length
      ? [...empty, ...this.renderList(entries, selected, leftWidth, listHeight - empty.length, showRunMeta, !split)] : empty;
    let body: string[];
    const bodyOrigin = {
      x: chrome.layout.inset,
      y: chrome.layout.topSeparatorHeight + chrome.layout.headerHeight + chrome.layout.separatorHeight + banners.length,
    };
    const origin = (x = 0, y = 0) => ({ x: bodyOrigin.x + x, y: bodyOrigin.y + y });
    // Exactly one layout owns the horizontal split: list + summary, Enter
    // details (result + reference), or Compare. Never nest detail columns inside
    // an existing pane, or render an unused pane that clamps its scroll offset.
    if (this.retainedEarlier && !this.inspecting && selected) {
      body = this.pane(selected, layout.innerWidth, height, true, false, true, bodyOrigin, animateRun);
    } else if (previewDetails && selected) {
      body = this.pane(selected, layout.innerWidth, height, true, true, true, bodyOrigin);
    } else if (other && selected) {
      const [a, b] = selected.record.id < other.record.id ? [selected, other] : [other, selected];
      const active = (row: Row) => row === selected && !this.referenceOnly;
      const label = (row: Row, compact = false) => `${row === a ? "A" : "B"}${compact ? "" : " · "}#${row.record.id}`;
      const caption = (row: Row, columns: number, fill = true, compact = false) =>
        focusHeading(this.theme, columns, label(row, compact), active(row), { fill });
      const wide = layout.innerWidth >= 72;
      const half = Math.floor((layout.innerWidth - 3) / 2);
      const otherWidth = layout.innerWidth - half - 3;
      if (wide && !this.singlePane) {
        const rightWidth = otherWidth;
        const left = this.pane(a, half, height - 1, a === selected, false, true, origin(0, 1));
        const right = this.pane(b, rightWidth, height - 1, b === selected, false, true, origin(half + 3, 1));
        body = [caption(a, half) + this.content.muted(" │ ") + caption(b, rightWidth)];
        body.push(...Array.from({ length: height - 1 }, (_, i) => {
          const line = left[i] ?? "";
          return line + " ".repeat(Math.max(0, half - visibleWidth(line))) + this.content.muted(" │ ") + (right[i] ?? "");
        }));
      } else {
        const compact = visibleWidth(`› ${label(a)}   ${label(b)}`) + 2 > layout.innerWidth;
        const line = `${caption(a, layout.innerWidth, false, compact)} ${caption(b, layout.innerWidth, false, compact)}`;
        // Use the same wrap as the corresponding comparison column to retain its reading offset.
        const columns = wide ? selected === a ? half : otherWidth : layout.innerWidth;
        body = [line, ...this.pane(selected, columns, height - 1, true, false, true, origin(0, 1))];
      }
    } else {
      const reading = this.inspecting || this.reading || this.preferenceFocus;
      const showSummary = split || reading || !rows.length;
      const right = selected && showSummary
        ? this.pane(selected, rightWidth, height, true, false, true, split ? origin(leftWidth + 3) : reading ? bodyOrigin : undefined,
          animateRun, split ? this.reading && !this.referenceOnly : undefined)
        : editorDraft && editorDraftFocused && showSummary
          ? this.editorDraftPane(editorDraft.text, rightWidth, height, split ? origin(leftWidth + 3) : bodyOrigin)
          : showSummary && !split ? this.renderEmptyBody(rightWidth, height, newDraftInBody, !earlierCount) : [];
      const listHeading = split ? compactFocusHeading(this.theme, leftWidth, "Prompt list", !this.reading && !this.referenceOnly) : "";
      body = Array.from({ length: height }, (_, i) => {
        if (!split) return (showSummary ? right : list)[i] ?? "";
        const line = i === 0 ? listHeading : list[i - 1] ?? "";
        return line + " ".repeat(Math.max(0, leftWidth - visibleWidth(line))) + this.content.muted(" │ ") + (right[i] ?? "");
      });
    }
    return chrome.render([...banners, ...body], (text) => this.theme.fg("borderMuted", text));
  }
}
