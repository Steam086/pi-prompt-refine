import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { TaskDisplayRecord } from "./history.js";
import { fittingKeyHints, type KeyHint } from "./key-hints.js";
import { fittingHints } from "./panel-layout.js";
import { READING_WIDTH, sanitizeTerminalText } from "./presentation.js";
import { workspaceHeight, type PanelPlacement } from "./workspace-overlay.js";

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

export function isQuickRunning(record: TaskDisplayRecord): boolean {
  return record.status === "queued" || record.status === "generating";
}

export function quickRevisionPreview(record: TaskDisplayRecord): string | undefined {
  return isQuickRunning(record) ? record.input.revision?.previousCandidate : undefined;
}

function quickHints(record: TaskDisplayRecord, expanded: boolean, multiple: boolean): KeyHint[] {
  const hints: KeyHint[] = [];
  if (record.candidate) hints.push(["a", "Accept"], ["f", "Revise"]);
  if (expanded || record.candidate) hints.push(["v", expanded ? "Back" : "Expand"]);
  if (record.status === "unsent") hints.push(["Enter", "Start"]);
  if (isQuickRunning(record)) hints.push(["x", "Cancel"]);
  if (["cancelled", "error", "interrupted"].includes(record.status)) hints.push(["r", "Retry"]);
  hints.push(["Esc", expanded ? "Back" : "Close"], ["?", "Help"]);
  if (multiple) hints.push(["←→", "Switch"]);
  if (!expanded && !isQuickRunning(record)) hints.push(["m", "Model"]);
  if (!expanded && (record.candidate || record.status === "unsent")) hints.push(["p", "Preferences"]);
  if (!expanded) hints.push(["n", "New draft"]);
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

function quickFooter(hints: KeyHint[], width: number, noteCount: number, theme: Theme, focused: boolean): string {
  const essentials = hints.filter(([key]) => ["a", "Enter", "x", "r", "Esc", "?"].includes(key));
  const extras = hints.filter(([key]) => key === "f" || key === "v");
  const shown = new Set<KeyHint>();
  let room = width + 2;
  for (const hint of [...essentials, ...extras]) {
    const columns = visibleWidth(hint.join(" ")) + 2;
    if (columns > room) continue;
    shown.add(hint);
    room -= columns;
  }
  const notes = noteCount ? ` (${noteCount} ${noteCount === 1 ? "note" : "notes"})` : "";
  return hints.filter(hint => shown.has(hint)).map(([key, label]) =>
    theme.fg(key === "a" && focused ? "accent" : "muted", `${key} ${label}` +
      (key === "v" && visibleWidth(notes) <= room ? notes : ""))).join("  ");
}

function quickHeader(title: string, index: string, counts: string, changed: boolean, model: string, elapsed: number,
  width: number, theme: Theme): string {
  const muted = (text: string) => theme.fg("muted", text);
  const left = visibleWidth(title) <= width
    ? fittingHints([title, index && muted(index), counts && muted(counts)].filter(Boolean), width, muted(" · ")) : title;
  const editor = changed ? ["Editor changed", "Changed"].map(text => muted(` · ${text}`))
    .find(text => visibleWidth(left + text) <= width) ?? "" : "";
  const heading = left + editor;
  const time = `${elapsed}s`;
  const metadata = `${sanitizeTerminalText(model).replace(/\n/g, " ")} · ${time}`;
  const room = width - visibleWidth(heading);
  const right = [metadata, time].find(text => visibleWidth(text) + 2 <= room);
  return right ? heading + " ".repeat(room - visibleWidth(right)) + muted(right) : heading;
}

export class QuickReader {
  focused = true;
  expanded = false;
  help = false;
  question?: string;
  confirmationPreview = false;
  confirmationVisible = false;
  private anchors = new Map<string, { paragraph: number; line: number }>();
  private lines: { text: string; paragraph: number; line: number }[] = [];
  private view = 1;
  private offset = 0;
  private key = "";
  private wrapped?: { body: string; width: number };
  private locked?: { width: number; rows: number; height: number };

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

  render(width: number, rows: number, record: TaskDisplayRecord, index: string, multiple: boolean,
    changed: boolean, elapsed: number, theme: Theme, placement?: PanelPlacement) {
    const budget = Math.max(3, this.expanded ? workspaceHeight(rows, "dock") : Math.floor(rows * .3));
    const confirmationLimit = workspaceHeight(rows, placement);
    const frame = width >= 48 && budget >= 6;
    const inner = Math.max(1, width - (frame ? 4 : 0));
    const hints = quickHints(record, this.expanded, multiple);
    this.key = record.id + (this.help ? "-help" : "");
    const previous = quickRevisionPreview(record);
    const preferences = record.input.preferences?.length ?? 0;
    let body = previous ?? record.candidate?.text ?? (isQuickRunning(record) ? "Refining prompt…" :
      record.status === "unsent" ? record.input.draft : record.status === "error" ? `Request failed: ${record.error ?? "failed"}` :
      `Optimizer: ${record.input.model.id} · ${preferences} preference${preferences === 1 ? "" : "s"}`);
    if (this.expanded && record.candidate?.additional?.length) body += "\n\nResult notes · preview only\n" +
      record.candidate.additional.map(note => note.name + "\n" + (note.text ?? "Note unavailable for this run.")).join("\n\n");
    const wrapWidth = Math.min(READING_WIDTH, inner);
    if (this.help) body = quickHelp(hints, wrapWidth);
    if (this.question && !this.confirmationPreview) body = this.question;
    if (body !== this.wrapped?.body || wrapWidth !== this.wrapped.width) {
      this.lines = sanitizeTerminalText(body).split("\n").flatMap((p, paragraph) =>
        wrapTextWithAnsi(p, wrapWidth).map((text, line) => ({ text, paragraph, line })));
      this.wrapped = { body, width: wrapWidth };
    }
    const questionLines = this.question && this.confirmationPreview
      ? wrapTextWithAnsi(sanitizeTerminalText(this.question), wrapWidth) : [];
    const chrome = frame ? 5 : 2;
    let height = Math.min(budget, chrome + Math.max(1, Math.min(5, this.lines.length)));
    if (this.question) {
      const bodyHeight = placement === "dock" && this.confirmationPreview ? Math.min(5, this.lines.length) : this.lines.length;
      height = this.expanded ? confirmationLimit : Math.min(confirmationLimit, chrome + questionLines.length + bodyHeight);
    } else if (this.expanded) height = budget;
    else if (!this.help) {
      if (this.locked?.width === width && this.locked.rows === rows) height = this.locked.height;
      else if (record.candidate) this.locked = { width, rows, height };
    }
    this.view = Math.max(1, height - chrome - questionLines.length);
    const anchor = this.anchors.get(this.key);
    const start = anchor ? this.lines.findIndex(line => line.paragraph === anchor.paragraph) : 0;
    const end = anchor ? this.lines.findLastIndex(line => line.paragraph === anchor.paragraph) : 0;
    const anchoredLine = start < 0 ? this.lines.length : Math.min(end, start + (anchor?.line ?? 0));
    this.offset = this.question && this.confirmationPreview
      ? Math.max(0, this.lines.findIndex(line => line.text.trim().length > 0))
      : Math.max(0, Math.min(this.lines.length - this.view, anchoredLine));
    const overflow = this.lines.length > this.view;
    const status = this.question ? "Confirm" : this.help ? "Help" : theme.fg(
      record.status === "generated" ? "success" : record.status === "error" ? "error" : isQuickRunning(record) ? "accent" : "muted",
      previous !== undefined ? "Revising" : labels[record.status]);
    const title = theme.fg(this.focused && !frame ? "accent" : "text", theme.bold("Refine")) + " · " + status;
    const counts = overflow ? `Lines ${this.offset + 1}–${this.offset + this.view}/${this.lines.length}` : "";
    const header = quickHeader(title, index, counts, changed, record.input.model.id, elapsed, inner, theme);
    const border = (s: string) => theme.fg(this.focused ? "borderAccent" : "borderMuted", s);
    const line = (s: string) => {
      const fit = truncateToWidth(s, inner, "");
      return frame ? border("│") + " " + fit + " ".repeat(inner - visibleWidth(fit) + 1) + border("│") : fit;
    };
    const helpActions: KeyHint[] = overflow ? [["?", "Back"], ["↑↓", "Scroll"], ["Esc", "Back"]] : [["?", "Back"], ["Esc", "Back"]];
    const actionLine = this.question ? fittingKeyHints([["Esc", "Keep"], ["y", "Confirm"]], inner, theme, "  ") :
      this.help ? fittingKeyHints(helpActions, inner, theme, "  ", "secondary-compact") :
      quickFooter(hints, inner, this.expanded ? 0 : record.candidate?.additional?.length ?? 0, theme, this.focused);
    this.confirmationVisible = !!this.question && height >= chrome + questionLines.length + 1 &&
      (this.confirmationPreview ? this.lines.slice(this.offset, this.offset + this.view).some(line => line.text.trim().length > 0)
        : this.offset === 0 && this.lines.length <= this.view) && height <= confirmationLimit &&
      visibleWidth(actionLine) >= visibleWidth("Esc Keep  y Confirm");
    if (this.question && !this.confirmationVisible) {
      return ["Resize to confirm", "Esc Keep"].slice(0, confirmationLimit)
        .map(text => theme.fg("muted", truncateToWidth(text, width, "")));
    }
    return [...(frame ? [border("╭" + "─".repeat(width - 2) + "╮")] : []), line(header),
      ...(frame ? [line(theme.fg("borderMuted", "─".repeat(inner)))] : []),
      ...Array.from({length: this.view}, (_, i) => line(theme.fg("text", this.lines[this.offset + i]?.text ?? ""))),
      ...questionLines.map(text => line(theme.fg("text", text))),
      line(actionLine),
      ...(frame ? [border("╰" + "─".repeat(width - 2) + "╯")] : [])];
  }
}
