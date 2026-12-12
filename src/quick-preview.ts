import { ScrollView, stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { TaskDisplayRecord } from "./history.js";
import { COMPACT_HINT_WIDTH, compactKey, fittingKeyHints, formatBindingKey, formatKeyHint, keyHelpSections, orderKeyHints, type KeyHint } from "./key-hints.js";
import { fittingHints, panelHeader } from "./panel-layout.js";
import { READING_WIDTH, resultNoteLabel, runLabels, runStatus, sanitizeTerminalText } from "./presentation.js";
import type { ResultNote } from "./revision-preferences.js";
import { quickDraftHeight, quickPanelHeight, workspaceFrame, workspaceHeight, workspaceLayout, type PanelPlacement } from "./workspace-overlay.js";
import { runSpinnerFrame, type AnimateRun } from "./ui/run-spinner.js";
import { skillEntry } from "./ui/skill-picker.js";

export function quickTarget(records: readonly TaskDisplayRecord[], round: number | undefined, text: string,
  last?: number, remembered?: ReadonlyMap<number, number>, originalTask?: number, acceptedEditorRecord?: number) {
  if (!text.trim()) return undefined;
  const current = records.filter(r => round !== undefined && r.input.roundId === round && r.archivedAt === undefined && !r.input.contextUnavailable);
  const accepted = current.find(r => r.id === acceptedEditorRecord) ??
    current.findLast(r => r.acceptedAt !== undefined && r.candidate?.text === text);
  if (accepted) return accepted;
  const matching = current.filter(r => r.input.draft === text);
  const task = matching.find(r => r.id === last)?.taskId ?? matching.at(-1)?.taskId;
  const runs = matching.filter(r => r.taskId === task);
  const selected = originalTask === undefined ? runs.find(r => r.id === last) : undefined;
  return selected ?? runs.find(r => r.id === remembered?.get(r.taskId)) ?? runs.findLast(r => r.acceptedAt !== undefined)
    ?? runs.findLast(r => r.candidate) ?? runs.at(-1);
}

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

const MISSING_NOTE = "Note unavailable for this run.";

function quickHints(record: TaskDisplayRecord, expanded: boolean, hasSkill: boolean, runHint?: KeyHint, noteHint?: KeyHint, hideKey?: string): KeyHint[] {
  const hints: KeyHint[] = [];
  const running = isQuickRunning(record);
  if (record.candidate) hints.push(["a", hasSkill ? "Accept + skill" : "Accept result"], ["f", "Revise"]);
  if (!running && (expanded || record.candidate)) hints.push(["v", expanded ? "Collapse" : "Expand"]);
  if (noteHint) hints.push(noteHint);
  if (record.status === "unsent") hints.push(["Enter", "Start"]);
  if (["cancelled", "error", "interrupted"].includes(record.status)) hints.push(["Enter", "Retry"]);
  hints.push(["Esc", running ? "Hide" : expanded ? "Collapse" : "Close"]);
  if (running) {
    hints.push(["x", "Stop"]);
    if (runHint) hints.push(runHint);
    hints.push(["w", "Workspace"]);
  }
  hints.push(["?", "Help"]);
  if (running && hideKey) hints.push([formatBindingKey(hideKey), "Hide · keep running"]);
  if (!running && runHint) hints.push(runHint);
  hints.push(["m", "Model"]);
  if (!expanded && (record.candidate || record.status === "unsent")) hints.push(["p", "Preferences"]);
  if (!expanded && !running) hints.push(["n", "New draft"]);
  if (!running && canOpenQuickWorkspace(record)) hints.push(["w", "Workspace"]);
  return hints;
}

const HINT_SEPARATOR = " · ";

function quickHelp(hints: KeyHint[], notes: boolean, shortcuts: readonly string[], width: number, theme: Theme): WrappedDocument {
  const actions = hints.filter(([key]) => !["Esc", "?", "Tab", "←→"].includes(key));
  const reading: KeyHint[] = [
    ...hints.filter(([key]) => key === "←→"),
    ...(notes ? [["Tab/Shift+Tab", "Move between result and notes"] as const] : []),
    ["↑↓", "Scroll"], ["PgUp/PgDn", "Page"], ["Home/End", "First or last line"],
  ];
  const lines = keyHelpSections([
    { title: "Actions", hints: actions },
    { title: "Reading", hints: reading },
  ], width, theme);
  if (shortcuts.length) lines.push("", ...shortcuts.flatMap(line =>
    wrapTextWithAnsi(sanitizeTerminalText(line), width).map(text => theme.fg("muted", text))));
  const indices = lines.map((_, i) => i);
  return { body: undefined, width, lines: lines.map(text => ({ text })), paragraphs: indices, starts: indices };
}

function quickFooter(hints: KeyHint[], width: number, theme: Theme, focused: boolean,
  { running, result, note, hasSkill, noteKey, runHint }: { running: boolean; hasSkill: boolean; result: boolean; note: boolean; noteKey?: string; runHint?: KeyHint }) {
  const digits = noteKey ? [noteKey] : [];
  const retry = hints.some(([key, label]) => key === "Enter" && label === "Retry");
  const priority = note ? ["a", "v", "?", "Enter", "↑↓", "s", ...digits, "Tab", "←→", "Esc"]
    : result ? ["a", "Esc", "←→", "?", "↑↓", "s", ...digits, "v", "f", "Tab", "m", ...(!runHint ? ["w"] : [])]
      : ["Enter", "x", "Esc", ...(retry ? ["?"] : []), "←→", ...(running ? ["w"] : []), "s", "v", "m", "?", "w", "↑↓"];
  const backKey = note ? "v" : "Esc";
  const backAlias = note ? "Esc" : "v";
  const backLabel = hints.find(([key]) => key === backKey)?.[1];
  const sharedBack = backLabel && hints.some(([key, label]) => key === backAlias && label === backLabel);
  const shown = new Map<string, string>();
  let labeledBack = false;
  let room = width + HINT_SEPARATOR.length;
  for (const key of priority) {
    const hint = hints.find(([shortcut]) => shortcut === key);
    if (!hint || shown.has(key) || (sharedBack && key === backAlias)) continue;
    const displayKey = compactKey(key, retry && width < COMPACT_HINT_WIDTH);
    const labels = [hint[1]];
    if (key === "?") labels.push("");
    if (key === "a") {
      if (hasSkill) labels.push(note ? "+skill +note" : "+skill");
      else labels.push(...(note ? ["Accept + note", "+note"] : ["Accept", ""]));
    }
    if (key === noteKey) labels.push("View");
    if (key === "Esc" || (key === "v" && note) || (key === "w" && running) || key === "↑↓" || (key === "←→" && result)) labels.push("");
    let reserve = 0;
    if (key === "a") {
      const back = `${backKey} ${backLabel}`;
      const shortAccept = hasSkill ? (note ? "a +skill +note" : "a +skill") : note ? "a +note" : "a Accept";
      const split = HINT_SEPARATOR.length;
      const fullBack = visibleWidth(shortAccept + HINT_SEPARATOR + back) <= width;
      reserve = fullBack ? split + visibleWidth(back) : note ? split + 1 : width >= 7 ? split + 3 : 0;
      const arrows = runHint?.join(" ");
      if (!note && arrows && visibleWidth(`${shortAccept} · ${back} · ${arrows}`) <= width) {
        reserve += split + visibleWidth(arrows);
      }
      const help = split + visibleWidth("? Help");
      if (!note && visibleWidth(shortAccept) + reserve + help <= width) reserve += help;
    }
    const label = labels.find(text => visibleWidth(text ? `${displayKey} ${text}` : displayKey) + HINT_SEPARATOR.length <= room - reserve);
    if (label === undefined) continue;
    room -= visibleWidth(label ? `${displayKey} ${label}` : displayKey) + HINT_SEPARATOR.length;
    if (key === backKey) labeledBack = !!label;
    const text = label ? `${theme.bold(key)} ${label}` : theme.bold(key);
    shown.set(key, key === "a" && focused ? theme.fg("accent", text) : key === "v" && label === "Expand"
      ? theme.fg("text", text) : formatKeyHint([displayKey, label], theme));
  }
  if (sharedBack && labeledBack && room >= backAlias.length + 1) {
    shown.set(backKey, formatKeyHint(["v/Esc", backLabel], theme));
  }
  return { text: orderKeyHints(hints.map(([key]) => key).filter((key) => shown.has(key)),
    (key) => key === backKey ? "Esc" : key, (key) => key === "a" ? "primary" : undefined).map((key) => shown.get(key)).join(theme.fg("muted", HINT_SEPARATOR)),
    acceptShown: shown.has("a"), copyShown: note && shown.has("Enter") };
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
  width: number, theme: Theme, modelName?: string): string {
  const muted = (text: string) => theme.fg("muted", text);
  const left = visibleWidth(title) <= width
    ? fittingHints([title, ...details.filter(Boolean).map(muted)], width, muted(" · ")) : title;
  const editor = changed ? ["Editor changed", "Changed"].map(text => muted(` · ${text}`))
    .find(text => visibleWidth(left + text) <= width) ?? "" : "";
  const heading = left + editor;
  const time = `${elapsed}s`;
  const id = sanitizeTerminalText(record.input.model.id).replace(/\n/g, " ");
  const name = modelName && sanitizeTerminalText(modelName).replace(/\n/g, " ");
  const models = name && name !== id ? [name, id] : [id];
  const thinking = record.status === "unsent" ? undefined : record.input.thinkingLevel;
  const room = width - visibleWidth(heading);
  const right = [
    ...(thinking ? models.map(model => `${model} · ${thinking} · ${time}`) : []),
    ...models.map(model => `${model} · ${time}`),
    time,
  ].find(text => visibleWidth(text) + 2 <= room);
  return right ? heading + " ".repeat(room - visibleWidth(right)) + muted(right) : heading;
}

function quickNoteHeading(note: ResultNote, number: number): string {
  const title = resultNoteLabel(note);
  const key = QUICK_NOTE_KEYS[number - 1];
  if (key) return `[${key}] ${title || "Note"}`;
  return title ? `${number} · ${title}` : `Note ${number}`;
}

type ReadingPosition = { paragraph: number; line: number };
type DocumentLine = { text: string; kind?: "section" | "warning"; boldPrefix?: number };
type WrappedDocument = { body: string | undefined; width: number; lines: DocumentLine[]; paragraphs: number[];
  starts: number[]; notes?: readonly ResultNote[]; notesAt?: number };
const redrawByHost = () => {};

function wrapDocument(body: string | undefined, width: number, notes?: readonly ResultNote[]): WrappedDocument {
  const lines: DocumentLine[] = [];
  const paragraphs: number[] = [];
  const starts: number[] = [];
  const append = (source: string, kind?: DocumentLine["kind"]) => {
    for (const text of sanitizeTerminalText(source).split("\n")) {
      const paragraph = starts.length;
      starts.push(lines.length);
      for (const line of wrapTextWithAnsi(text, width)) {
        lines.push({ text: line, kind });
        paragraphs.push(paragraph);
      }
    }
  };
  // Show prompt source literally, including Markdown fences and blank lines.
  if (body !== undefined) append(body);
  let notesAt: number | undefined;
  if (notes?.length) {
    append("");
    notesAt = lines.length;
    append("Result notes", "section");
    for (const [index, note] of notes.entries()) {
      if (index) append("");
      const first = lines.length;
      append(quickNoteHeading(note, index + 1));
      const key = QUICK_NOTE_KEYS[index];
      if (key) lines[first]!.boldPrefix = `[${key}]`.length;
      if (note.text?.trim()) append(note.text);
      else append(MISSING_NOTE, "warning");
    }
  }
  return { body, width, lines, paragraphs, starts, notes, notesAt };
}

function documentHeading(title: string, range: string, width: number, theme: Theme, focusedNote: boolean): string {
  const columns = width - (range ? visibleWidth(range) + 2 : 0);
  const left = stripTerminalSequences(truncateToWidth(focusedNote ? `› ${title}` : title, Math.max(0, columns), "…"));
  const heading = theme.fg(focusedNote ? "accent" : "text", theme.bold(left));
  if (!range) return heading;
  return heading + " ".repeat(Math.max(0, width - visibleWidth(left) - visibleWidth(range))) +
    theme.fg("muted", truncateToWidth(range, width, ""));
}

export class QuickReader {
  focused = true;
  expanded = false;
  help = false;
  confirmationVisible = false;
  acceptVisible = false;
  copyVisible = false;
  noteIndex?: number;
  private anchors = new Map<string, ReadingPosition>();
  private wrapped = new Map<string, WrappedDocument>();
  private cachedRun?: number;
  private current?: { key: string; document: WrappedDocument };
  // The dock also runs in Pi's regular mode, where ScrollView doesn't clip
  // by itself. Use its offsets and layout, then compose the slice into the frame.
  private scrollView = new ScrollView({ render: () => [], invalidate() {} });

  constructor(private readonly inlineNotes = true, private readonly shortcutHelp: readonly string[] = []) {}

  scroll(key: string) {
    if (!this.current || !this.scrollView.viewportHeight) return;
    const step = Math.max(1, this.scrollView.viewportHeight - 1);
    switch (key) {
      case "up": this.scrollView.scrollBy(-1); break;
      case "down": this.scrollView.scrollBy(1); break;
      case "pageUp": this.scrollView.scrollBy(-step); break;
      case "pageDown": this.scrollView.scrollBy(step); break;
      case "home": this.scrollView.scrollToStart(); break;
      case "end": this.scrollView.scrollToEnd(); break;
      default: return;
    }
    const { key: id, document: { paragraphs, starts } } = this.current;
    const offset = this.scrollView.scrollTop;
    const paragraph = paragraphs[offset];
    if (paragraph !== undefined) this.anchors.set(id, { paragraph, line: offset - starts[paragraph]! });
  }

  render(width: number, rows: number, record: TaskDisplayRecord, runPosition: { current: number; total: number } | undefined,
    changed: boolean, elapsed: number, theme: Theme, placement: PanelPlacement = "dock",
    { question, hideKey, animateRun, draftBodyRows, skill, modelName, inEditor }: {
      question?: QuickQuestion; hideKey?: string; animateRun?: AnimateRun; draftBodyRows?: number;
      skill?: { name?: string }; modelName?: string; inEditor?: boolean;
    } = {}) {
    const budget = this.expanded ? workspaceHeight(rows, "dock")
      : draftBodyRows !== undefined ? quickDraftHeight(width, rows, placement, draftBodyRows) : quickPanelHeight(rows);
    const layout = workspaceLayout(width, rows, placement, budget);
    const { innerWidth: inner } = layout;
    const bodyHeight = layout.bodyHeight + Math.max(0, layout.headerHeight - 1);
    const wrapWidth = Math.min(READING_WIDTH, inner);
    const result = record.status === "generated" && !!record.candidate;
    const notes = result ? record.candidate?.additional ?? [] : [];
    const lastNoteKey = QUICK_NOTE_KEYS.slice(0, notes.length).at(-1);
    const noteHint: KeyHint | undefined = lastNoteKey ? [lastNoteKey === "1" ? "1" : `1–${lastNoteKey}`, "View note"] : undefined;
    const selectedNote = this.noteIndex === undefined ? undefined : notes[this.noteIndex];
    const replacing = question?.action === "replace";
    const readingResult = result && !this.help && (!question || replacing);
    const note = readingResult ? selectedNote : undefined;
    const availableNote = !!selectedNote?.text?.trim();

    const previous = quickRevisionPreview(record);
    const running = isQuickRunning(record);
    const preferences = record.input.preferences?.length ?? 0;
    const progress = running && !this.help && !question;
    const progressInBody = progress && (previous === undefined || bodyHeight > 1);
    const generating = progress && record.status === "generating";
    const progressLine = generating ? `${runSpinnerFrame()} ${previous !== undefined ? "Revising" : runLabels.generating}` : runLabels.queued;
    const submitted = progress && bodyHeight > Number(progressInBody) + Number(previous !== undefined)
      ? submittedPreferenceSummary(record, inner) : "";

    const runHint: KeyHint | undefined = runPosition ? ["←→", "Switch"] : undefined;
    const resultHints = quickHints(record, this.expanded, !!skill?.name, runHint, noteHint, hideKey);
    const moreNotes: KeyHint[] = notes.length > QUICK_NOTE_KEYS.length ? [["Tab", "More notes"]] : [];
    resultHints.push(...moreNotes);
    const skillHint: KeyHint[] = skill ? [["s", "Skill"]] : [];
    const skillRow = skill?.name && !question && !this.help && bodyHeight >= 3 ? skillEntry(skill.name, inner, theme) : "";
    const noteHints: KeyHint[] = [
      ...(availableNote ? [["a", skill?.name ? "Accept + skill + note" : "Accept result + note"] as const] : []),
      ["v", "Result"], ...(availableNote ? [["Enter", "Copy"] as const] : []),
      ...(noteHint ? [noteHint] : []), ...moreNotes,
      ["Esc", "Result"], ["?", "Help"], ...(runHint ? [runHint] : []),
    ];
    const hints = note ? noteHints : resultHints;
    let body = previous ?? record.candidate?.text ?? (running ? undefined :
      record.status === "unsent" ? record.input.draft : record.status === "error" ?
        (record.error === "timeout" ? "Model request timed out." : `Request failed: ${record.error ?? "failed"}`) :
      `Optimizer: ${record.input.model.id} · ${preferences} preference${preferences === 1 ? "" : "s"}`);
    if (question && !replacing) body = question.text;
    if (note) body = availableNote ? note.text : MISSING_NOTE;
    const attachedNotes = readingResult && !note && !question && notes.length && (this.inlineNotes || this.expanded) ? notes : undefined;

    if (this.cachedRun !== record.id) { this.wrapped.clear(); this.cachedRun = record.id; }
    const key = `${record.id}:${this.help ? "help" : question && !replacing ? "new" : readingResult
      ? note ? `note-${this.noteIndex}` : "result" : record.status}`;
    let document = this.wrapped.get(key);
    if (this.help) {
      document = quickHelp([...(selectedNote ? noteHints : resultHints), ...skillHint], !!noteHint, this.shortcutHelp, wrapWidth, theme);
    } else if (!document || document.body !== body || document.width !== wrapWidth || document.notes !== attachedNotes) {
      document = wrapDocument(body, wrapWidth, attachedNotes);
      this.wrapped.set(key, document);
    }
    const { lines, starts, notesAt } = document;
    const questionLines = replacing ? wrapTextWithAnsi(sanitizeTerminalText([
      question.text, skill?.name ? `Skill  ${skill.name}` : "", note ? `Include note  ${resultNoteLabel(note)}` : "",
    ].filter(Boolean).join("\n")), wrapWidth) : [];
    const headingRow = readingResult && !question && bodyHeight - Number(!!skillRow) >= 5;
    const view = Math.max(0, bodyHeight - Number(progressInBody) - Number(!!submitted) - Number(!!skillRow) -
      questionLines.length - Number(headingRow));
    const anchor = this.anchors.get(key);
    const start = anchor ? starts[anchor.paragraph] ?? lines.length : 0;
    const end = anchor ? (starts[anchor.paragraph + 1] ?? lines.length) - 1 : 0;
    this.scrollView.updateLayout(lines.length, view, redrawByHost);
    this.scrollView.scrollTo(replacing ? Math.max(0, lines.findIndex(({ text }) => !!text.trim()))
      : Math.min(end, start + (anchor?.line ?? 0)));
    this.current = { key, document };
    const offset = this.scrollView.scrollTop;
    const overflow = view > 0 && lines.length > view;
    const range = overflow ? `${offset + 1}–${offset + view}/${lines.length}` : "";
    const selected = note ? this.noteIndex! + 1 : 0;
    const noteHeading = note ? quickNoteHeading(note, selected) : "";
    const compactNoteHeading = note && !headingRow ? `Note ${selected}` : "";
    const title = theme.fg(this.focused ? "accent" : "muted", theme.bold(`${this.focused ? "▪ " : "  "}Refine`));
    const status = progress ? (progressInBody ? "" : progressLine) : question ? (replacing ? "Editor changed" : "New draft") : this.help ? "Help" : theme.fg(
      record.status === "generated" ? "success" : record.status === "error" ? "error" : "muted",
      inEditor ? "In editor" : runLabels[runStatus(record)]);
    const arrow = (key: string) => theme.fg("text", theme.bold(key));
    const navigation = runPosition && !this.help && !question
      ? ` · ${arrow("←")} ${theme.fg("muted", `Run ${runPosition.current}/${runPosition.total}`)} ${arrow("→")}` : "";
    const statusSuffix = status ? ` · ${status}` : "";
    const statusForFit = progressInBody ? ` · ${runLabels[record.kind]}` : statusSuffix;
    const showNavigation = navigation !== "" && visibleWidth(title + navigation + statusForFit) <= inner;
    const heading = title + (showNavigation ? navigation : "") + statusSuffix;
    const fallbackHeading = compactNoteHeading && visibleWidth(heading + HINT_SEPARATOR + compactNoteHeading) > inner
      ? theme.fg("text", theme.bold(compactNoteHeading)) : heading;
    const details: string[] = [];
    if (fallbackHeading === heading && compactNoteHeading) {
      details.push(visibleWidth(heading + HINT_SEPARATOR + noteHeading) <= inner ? noteHeading : compactNoteHeading);
    }
    if (range && !headingRow) {
      const counts = [`Lines ${range}`, range].find(text =>
        visibleWidth([fallbackHeading, ...details, text].join(HINT_SEPARATOR)) <= inner);
      if (counts) details.push(counts);
    }
    if (notesAt !== undefined && notesAt >= offset + view) details.push("Notes below");
    const header = quickHeader(fallbackHeading, details, changed && !question, record, elapsed, inner, theme, modelName);
    const helpActions: KeyHint[] = [["Esc", "Back"], ...(overflow ? [["↑↓", "Scroll"] as const] : [])];
    const confirmationActions = fittingKeyHints([["Esc", "Back"], ["y", replacing ? "Replace" : "Confirm"]], Infinity, theme);
    const visible = lines.slice(offset, offset + view);
    // A blank page inside a long document doesn't change what Accept writes.
    const tinyNote = !!note && !layout.headerHeight;
    const actionable = !question && !this.help && !tinyNote && view > 0 && layout.footerHeight > 0 && (!note || availableNote);
    const footer = quickFooter([
      ...hints.filter(([k]) => actionable || (k !== "a" && !(note && k === "Enter"))),
      ...(!skillRow ? skillHint : []),
      ...(overflow ? [["↑↓", "Scroll"] as const] : []),
    ], inner, theme, this.focused, { running, result, note: !!note, hasSkill: !!skill?.name, noteKey: noteHint?.[0], runHint });
    this.acceptVisible = actionable && !!record.candidate && footer.acceptShown;
    this.copyVisible = actionable && !!note && (footer.copyShown || footer.acceptShown);
    this.confirmationVisible = !!question && view > 0 && layout.footerHeight > 0 &&
      (replacing ? visible.some(({ text }) => !!text.trim()) : offset === 0 && lines.length <= view) && visibleWidth(confirmationActions) <= inner;
    const resizeToConfirm = question && !this.confirmationVisible;
    const actionLine = resizeToConfirm ? fittingKeyHints([["Esc", inner >= 8 ? "Back" : ""]], inner, theme) :
      question ? confirmationActions : this.help ? fittingKeyHints(helpActions, inner, theme) :
        tinyNote ? fittingHints([theme.fg("text", theme.bold(inner >= visibleWidth(compactNoteHeading) + 2 ? compactNoteHeading : `#${selected}`)),
          formatKeyHint(["v", ""], theme)], inner, " ")
          : footer.text;
    const chrome = panelHeader(layout, [header], [], actionLine || " ");
    if (generating && width > 0 && this.focused && (progressInBody || layout.headerHeight)) animateRun?.(record.id);
    const color = note && !availableNote ? "warning" : this.focused ? "text" : "muted";
    const display = resizeToConfirm ? [theme.fg("muted", "Resize to confirm")] : [
      ...(progressInBody ? [theme.fg(generating ? "text" : "muted", progressLine)] : []),
      ...(submitted ? [theme.fg("muted", submitted)] : []),
      ...(skillRow ? [skillRow] : []),
      ...(headingRow ? [documentHeading(noteHeading || "Refine result", range && (visibleWidth(range) + 7 <= inner
        ? `${range.replace("/", " / ")} lines` : range), inner, theme, !!note && this.focused)] : []),
      ...visible.map(({ text, kind, boldPrefix }) => this.help ? text : kind === "section" ? theme.fg("muted", theme.bold(text))
        : theme.fg(kind === "warning" ? "warning" : color, boldPrefix ? theme.bold(text.slice(0, boldPrefix)) + text.slice(boldPrefix) : text)),
      ...(replacing ? Array<string>(view - visible.length).fill("") : []),
      ...questionLines.map(text => theme.fg("text", text)),
    ];
    return workspaceFrame(width, rows, chrome.render(display, line => theme.fg("borderMuted", line)), theme, placement, this.focused, budget);
  }
}
