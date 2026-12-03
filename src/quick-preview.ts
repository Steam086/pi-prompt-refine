import { stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { TaskDisplayRecord } from "./history.js";
import { fittingKeyHints, formatBindingKey, type KeyHint } from "./key-hints.js";
import { fittingHints } from "./panel-layout.js";
import { READING_WIDTH, resultNoteLines, sanitizeTerminalText } from "./presentation.js";
import type { ResultNote } from "./revision-preferences.js";
import { workspaceHeight, type PanelPlacement } from "./workspace-overlay.js";
import { runSpinnerFrame, type AnimateRun } from "./ui/run-spinner.js";

export function quickTarget(records: readonly TaskDisplayRecord[], round: number | undefined, text: string,
  last?: number, remembered?: ReadonlyMap<number, number>, originalTask?: number) {
  const current = records.filter(r => round !== undefined && r.input.roundId === round && r.archivedAt === undefined && !r.input.contextUnavailable);
  if (!text.trim()) {
    const open = current.filter(r => r.acceptedAt === undefined && r.sentAt === undefined);
    return open.find(r => r.id === last) ?? open.findLast(r => r.status === "generated")
      ?? open.findLast(r => ["generating", "queued"].includes(r.status)) ?? open.at(-1);
  }
  const accepted = current.findLast(r => r.acceptedAt !== undefined && r.candidate?.text === text);
  if (accepted) return accepted;
  const matching = current.filter(r => r.input.draft === text);
  const task = matching.find(r => r.id === last)?.taskId ?? matching.at(-1)?.taskId;
  const runs = matching.filter(r => r.taskId === task);
  const selected = originalTask === undefined ? runs.find(r => r.id === last) : undefined;
  return selected ?? runs.find(r => r.id === remembered?.get(r.taskId)) ?? runs.findLast(r => r.acceptedAt !== undefined)
    ?? runs.findLast(r => r.candidate) ?? runs.at(-1);
}

const labels = { unsent: "Unsent", queued: "Queued", generating: "Refining", generated: "Ready",
  error: "Failed", cancelled: "Cancelled", interrupted: "Interrupted" };
export type QuickQuestion = { action: "replace" | "new"; text: string };

export function isQuickRunning(record: TaskDisplayRecord): boolean {
  return record.status === "queued" || record.status === "generating";
}

export function canChooseQuickModel(record: TaskDisplayRecord, expanded: boolean): boolean {
  return !expanded || isQuickRunning(record);
}

export function quickRevisionPreview(record: TaskDisplayRecord): string | undefined {
  return isQuickRunning(record) ? record.input.revision?.previousCandidate : undefined;
}

function quickHints(record: TaskDisplayRecord, expanded: boolean, multiple: boolean, hideKey?: string): KeyHint[] {
  const hints: KeyHint[] = [];
  const running = isQuickRunning(record);
  if (record.candidate) hints.push(["a", "Accept"], ["f", "Revise"]);
  if (!running && (expanded || record.candidate)) hints.push(["v", expanded ? "Back" : "Expand"]);
  if (record.status === "unsent") hints.push(["Enter", "Start"]);
  if (["cancelled", "error", "interrupted"].includes(record.status)) hints.push(["r", "Retry"]);
  hints.push(["Esc", running ? (record.input.revision ? "Cancel revision" : "Cancel") : expanded ? "Back" : "Close"], ["?", "Help"]);
  if (running && hideKey) hints.push([formatBindingKey(hideKey), "Hide · keep running"]);
  if (multiple) hints.push(["←→", "Switch"]);
  if (canChooseQuickModel(record, expanded)) hints.push(["m", "Model"]);
  if (!expanded && (record.candidate || record.status === "unsent")) hints.push(["p", "Preferences"]);
  if (!expanded && !running) hints.push(["n", "New draft"]);
  hints.push(["w", "Workspace"], ["↑↓", "Scroll · PgUp/PgDn Page · Home/End"]);
  return hints;
}

function quickHelp(hints: KeyHint[], width: number): string {
  const lines: string[] = [];
  for (const hint of hints) {
    const text = hint.join(" ");
    const last = lines.at(-1);
    const combined = `${last}  ·  ${text}`;
    if (last !== undefined && visibleWidth(combined) <= width) lines[lines.length - 1] = combined;
    else lines.push(text);
  }
  return lines.join("\n");
}

function quickFooter(hints: KeyHint[], width: number, noteCount: number, shownNotes: number, theme: Theme, focused: boolean): string {
  const remaining = noteCount - shownNotes;
  const badge = remaining > 0 ? `[${remaining}${shownNotes ? " more" : ""} ${remaining === 1 ? "note" : "notes"}]` : "";
  const priority = ["a", "Enter", "r", "Esc", "←→", "v", "?", "f"];
  if (!hints.some(([key]) => key === "←→")) priority.push("w");
  const shown = new Map<KeyHint, string>();
  let room = width + 2;
  for (const key of priority) {
    const hint = hints.find(([shortcut]) => shortcut === key);
    if (!hint) continue;
    const full = hint.join(" ");
    const text = key === "Esc" && hint[1] === "Cancel revision" && visibleWidth(full) + 2 > room ? "Esc Cancel" : full;
    const columns = visibleWidth(text) + 2;
    if (columns > room) continue;
    room -= columns;
    const expand = key === "v" && hint[1] === "Expand";
    const badgeWidth = badge && expand ? visibleWidth(badge) + 1 : 0;
    const showBadge = badgeWidth > 0 && badgeWidth <= room;
    if (showBadge) room -= badgeWidth;
    const color = key === "a" && focused ? "accent" : expand ? "text" : "muted";
    shown.set(hint, theme.fg(color, showBadge ? `${text} ${theme.bold(badge)}` : text));
  }
  return hints.map(hint => shown.get(hint)).filter(Boolean).join("  ");
}

function quickHeader(title: string, details: string[], changed: boolean, record: TaskDisplayRecord, elapsed: number,
  width: number, theme: Theme): string {
  const muted = (text: string) => theme.fg("muted", text);
  const left = visibleWidth(title) <= width
    ? fittingHints([title, ...details.filter(Boolean).map(muted)], width, muted(" · ")) : title;
  const editor = changed ? ["Editor changed", "Changed"].map(text => muted(` · ${text}`))
    .find(text => visibleWidth(left + text) <= width) ?? "" : "";
  const heading = left + editor;
  const time = `${elapsed}s`;
  const model = sanitizeTerminalText(record.input.model.id).replace(/\n/g, " ");
  const thinking = record.status === "unsent" ? undefined : record.input.thinkingLevel;
  const room = width - visibleWidth(heading);
  const right = [
    ...(thinking ? [`${model} · ${thinking} · ${time}`] : []),
    `${model} · ${time}`,
    time,
  ].find(text => visibleWidth(text) + 2 <= room);
  return right ? heading + " ".repeat(room - visibleWidth(right)) + muted(right) : heading;
}

function quickFrame(width: number, rows: number, theme: Theme, focused: boolean) {
  const compactBudget = Math.max(3, Math.floor(rows * .3));
  const framed = width >= 48 && compactBudget >= 6;
  const inner = Math.max(1, width - (framed ? 4 : 0));
  const title = theme.fg(focused ? "accent" : "muted", theme.bold(focused ? "● Refine" : "  Refine"));
  const border = (s: string) => theme.fg(focused ? "borderAccent" : "borderMuted", s);
  const line = (s: string) => {
    const fit = truncateToWidth(s, inner, "");
    return framed ? border("│") + " " + fit + " ".repeat(inner - visibleWidth(fit) + 1) + border("│") : fit;
  };
  return { compactBudget, framed, inner, title, line,
    top: framed ? [border("╭" + "─".repeat(width - 2) + "╮")] : [],
    bottom: framed ? [border("╰" + "─".repeat(width - 2) + "╯")] : [] };
}

export function renderEmptyQuick(width: number, rows: number, theme: Theme, focused: boolean): string[] {
  if (width < 1) return [];
  const { inner, title, line, top, bottom } = quickFrame(width, rows, theme, focused);
  const actions = fittingKeyHints([["Esc", "Close"], ["p", "Preferences"], ["w", "Workspace"]], inner, theme, "  ", "secondary-compact");
  return [...top, line(title), line(theme.fg(focused ? "text" : "muted", "No drafts to refine.")), line(actions), ...bottom];
}

const CONTINUATION_MARK = "…";

function continuationPrefix(text: string, width: number): string {
  return stripTerminalSequences(truncateToWidth(text, width - 1, "")).trimEnd();
}

function compactNotePreview(notes: readonly ResultNote[] | undefined, room: number, width: number, theme: Theme) {
  const lines: string[] = [];
  let shown = 0;
  const muted = (text: string) => theme.fg("muted", text);
  for (const note of notes ?? []) {
    const remaining = room - lines.length;
    if (remaining < 1) break;
    const text = sanitizeTerminalText(note.text ?? "");
    if (!text.trim()) continue;
    const name = sanitizeTerminalText(note.name).replaceAll("\n", " ").trim();
    const label = name.endsWith(":") ? name : `${name}:`;
    if (!text.includes("\n") && visibleWidth(`${label} ${text}`) <= width) {
      lines.push(muted(`${theme.bold(label)} ${text}`));
    } else {
      const headings = wrapTextWithAnsi(label, width);
      if (headings.length >= remaining) continue;
      const prose = wrapTextWithAnsi(text, width);
      if (headings.length + prose.length > remaining || [...headings, ...prose].some(line => visibleWidth(line) > width)) continue;
      lines.push(...headings.map(line => muted(theme.bold(line))), ...prose.map(muted));
    }
    shown++;
  }
  return { lines, shown };
}

export class QuickReader {
  focused = true;
  expanded = false;
  help = false;
  confirmationVisible = false;
  acceptVisible = false;
  private anchors = new Map<string, { paragraph: number; line: number }>();
  private lines: { text: string; paragraph: number; line: number; styled: boolean }[] = [];
  private view = 1;
  private offset = 0;
  private key = "";
  private wrapped?: { body: string | undefined; notes: readonly string[]; width: number; noteStart: number };
  private compactSize?: { width: number; rows: number; height: number; comparison?: true };

  constructor(private readonly previewNotes = true, private readonly shortcutHelp: readonly string[] = []) {}

  scroll(key: string) {
    const last = Math.max(0, this.lines.length - this.view);
    const step = Math.max(1, this.view - 1);
    const next = { up: this.offset - 1, down: this.offset + 1, pageUp: this.offset - step,
      pageDown: this.offset + step, home: 0, end: last }[key];
    if (next === undefined) return;
    this.offset = Math.max(0, Math.min(last, next));
    const line = this.lines[this.offset];
    if (line) this.anchors.set(this.key, { paragraph: line.paragraph, line: line.line });
  }

  private fitComparison(records: readonly TaskDisplayRecord[], wrapWidth: number, chrome: number, budget: number, theme: Theme): number | undefined {
    let height: number | undefined;
    for (const { status, candidate } of records) {
      if (status !== "generated" || !candidate) continue;
      let lines = 0;
      for (const paragraph of sanitizeTerminalText(candidate.text).split("\n")) {
        lines += wrapTextWithAnsi(paragraph, wrapWidth).length;
        if (chrome + lines >= budget) return budget;
      }
      const notes = this.previewNotes ? compactNotePreview(candidate.additional, budget - chrome - lines, wrapWidth, theme).lines.length : 0;
      height = Math.max(height ?? 0, chrome + Math.max(1, lines) + notes);
    }
    return height;
  }

  render(width: number, rows: number, record: TaskDisplayRecord, runPosition: { current: number; total: number } | undefined,
    changed: boolean, elapsed: number, theme: Theme, placement?: PanelPlacement,
    { question, hideKey, animateRun, comparison }: {
      question?: QuickQuestion; hideKey?: string; animateRun?: AnimateRun; comparison?: readonly TaskDisplayRecord[];
    } = {}) {
    if (this.compactSize && (this.compactSize.width !== width || this.compactSize.rows !== rows)) this.compactSize = undefined;
    const { compactBudget, framed, inner, title, line, top, bottom } = quickFrame(width, rows, theme, this.focused);
    const budget = this.expanded ? Math.max(3, workspaceHeight(rows, "dock")) : compactBudget;
    const confirmationLimit = workspaceHeight(rows, placement);
    const hints = quickHints(record, this.expanded, !!runPosition, hideKey);
    this.key = record.id + (this.help ? "-help" : "");
    const previous = quickRevisionPreview(record);
    const running = isQuickRunning(record);
    const replacing = question?.action === "replace";
    const preferences = record.input.preferences?.length ?? 0;
    const progress = running && !this.help && !question;
    let body = previous ?? record.candidate?.text ?? (running ? undefined :
      record.status === "unsent" ? record.input.draft : record.status === "error" ?
        (record.error === "timeout" ? "Model request timed out." : `Request failed: ${record.error ?? "failed"}`) :
      `Optimizer: ${record.input.model.id} · ${preferences} preference${preferences === 1 ? "" : "s"}`);
    const wrapWidth = Math.min(READING_WIDTH, inner);
    if (this.help) body = [quickHelp(hints, wrapWidth), ...this.shortcutHelp].join("\n");
    if (question && !replacing) body = question.text;
    const notes = this.expanded && !this.help && (!question || replacing) ? resultNoteLines(record.candidate?.additional, theme) : [];
    const wrapped = this.wrapped;
    if (!wrapped || body !== wrapped.body || wrapWidth !== wrapped.width || notes.length !== wrapped.notes.length ||
      notes.some((text, i) => text !== wrapped.notes[i])) {
      const plain = body === undefined ? [] : sanitizeTerminalText(body).split("\n");
      this.lines = [...plain, ...notes].flatMap((text, paragraph) =>
        wrapTextWithAnsi(text, wrapWidth).map((text, line) => ({ text, paragraph, line, styled: paragraph >= plain.length })));
      const noteStart = notes.length ? this.lines.findIndex(({ styled, text }) => styled && stripTerminalSequences(text).trim()) : -1;
      this.wrapped = { body, notes, width: wrapWidth, noteStart };
    }
    const questionLines = replacing ? wrapTextWithAnsi(question.text, wrapWidth) : [];
    const baseChrome = framed ? 5 : 2;
    const chrome = baseChrome + (progress ? 1 : 0);
    const compact = !question && !this.expanded && !this.help;
    if (compact && comparison && !this.compactSize?.comparison) {
      const height = this.fitComparison(comparison, wrapWidth, baseChrome, budget, theme);
      if (height !== undefined) this.compactSize = { width, rows, height: Math.max(height, this.compactSize?.height ?? 0), comparison: true };
    }
    const comparisonHeight = compact && this.compactSize?.comparison ? this.compactSize.height : undefined;
    const compactReady = compact && record.status === "generated" && !!record.candidate;
    const preview = compactReady && this.previewNotes
      ? compactNotePreview(record.candidate?.additional, (comparisonHeight ?? budget) - chrome - this.lines.length, wrapWidth, theme)
      : { lines: [], shown: 0 };
    let height = Math.min(budget, chrome + Math.max(progress ? 0 : 1, Math.min(5, this.lines.length)));
    if (question) {
      const bodyHeight = replacing ? Math.min(5, this.lines.length) : this.lines.length;
      height = this.expanded ? confirmationLimit : Math.min(confirmationLimit, chrome + questionLines.length + bodyHeight);
    } else if (this.expanded) height = budget;
    else if (comparisonHeight !== undefined) height = comparisonHeight;
    else if (compactReady) {
      height = Math.max(this.compactSize?.height ?? 0, Math.min(budget, chrome + this.lines.length + preview.lines.length));
      this.compactSize = { width, rows, height };
    } else if (compact && this.compactSize) {
      height = Math.max(this.compactSize.height, Math.min(height, chrome + (this.lines.length ? 1 : 0)));
    }
    const bodyRoom = height - chrome - questionLines.length - preview.lines.length;
    this.view = Math.max(progress ? 0 : 1, compact && !compactReady ? Math.min(5, bodyRoom) : bodyRoom);
    const anchor = this.anchors.get(this.key);
    const start = anchor ? this.lines.findIndex(line => line.paragraph === anchor.paragraph) : 0;
    const end = anchor ? this.lines.findLastIndex(line => line.paragraph === anchor.paragraph) : 0;
    const anchoredLine = start < 0 ? this.lines.length : Math.min(end, start + (anchor?.line ?? 0));
    const hasVisibleText = ({ text }: { text: string }) => stripTerminalSequences(text).trim().length > 0;
    this.offset = replacing
      ? Math.max(0, this.lines.findIndex(hasVisibleText))
      : Math.max(0, Math.min(this.lines.length - this.view, anchoredLine));
    const overflow = this.view > 0 && this.lines.length > this.view;
    const status = progress ? "" : question ? (replacing ? "Editor changed" : "New draft") : this.help ? "Help" : theme.fg(
      record.status === "generated" ? "success" : record.status === "error" ? "error" : "muted", labels[record.status]);
    const arrow = (key: string) => theme.fg("text", theme.bold(key));
    const navigation = runPosition && !this.help && !question
      ? ` · ${arrow("←")} ${theme.fg("muted", `Run ${runPosition.current}/${runPosition.total}`)} ${arrow("→")}` : "";
    const statusSuffix = status ? ` · ${status}` : "";
    const statusForFit = progress ? ` · ${labels.generated}` : statusSuffix;
    const showNavigation = navigation !== "" && visibleWidth(title + navigation + statusForFit) <= inner;
    const heading = title + (showNavigation ? navigation : "") + statusSuffix;
    const counts = overflow ? `Lines ${this.offset + 1}–${this.offset + this.view}/${this.lines.length}` : "";
    const notesBelow = !question && (this.wrapped?.noteStart ?? -1) >= this.offset + this.view;
    const header = quickHeader(heading, [notesBelow ? "Result notes below" : "", counts], changed && !replacing,
      record, elapsed, inner, theme);
    const helpActions: KeyHint[] = overflow ? [["?", "Back"], ["↑↓", "Scroll"], ["Esc", "Back"]] : [["?", "Back"], ["Esc", "Back"]];
    const confirmLabel = replacing ? "Replace" : "Confirm";
    const actionLine = question ? fittingKeyHints([["Esc", "Back"], ["y", confirmLabel]], inner, theme, "  ") :
      this.help ? fittingKeyHints(helpActions, inner, theme, "  ", "secondary-compact") :
      quickFooter(hints, inner, this.expanded ? 0 : record.candidate?.additional?.length ?? 0, preview.shown, theme, this.focused);
    const visible = this.lines.slice(this.offset, this.offset + this.view);
    const continues = compact && overflow && this.offset + this.view < this.lines.length;
    if (continues) {
      const last = visible[this.view - 1]!;
      visible[this.view - 1] = { ...last, text: continuationPrefix(last.text, wrapWidth) };
    }
    const excerptVisible = visible.some(hasVisibleText);
    this.acceptVisible = !question && !this.help && !!record.candidate && excerptVisible && inner >= visibleWidth("a Accept");
    this.confirmationVisible = !!question && height >= chrome + questionLines.length + 1 &&
      (replacing ? excerptVisible : this.offset === 0 && this.lines.length <= this.view) && height <= confirmationLimit &&
      visibleWidth(actionLine) >= visibleWidth(`Esc Back  y ${confirmLabel}`);
    if (question && !this.confirmationVisible) {
      return ["Resize to confirm", "Esc Back"].slice(0, confirmationLimit)
        .map(text => theme.fg("muted", truncateToWidth(text, width, "")));
    }
    const generating = progress && record.status === "generating";
    if (generating && width > 0) animateRun?.(record.id);
    const progressLine = generating ? `${runSpinnerFrame()} ${previous !== undefined ? "Revising" : labels.generating}` : labels.queued;
    return [...top, line(header),
      ...(framed ? [line(theme.fg("borderMuted", "─".repeat(inner)))] : []),
      ...(progress ? [line(theme.fg(generating ? "text" : "muted", progressLine))] : []),
      ...Array.from({ length: this.view }, (_, i) => {
        const wrappedLine = visible[i];
        const text = (wrappedLine?.text ?? "") + (continues && i === this.view - 1 ? CONTINUATION_MARK : "");
        return line(wrappedLine?.styled ? text + "\x1b[0m" : theme.fg(this.focused ? "text" : "muted", text));
      }),
      ...preview.lines.map(line),
      ...Array.from({ length: bodyRoom - this.view }, () => line("")),
      ...questionLines.map(text => line(theme.fg("text", text))),
      line(actionLine), ...bottom];
  }
}
