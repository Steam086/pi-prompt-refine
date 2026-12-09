import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { sanitizeTerminalText } from "./presentation.js";

export type KeyHint = readonly [key: string, label: string];
type HintTheme = Pick<Theme, "fg" | "bold">;
export const COMPACT_HINT_WIDTH = 40;
export const COMPACT_SEPARATOR_WIDTH = 30;
export type HintRole = "primary" | "action" | "navigation" | "back" | "help";

export function compactKey(key: string, compact: boolean): string {
  if (!compact) return key;
  switch (key) {
    case "Enter": return "↵";
    case "Ctrl+S": return "^S";
    case "Ctrl+X": return "^X";
    default: return key;
  }
}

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

/** Emphasize the binding, not its description. */
export function formatKeyHint([key, label]: KeyHint, theme: HintTheme, keyWidth = 1): string {
  const prefix = key ? theme.fg("text", theme.bold(key)) : "";
  const gap = key && label ? " ".repeat(Math.max(1, keyWidth - visibleWidth(key) + 1)) : "";
  return prefix + gap + (label ? theme.fg("muted", label) : "");
}

const NAVIGATION_KEY = /^(?:↑↓|←→|→)(?:\s|\/|$)|^(?:PgUp|PgDn|PageUp|PageDown|Home|End)(?:\b|\/|$)/u;
const ROLE_RANK: Record<HintRole, number> = { primary: 0, action: 1, navigation: 2, back: 3, help: 4 };

/** Display rank in Pi's order: primary, actions, navigation, the way back, then help. */
export function keyHintRank(key: string, role?: HintRole): number {
  if (role !== undefined) return ROLE_RANK[role];
  if (key === "?") return 4;
  if (key === "Esc" || key.endsWith("/Esc") || key === "←") return 3;
  return NAVIGATION_KEY.test(key) ? 2 : 1;
}

export function orderKeyHints<T>(hints: readonly T[], keyOf: (hint: T) => string,
  roleOf?: (hint: T) => HintRole | undefined): T[] {
  return hints.map((hint, index) => ({ hint, index, rank: keyHintRank(keyOf(hint), roleOf?.(hint)) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index).map(({ hint }) => hint);
}

export interface StyledKeyHint { key: string; text: string; role?: HintRole }

/** Choose hints in priority order, then display the survivors in Pi's order. */
export function fittingStyledHints(hints: readonly StyledKeyHint[], width: number, separator: string): string {
  const separatorWidth = visibleWidth(separator);
  const chosen: StyledKeyHint[] = [];
  let used = 0;
  for (const hint of hints) {
    const next = used + (chosen.length ? separatorWidth : 0) + visibleWidth(hint.text);
    if (next <= width) { chosen.push(hint); used = next; }
  }
  return orderKeyHints(chosen, ({ key }) => key, ({ role }) => role).map(({ text }) => text).join(separator);
}

/** A single space between compact hints reads as one phrase, so compact rows use two. */
export function hintSeparator(compact: boolean): string {
  return compact ? "  " : " · ";
}

export interface FooterHint { key: string; label: string; shortLabel?: string; role?: HintRole }

export function footerKeyHints(hints: readonly FooterHint[], width: number, theme: HintTheme,
  compact = width < COMPACT_HINT_WIDTH): string {
  return fittingStyledHints(hints.map(({ key, label, shortLabel, role }) => ({
    key,
    text: formatKeyHint([compactKey(key, compact), compact && shortLabel !== undefined ? shortLabel : label], theme),
    role,
  })), width, theme.fg("muted", hintSeparator(width < COMPACT_SEPARATOR_WIDTH)));
}

export function fittingKeyHints(hints: KeyHint[], width: number, theme: HintTheme, separator = " · "): string {
  const gap = separator === " " ? "  " : separator;
  return fittingStyledHints(hints.map((hint) => ({ key: hint[0], text: formatKeyHint(hint, theme) })), width, theme.fg("muted", gap));
}

export function confirmationKeyHints(cancel: KeyHint, confirm: KeyHint, width: number, theme: HintTheme): string {
  const full = fittingKeyHints([confirm, cancel], Infinity, theme);
  if (visibleWidth(full) <= width) return full;
  const short = fittingKeyHints([confirm, ["Esc", ""]], Infinity, theme, "  ");
  if (visibleWidth(short) <= width) return short;
  const tight = fittingKeyHints([[confirm[0], ""], ["Esc", ""]], Infinity, theme, "  ");
  if (visibleWidth(tight) <= width) return tight;
  return fittingStyledHints(([[confirm[0], ""], ["Esc", ""]] as const).map((hint) => ({ key: hint[0], text: formatKeyHint(hint, theme) })),
    width, theme.fg("muted", " "));
}

export function discardKeyHints(width: number, theme: HintTheme): string {
  return confirmationKeyHints(["Esc", width >= 29 ? "Keep editing" : "Keep"], ["y", "Discard"], width, theme);
}

export function passiveHeaderHints(hints: KeyHint[], compact: KeyHint[], width: number, theme: HintTheme): string {
  return fittingKeyHints(width >= COMPACT_HINT_WIDTH ? hints : compact, width, theme, hintSeparator(width < COMPACT_SEPARATOR_WIDTH));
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
