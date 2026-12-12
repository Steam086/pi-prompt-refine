import type { TaskDisplayRecord } from "./history.js";
import type { ResultNote } from "./revision-preferences.js";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { ControllerState } from "./request-types.js";

/** Keep prose readable on wide terminals; widths are terminal columns, not characters. */
export const READING_WIDTH = 100;
export const runLabels = {
  unsent: "Unsent", queued: "Queued", generating: "Refining", timedOut: "Timed out", error: "Failed",
  cancelled: "Cancelled", interrupted: "Interrupted", sent: "Sent to Pi", accepted: "Accepted",
  edit: "Edited", revise: "Revised", refine: "Ready",
} as const;

export function runStatus(record: Pick<TaskDisplayRecord, "status" | "error" | "kind" | "sentAt" | "acceptedAt">): keyof typeof runLabels {
  if (record.status === "error" && record.error === "timeout") return "timedOut";
  if (record.status !== "generated") return record.status;
  if (record.sentAt !== undefined) return "sent";
  if (record.acceptedAt !== undefined) return "accepted";
  return record.kind;
}

export type PresentationTheme = Pick<Theme, "fg" | "bold">;
const groupedCount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });

export function formatCount(value: number): string {
  return groupedCount.format(value);
}

export function sanitizeTerminalText(text: string): string {
  return sanitizeCopiedText(text).replace(/\t/g, "    ");
}

export function sanitizeCopiedText(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "�");
}

export interface SummaryOptions {
  state: ControllerState;
  candidateText?: string;
  contextLabel: string;
  openHint: string;
  elapsedSeconds: number;
  queued?: boolean;
  errorLabel?: string;
}

export function resultHeading(options: SummaryOptions, theme: PresentationTheme, spinner = "◌"): string {
  const { state } = options;
  const time = `${options.elapsedSeconds}s`;
  const label = state.phase === "generating" ? options.queued ? "Queued" : `${spinner} Refining · ${time}`
    : state.phase === "error" ? `! Failed · ${time}`
      : state.phase === "idle" ? "Refine"
        : `✓ Ready · ${time}`;
  const color = state.phase === "error" ? "error" : state.phase === "ready" ? "success" : "accent";
  const warning = state.budget && (state.budget.status !== "ok" || state.budget.message) ? theme.fg("warning", " ⚠") : "";
  return theme.fg(color, theme.bold(label)) + warning;
}

export function resultNoteHint(notes: readonly ResultNote[] | undefined, theme: PresentationTheme): string {
  if (!notes?.length) return "";
  return theme.fg("muted", ` · ${notes.length} ${notes.length === 1 ? "note" : "notes"} below`);
}

export function resultNoteLabel(note: ResultNote): string {
  return sanitizeTerminalText(note.name).replaceAll("\n", " ").trim();
}

export function resultNoteLines(notes: readonly ResultNote[] | undefined, theme: PresentationTheme): string[] {
  if (!notes?.length) return [];
  const lines = ["", theme.fg("muted", "Result notes") + theme.fg("dim", " · preview only")];
  for (const note of notes) {
    lines.push("", theme.fg("accent", theme.bold(resultNoteLabel(note))));
    if (note.text) {
      for (const line of sanitizeTerminalText(note.text).split("\n")) lines.push(line ? theme.fg("text", line) : "");
    } else lines.push(theme.fg("warning", "Note unavailable for this run."));
  }
  return lines;
}
