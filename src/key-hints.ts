import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { fittingHints } from "./panel-layout.js";
import { sanitizeTerminalText } from "./presentation.js";

export type KeyHint = readonly [key: string, label: string];
type HintTheme = Pick<Theme, "fg" | "bold">;
type HintStyle = "primary" | "secondary" | "secondary-compact";

/** Format a binding for display only; literal input and stored key IDs keep their original spelling. */
export function formatBindingKey(key: string): string {
  return key.toLowerCase().split("+").map(part => {
    switch (part) {
      case "escape": return "Esc";
      case "return": return "Enter";
      case "pageup": return "PageUp";
      case "pagedown": return "PageDown";
      default: return part.charAt(0).toUpperCase() + part.slice(1);
    }
  }).join("+");
}

/** Shared chrome: emphasize keys, never their descriptions; secondary hints use punctuation instead of weight. */
export function formatKeyHint([key, label]: KeyHint, theme: HintTheme, keyWidth = 1, style: HintStyle = "primary"): string {
  const prefix = !key ? "" : style === "primary" ? theme.fg("text", theme.bold(key))
    : theme.fg("muted", key + (style === "secondary" && label ? ":" : ""));
  const gap = key && label ? " ".repeat(Math.max(1, keyWidth - visibleWidth(key) + 1)) : "";
  return prefix + gap + (label ? theme.fg("muted", label) : "");
}

export function fittingKeyHints(hints: KeyHint[], width: number, theme: HintTheme, separator = " · ", style: HintStyle = "primary"): string {
  return fittingHints(hints.map((hint) => formatKeyHint(hint, theme, 1, style)), width, theme.fg("muted", separator));
}

export function confirmationKeyHints(cancel: KeyHint, confirm: KeyHint, width: number, theme: HintTheme): string {
  const full = fittingKeyHints([cancel, confirm], Infinity, theme);
  if (visibleWidth(full) <= width) return full;
  const short = fittingKeyHints([["Esc", ""], confirm], Infinity, theme, " ");
  return visibleWidth(short) <= width ? short : fittingKeyHints([["Esc", ""], [confirm[0], ""]], width, theme, " ");
}

export function discardKeyHints(width: number, theme: HintTheme): string {
  return confirmationKeyHints(["Esc", width >= 29 ? "Keep editing" : "Keep"], ["y", "Discard"], width, theme);
}

export function passiveHeaderHints(hints: KeyHint[], compact: KeyHint[], width: number, theme: HintTheme): string {
  return width >= 40 ? fittingKeyHints(hints, width, theme, "  ", "secondary")
    : fittingKeyHints(compact, width, theme, width < 30 ? " " : " · ", "secondary-compact");
}

export interface KeyHelpSection { title: string; hints: readonly KeyHint[] }

export function keyHelpSections(sections: readonly KeyHelpSection[], width: number, theme: HintTheme): string[] {
  if (width < 1) return [];
  const groups = sections.filter(({ hints }) => hints.length).map(({ title, hints }) => ({
    title: sanitizeTerminalText(title),
    rows: hints.map(([key, label]) => [sanitizeTerminalText(key).replaceAll("\n", " "), sanitizeTerminalText(label)] as const),
  }));
  const descriptionColumn = Math.max(0, ...groups.flatMap(({ rows }) => rows.map(([key]) => visibleWidth(key)))) + 3;
  const stacked = width - descriptionColumn < 24;
  const indent = stacked ? (width >= 8 ? 2 : 0) : descriptionColumn;
  const wrap = (text: string, columns: number) => wrapTextWithAnsi(text, columns).map(line => truncateToWidth(line, columns, ""));
  return groups.flatMap(({ title, rows }, group) => [
    ...(group ? [""] : []),
    ...(title ? wrap(title, width).map(line => theme.fg("text", theme.bold(line))) : []),
    ...rows.flatMap(([key, label]) => {
      const description = wrap(label, width - indent).map(line => theme.fg("muted", line));
      const continuation = description.map(line => " ".repeat(indent) + line);
      const keys = wrap(key, width).map(line => theme.fg("accent", theme.bold(line)));
      if (!key) return continuation;
      if (stacked) return [...keys, ...continuation];
      return [keys[0] + " ".repeat(indent - visibleWidth(key)) + description[0], ...continuation.slice(1)];
    }),
  ]);
}

/** Fixed tab stops, measured in terminal columns (never literal tabs or ANSI length). */
export function keyHintGrid(
  hints: readonly KeyHint[], width: number, theme: Pick<Theme, "fg" | "bold">,
  keyWidth = 1, cellWidth = 22,
): string[] {
  if (width < 1) return [];
  const columns = Math.max(1, Math.floor((width + 2) / cellWidth));
  const lines: string[] = [];
  for (let start = 0; start < hints.length; start += columns) {
    const cells = hints.slice(start, start + columns).map((hint) => {
      const text = formatKeyHint(hint, theme, keyWidth);
      return text + " ".repeat(Math.max(0, cellWidth - visibleWidth(text)));
    });
    lines.push(truncateToWidth(cells.join("").trimEnd(), width, ""));
  }
  return lines;
}
