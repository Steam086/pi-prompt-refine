import { stripVTControlCharacters } from "node:util";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { sanitizeTerminalText } from "./presentation.js";
import { formatKeyHint } from "./key-hints.js";
import { preferenceGroup, type RevisionPreference } from "./revision-preferences.js";

export const PREFERENCE_SOURCE_LABELS = { project: "Project", global: "Global", builtin: "Built-in" } as const;

export function renderPreferenceSummary(entry: RevisionPreference, width: number, height: number, theme: Theme, showReadHint = true): string[] {
  if (height < 3) return [];
  const name = truncateToWidth(sanitizeTerminalText(entry.name).replace(/\n/g, " "), width, "…");
  const category = theme.fg("muted", truncateToWidth(preferenceGroup(entry), width, "…"));
  const description = entry.metadata?.description;
  const room = height - 2 - Number(showReadHint);
  const summary = description && description !== entry.name && room > 0
    ? wrapTextWithAnsi(sanitizeTerminalText(description), width) : [];
  const lines = summary.slice(0, Math.min(4, room - Number(room > 1)));
  if (lines.length && summary.length > lines.length) {
    lines[lines.length - 1] = truncateToWidth(lines.at(-1)!, width - 1, "") + "…";
  }
  const result = [theme.fg("text", theme.bold(name)), category];
  if (lines.length) {
    if (room > 1) result.push("");
    result.push(...lines.map((line) => theme.fg("muted", line)));
    if (showReadHint && result.length < height - 1) result.push("");
  }
  if (showReadHint) result.push(formatKeyHint(["o", "Read full preference"], theme));
  return result;
}

interface PreferenceRow {
  width: number;
  name: string;
  scope: RevisionPreference["scope"];
  selected: boolean;
  selectionEditable?: boolean;
  focused: boolean;
  current?: boolean;
  cursor: "›" | "·" | " ";
  warning?: string;
  showStatus?: boolean;
  prefixColor?: "text" | "muted" | "accent";
  sessionOverride?: boolean;
  checkedAccent?: boolean;
  hideSource?: boolean;
}

/** Shared list cell, independent of inline saves or the child panel's pending selection. */
export function renderPreferenceRow(row: PreferenceRow, theme: Pick<Theme, "fg" | "bg" | "bold">): string {
  const { width, focused, warning, current = focused } = row;
  if (width < 1) return "";
  // When shown, reserve the source before fitting the name to the pane.
  const fullSource = width >= 28;
  const sourceWidth = row.hideSource ? 0 : fullSource ? (row.scope === "builtin" ? 8 : 7) : 1;
  const sourceGap = sourceWidth && width >= sourceWidth + 2 ? 1 : 0;
  const contentWidth = width - sourceWidth - sourceGap;
  const prefixColor = row.prefixColor ?? "muted";
  const checkbox = row.selected ? theme.fg(row.sessionOverride || row.checkedAccent ? "accent" : "text", "[x]")
    : row.selectionEditable === false ? "   " : theme.fg("muted", "[ ]");
  let prefix: string;
  if (contentWidth >= (warning ? 8 : 6) + 1) {
    prefix = theme.fg(prefixColor, row.cursor) + ` ${checkbox} `
      + (warning ? theme.fg("warning", "! ") : "");
  } else if (contentWidth >= (warning ? 5 : 4) + 1) {
    prefix = theme.fg(prefixColor, row.cursor) + checkbox
      + (warning ? theme.fg("warning", "!") : "");
  } else if (contentWidth >= 4 && !warning && (row.selected || row.selectionEditable !== false)) {
    prefix = checkbox;
  } else {
    prefix = contentWidth >= (warning ? 3 : 2) ? theme.fg(prefixColor, row.cursor) : "";
    if (warning && contentWidth > 0) prefix += theme.fg("warning", "!");
  }
  const prefixWidth = visibleWidth(prefix);
  const badge = row.sessionOverride !== undefined && contentWidth - prefixWidth >= 5 ? ` ${theme.fg("accent", "S")}` : "";
  const badgeWidth = visibleWidth(badge);
  const name = sanitizeTerminalText(row.name).replace(/\n/g, " ");
  const status = warning && row.showStatus !== false ? ` · ${sanitizeTerminalText(warning)}` : "";
  const nameWidth = Math.max(0, contentWidth - prefixWidth - badgeWidth);
  const label = stripVTControlCharacters(truncateToWidth(name, nameWidth, "…"));
  const content = prefix + theme.fg("text", current ? theme.bold(label) : label)
    + (visibleWidth(name + status) <= nameWidth && status ? theme.fg("muted", status) : "");
  const scopeLabel = PREFERENCE_SOURCE_LABELS[row.scope];
  const source = fullSource ? scopeLabel : scopeLabel[0];
  const cell = content + " ".repeat(Math.max(0, contentWidth - visibleWidth(content) - badgeWidth))
    + badge + (sourceWidth ? " ".repeat(sourceGap) + theme.fg("muted", source.padStart(sourceWidth)) : "");
  return current ? theme.bg("selectedBg", cell) : cell;
}
