import { stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { TaskDisplayRecord } from "./history.js";
import { fittingKeyHints, formatBindingKey, formatKeyHint, type KeyHint } from "./key-hints.js";
import { fittingHints, panelHeader } from "./panel-layout.js";
import { READING_WIDTH, resultNoteLabel, resultNoteLines, sanitizeCopiedText, sanitizeTerminalText } from "./presentation.js";
import type { ResultNote } from "./revision-preferences.js";
import { quickDraftHeight, quickPanelHeight, workspaceFrame, workspaceHeight, workspaceLayout, type PanelPlacement } from "./workspace-overlay.js";
import { runSpinnerFrame, type AnimateRun } from "./ui/run-spinner.js";

export function quickTarget(records: readonly TaskDisplayRecord[], round: number | undefined, text: string,
  last?: number, remembered?: ReadonlyMap<number, number>, originalTask?: number) {
  if (!text.trim()) return undefined;
  const current = records.filter(r => round !== undefined && r.input.roundId === round && r.archivedAt === undefined && !r.input.contextUnavailable);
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
export const QUICK_NOTE_KEYS = ["1", "2", "3", "4"] as const;

export function isQuickRunning(record: TaskDisplayRecord): boolean {
  return record.status === "queued" || record.status === "generating";
}

export function canOpenQuickWorkspace(record: TaskDisplayRecord): boolean {
  return record.status !== "unsent";
}

export function quickRevisionPreview(record: TaskDisplayRecord): string | undefined {
  return isQuickRunning(record) ? record.input.revision?.previousCandidate : undefined;
}

function quickHints(record: TaskDisplayRecord, expanded: boolean, multiple: boolean, noteHint?: KeyHint, hideKey?: string): KeyHint[] {
  const hints: KeyHint[] = [];
  const running = isQuickRunning(record);
  if (record.candidate) hints.push(["a", "Accept"], ["f", "Revise"]);
  if (!running && (expanded || record.candidate)) hints.push(["v", expanded ? "Back" : "Expand"]);
  if (noteHint) hints.push(noteHint);
  if (record.status === "unsent") hints.push(["Enter", "Start"]);
  if (["cancelled", "error", "interrupted"].includes(record.status)) hints.push(["r", "Retry"]);
  hints.push(["Esc", running ? (record.input.revision ? "Cancel revision" : "Cancel") : expanded ? "Back" : "Close"]);
  if (running) {
    if (multiple) hints.push(["←→", "Switch"]);
    hints.push(["w", "Workspace"]);
  }
  hints.push(["?", "Help"]);
  if (running && hideKey) hints.push([formatBindingKey(hideKey), "Hide · keep running"]);
  if (!running && multiple) hints.push(["←→", "Switch"]);
  hints.push(["m", "Model"]);
  if (!expanded && (record.candidate || record.status === "unsent")) hints.push(["p", "Preferences"]);
  if (!expanded && !running) hints.push(["n", "New draft"]);
  if (!running && canOpenQuickWorkspace(record)) hints.push(["w", "Workspace"]);
  hints.push(["↑↓", "Scroll · PgUp/PgDn Page · Home/End"]);
  return hints;
}

const HINT_SEPARATOR = " · ";

function quickHelp(hints: KeyHint[], width: number): string {
  const lines: string[] = [];
  for (const hint of hints) {
    const text = hint.join(" ");
    const last = lines.at(-1);
    const combined = `${last}${HINT_SEPARATOR}${text}`;
    if (last !== undefined && visibleWidth(combined) <= width) lines[lines.length - 1] = combined;
    else lines.push(text);
  }
  return lines.join("\n");
}

function quickFooter(hints: KeyHint[], width: number, noteCount: number, shownNotes: number, theme: Theme,
  focused: boolean, running: boolean, noteKey?: string) {
  const remaining = noteCount - shownNotes;
  const badge = remaining > 0 ? `[${remaining}${shownNotes ? " more" : ""} ${remaining === 1 ? "note" : "notes"}]` : "";
  const priority = ["a", "Enter", "r", "Esc", "←→", ...(running ? ["w"] : []), "v", ...(noteKey ? [noteKey] : []), "m", "f", "?"];
  if (!running && !hints.some(([key]) => key === "←→")) priority.push("w");
  const shown = new Map<string, string>();
  let room = width + HINT_SEPARATOR.length;
  for (const key of priority) {
    const hint = hints.find(([shortcut]) => shortcut === key);
    if (!hint) continue;
    const labels = [hint[1]];
    if (key === "Esc" && hint[1] === "Cancel revision") labels.push("Cancel");
    if (key === "Esc" || (key === "w" && running)) labels.push("");
    const label = labels.find(text => visibleWidth(text ? `${key} ${text}` : key) + HINT_SEPARATOR.length <= room);
    if (label === undefined) continue;
    const expand = key === "v" && label === "Expand";
    const columns = visibleWidth(label ? `${key} ${label}` : key) + HINT_SEPARATOR.length;
    room -= columns;
    const badgeWidth = badge && expand ? visibleWidth(badge) + 1 : 0;
    const showBadge = badgeWidth > 0 && badgeWidth <= room;
    if (showBadge) room -= badgeWidth;
    const text = `${theme.bold(key)} ${label}`;
    shown.set(key, key === "a" && focused ? theme.fg("accent", text) : expand
      ? theme.fg("text", showBadge ? `${text} ${theme.bold(badge)}` : text) : formatKeyHint([key, label], theme));
  }
  return { text: hints.map(([key]) => shown.get(key)).filter(Boolean).join(theme.fg("muted", HINT_SEPARATOR)),
    acceptShown: shown.has("a") };
}

function submittedPreferenceSummary(record: TaskDisplayRecord, width: number): string {
  const { revision, preferences, revisionPreferences, contextUnavailable } = record.input;
  const selected = revision ? revisionPreferences : preferences;
  const label = revision ? "Revision preferences" : "Preferences";
  const fit = (...choices: string[]) => choices.find(text => visibleWidth(text) <= width) ?? "";
  if (contextUnavailable || (revision && selected === undefined)) return fit(`${label}: Not recorded`, "Prefs: Unknown");
  if (!selected?.length) return fit(`${label}: None`, "Prefs: None");
  const names = selected.map(({ name }) => sanitizeTerminalText(name).replace(/\s+/g, " ").trim());
  const full = `${label}: ${names.join(", ")}`;
  if (visibleWidth(full) <= width) return full;
  let prefix = `${label}: `;
  let summary = "";
  for (let i = 0; i < names.length - 1; i++) {
    prefix += (i ? ", " : "") + names[i]!;
    const line = `${prefix} · +${names.length - i - 1}`;
    if (visibleWidth(line) > width) break;
    summary = line;
  }
  return summary || fit(`${label}: ${names.length} selected`, `Prefs: ${names.length}`);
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

const CONTINUATION_MARK = "…";

function continuationPrefix(text: string, width: number): string {
  return stripTerminalSequences(truncateToWidth(text, width - 1, "")).trimEnd();
}

function compactNotePreview(notes: readonly ResultNote[] | undefined, room: number, width: number, theme: Theme) {
  const lines: string[] = [];
  let shown = 0;
  const muted = (text: string) => theme.fg("muted", text);
  for (const [index, note] of (notes ?? []).entries()) {
    const remaining = room - lines.length;
    if (remaining < 1) break;
    const text = sanitizeTerminalText(note.text ?? "");
    if (!text.trim()) continue;
    const name = resultNoteLabel(note, QUICK_NOTE_KEYS[index]);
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
  noteIndex?: number;
  noteText?: string;
  private anchors = new Map<string, { paragraph: number; line: number }>();
  private lines: { text: string; paragraph: number; line: number; styled: boolean }[] = [];
  private view = 1;
  private offset = 0;
  private key = "";
  private wrapped?: { body: string | undefined; notes: readonly string[]; width: number; noteStart: number };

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

  render(width: number, rows: number, record: TaskDisplayRecord, runPosition: { current: number; total: number } | undefined,
    changed: boolean, elapsed: number, theme: Theme, placement: PanelPlacement = "dock",
    { question, hideKey, animateRun, useDraftHeight }: {
      question?: QuickQuestion; hideKey?: string; animateRun?: AnimateRun; useDraftHeight?: boolean;
    } = {}) {
    const budget = this.expanded ? workspaceHeight(rows, "dock")
      : useDraftHeight ? quickDraftHeight(width, rows, placement) : quickPanelHeight(rows);
    const layout = workspaceLayout(width, rows, placement, budget);
    const { innerWidth: inner } = layout;
    // Reader metadata stays on the title row; there is no subtitle.
    const bodyHeight = layout.bodyHeight + Math.max(0, layout.headerHeight - 1);
    const resultNotes = record.status === "generated" ? record.candidate?.additional : undefined;
    const lastNoteKey = QUICK_NOTE_KEYS.slice(0, resultNotes?.length ?? 0).at(-1);
    const noteHint: KeyHint | undefined = !lastNoteKey ? undefined : lastNoteKey === "1" ? ["1", "View note"] : [`1–${lastNoteKey}`, "Notes"];
    const noteIndex = this.noteIndex;
    const replacing = question?.action === "replace";
    const note = noteIndex === undefined || this.help || (question && !replacing) ? undefined : resultNotes?.[noteIndex];
    const noteText = note?.text;
    const titleLabel = note && noteIndex !== undefined ? `Note ${QUICK_NOTE_KEYS[noteIndex]}` : "Refine";
    const title = theme.fg(this.focused ? "accent" : "muted", theme.bold(`${this.focused ? "● " : "  "}${titleLabel}`));
    const hints = quickHints(record, this.expanded, !!runPosition, noteHint, hideKey);
    this.key = record.id + (this.help ? "-help" : note ? `-note-${this.noteIndex}` : "");
    const previous = quickRevisionPreview(record);
    const running = isQuickRunning(record);
    const preferences = record.input.preferences?.length ?? 0;
    const progress = running && !this.help && !question;
    const progressInBody = progress && (previous === undefined || bodyHeight > 1);
    const generating = progress && record.status === "generating";
    const progressLine = generating ? `${runSpinnerFrame()} ${previous !== undefined ? "Revising" : labels.generating}` : labels.queued;
    const submitted = progress && bodyHeight > Number(progressInBody) + Number(previous !== undefined)
      ? submittedPreferenceSummary(record, inner) : "";
    let body = previous ?? record.candidate?.text ?? (running ? undefined :
      record.status === "unsent" ? record.input.draft : record.status === "error" ?
        (record.error === "timeout" ? "Model request timed out." : `Request failed: ${record.error ?? "failed"}`) :
      `Optimizer: ${record.input.model.id} · ${preferences} preference${preferences === 1 ? "" : "s"}`);
    const wrapWidth = Math.min(READING_WIDTH, inner);
    if (this.help) body = [quickHelp(hints, wrapWidth), ...(noteHint ? ["Inside a note: a Use as Draft · Enter Copy · Esc Back"] : []), ...this.shortcutHelp].join("\n");
    if (question && !replacing) body = question.text;
    if (note) body = noteText ?? "Note unavailable for this run.";
    const notes = this.expanded && !this.help && !note && (!question || replacing)
      ? resultNoteLines(resultNotes, theme, QUICK_NOTE_KEYS) : [];
    const wrapped = this.wrapped;
    if (!wrapped || body !== wrapped.body || wrapWidth !== wrapped.width || notes.length !== wrapped.notes.length ||
      notes.some((text, i) => text !== wrapped.notes[i])) {
      const plain = body === undefined ? [] : sanitizeTerminalText(body).split("\n");
      this.lines = [...plain, ...notes].flatMap((text, paragraph) =>
        wrapTextWithAnsi(text, wrapWidth).map((text, line) => ({ text, paragraph, line, styled: paragraph >= plain.length })));
      const noteStart = notes.length ? this.lines.findIndex(({ styled, text }) => styled && stripTerminalSequences(text).trim()) : -1;
      this.wrapped = { body, notes, width: wrapWidth, noteStart };
    }
    const questionLines = replacing ? wrapTextWithAnsi(sanitizeTerminalText(question.text), wrapWidth) : [];
    const compact = !question && !this.expanded && !this.help;
    const preview = compact && !note && this.previewNotes
      ? compactNotePreview(resultNotes, bodyHeight - this.lines.length, wrapWidth, theme)
      : { lines: [], shown: 0 };
    this.view = Math.max(0, bodyHeight - Number(progressInBody) - Number(!!submitted) - questionLines.length - preview.lines.length);
    const anchor = this.anchors.get(this.key);
    const start = anchor ? this.lines.findIndex(line => line.paragraph === anchor.paragraph) : 0;
    const end = anchor ? this.lines.findLastIndex(line => line.paragraph === anchor.paragraph) : 0;
    const anchoredLine = start < 0 ? this.lines.length : Math.min(end, start + (anchor?.line ?? 0));
    const hasVisibleText = ({ text }: { text: string }) => stripTerminalSequences(text).trim().length > 0;
    this.offset = replacing
      ? Math.max(0, this.lines.findIndex(hasVisibleText))
      : Math.max(0, Math.min(this.lines.length - this.view, anchoredLine));
    const overflow = this.view > 0 && this.lines.length > this.view;
    const status = note && !question ? "" : progress ? (progressInBody ? "" : progressLine) : question ? (replacing ? "Editor changed" : "New draft") : this.help ? "Help" : theme.fg(
      record.status === "generated" ? "success" : record.status === "error" ? "error" : "muted", labels[record.status]);
    const arrow = (key: string) => theme.fg("text", theme.bold(key));
    const navigation = runPosition && !this.help && !question && !note
      ? ` · ${arrow("←")} ${theme.fg("muted", `Run ${runPosition.current}/${runPosition.total}`)} ${arrow("→")}` : "";
    const statusSuffix = status ? ` · ${status}` : "";
    const statusForFit = progressInBody ? ` · ${labels.generated}` : statusSuffix;
    const showNavigation = navigation !== "" && visibleWidth(title + navigation + statusForFit) <= inner;
    const heading = title + (showNavigation ? navigation : "") + statusSuffix;
    const counts = overflow ? `Lines ${this.offset + 1}–${this.offset + this.view}/${this.lines.length}` : "";
    const notesBelow = !question && (this.wrapped?.noteStart ?? -1) >= this.offset + this.view;
    const noteName = note ? truncateToWidth(resultNoteLabel(note), Math.max(0, inner - visibleWidth(heading) - HINT_SEPARATOR.length), "…") : "";
    const header = quickHeader(heading, [noteName, notesBelow ? "Result notes below" : "", counts], changed && !replacing && !note,
      record, elapsed, inner, theme);
    const helpActions: KeyHint[] = [["Esc", "Back"], ...(overflow ? [["↑↓", "Scroll"] as const] : [])];
    const confirmationActions = fittingKeyHints([["Esc", "Back"], ["y", replacing ? "Replace" : "Confirm"]], Infinity, theme);
    const footer = quickFooter(hints, inner, this.expanded ? 0 : resultNotes?.length ?? 0,
      preview.shown, theme, this.focused, running, noteHint?.[0]);
    const visible = this.lines.slice(this.offset, this.offset + this.view);
    const continues = compact && overflow && this.offset + this.view < this.lines.length;
    if (continues) {
      const last = visible[this.view - 1]!;
      visible[this.view - 1] = { ...last, text: continuationPrefix(last.text, wrapWidth) };
    }
    const excerptVisible = visible.some(hasVisibleText);
    const actionable = !question && !this.help && excerptVisible && layout.footerHeight > 0;
    const draftLabel = inner >= visibleWidth("a Use as Draft Esc") ? "Use as Draft" : "Draft";
    const useAsDraft = theme.fg(this.focused ? "accent" : "muted", `${theme.bold("a")} ${draftLabel}`);
    const noteCopy = formatKeyHint(["Enter", "Copy"], theme);
    const fullBack = formatKeyHint(["Esc", "Back"], theme);
    const primaryWidth = visibleWidth(noteText ? useAsDraft + HINT_SEPARATOR + fullBack : fullBack);
    const compactFitsCopy = !!noteText && visibleWidth(`${useAsDraft} Esc ${noteCopy}`) <= inner;
    const compactFooter = primaryWidth > inner ||
      (compactFitsCopy && primaryWidth + visibleWidth(HINT_SEPARATOR + noteCopy) > inner);
    const noteBack = compactFooter ? formatKeyHint(["Esc", ""], theme) : fullBack;
    const noteSeparator = compactFooter ? " " : HINT_SEPARATOR;
    const draftShown = actionable && !!noteText && visibleWidth(useAsDraft + noteSeparator + noteBack) <= inner;
    this.acceptVisible = note ? draftShown : actionable && !!record.candidate && footer.acceptShown;
    this.noteText = draftShown ? sanitizeCopiedText(noteText) : undefined;
    const noteFooter = note ? fittingHints([
      ...(draftShown ? [useAsDraft] : []),
      noteBack,
      ...(draftShown ? [noteCopy] : []),
      ...(noteHint ? [formatKeyHint(noteHint, theme)] : []),
      ...(overflow ? [formatKeyHint(["↑↓", "Scroll"], theme)] : []),
    ], inner, theme.fg("muted", noteSeparator)) : "";
    this.confirmationVisible = !!question && this.view > 0 && layout.footerHeight > 0 &&
      (replacing ? excerptVisible : this.offset === 0 && this.lines.length <= this.view) && visibleWidth(confirmationActions) <= inner;
    const resizeToConfirm = question && !this.confirmationVisible;
    const actionLine = resizeToConfirm ? fittingKeyHints([["Esc", inner >= 8 ? "Back" : ""]], inner, theme) :
      question ? confirmationActions : this.help ? fittingKeyHints(helpActions, inner, theme) : note ? noteFooter : footer.text;
    // Reserve the footer row even when the terminal is too narrow for any hint.
    const chrome = panelHeader(layout, [header], [], actionLine || " ");
    if (generating && width > 0 && this.focused && (progressInBody || layout.headerHeight)) animateRun?.(record.id);
    const display = resizeToConfirm ? [theme.fg("muted", "Resize to confirm")] : [
      ...(progressInBody ? [theme.fg(generating ? "text" : "muted", progressLine)] : []),
      ...(submitted ? [theme.fg("muted", submitted)] : []),
      ...visible.map(({ text, styled }, index) => {
        const line = text + (continues && index === this.view - 1 ? CONTINUATION_MARK : "");
        return styled ? line + "\x1b[0m" : theme.fg(note && !noteText ? "warning" : this.focused ? "text" : "muted", line);
      }),
      ...preview.lines,
      ...(replacing ? Array<string>(this.view - visible.length).fill("") : []),
      ...questionLines.map(text => theme.fg("text", text)),
    ];
    return workspaceFrame(width, rows, chrome.render(display, line => theme.fg("borderMuted", line)), theme, placement, this.focused, budget);
  }
}
