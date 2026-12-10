import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { panelHeader, type PanelLayout } from "../panel-layout.js";
import { COMPACT_HINT_WIDTH, COMPACT_SEPARATOR_WIDTH, compactKey, fittingKeyHints, formatKeyHint, hintSeparator, type KeyHint } from "../key-hints.js";
import { sanitizeTerminalText } from "../presentation.js";
import type { InlinePreferences } from "../inline-preferences.js";
import type { TaskContent, TaskRow } from "./task-content.js";

/** Inactive checklist shares the pane without changing its reading identity. */
export function renderInactivePreferences(
  inline: InlinePreferences, width: number, height: number, originalHeight: number,
  renderOriginal: (height: number) => string[],
): string[] {
  const reserved = height < 9 ? 1 : Math.min(7, Math.max(5, Math.floor(height / 2)));
  const bounded = Math.min(originalHeight, Math.max(0, height - reserved - 1));
  const original = bounded > 0 ? renderOriginal(bounded) : [];
  // Short originals return their unused rows to the checklist.
  return [...original, ...(original.length ? [""] : []), ...inline.render(width, height - original.length - (original.length ? 1 : 0))];
}

/** Selection temporarily replaces the task tree; references never gain an action focus. */
export function renderTaskPreferences(
  row: TaskRow, inline: InlinePreferences, layout: PanelLayout, tabs: string[], theme: Theme,
  content: TaskContent, renderOriginal: (width: number, height: number) => string[], expansion?: KeyHint,
  showOptimizerQuota = false,
): string[] {
  const width = layout.innerWidth;
  const mode = inline.hints;
  const back: KeyHint = ["Esc", width < 13 ? "" : "Back"];
  const submit: KeyHint = [compactKey("Enter", width < COMPACT_HINT_WIDTH), width < 14 ? "Start" : "Optimize"];
  const primary: KeyHint[] = mode === "select" ? [back, submit]
    : mode === "search" ? [back, ["Enter", "Results"]] : [back, ["↑↓", "Scroll"]];
  const secondary: KeyHint[] = mode === "select"
    ? [["Space", "Toggle"], ["p", "More"], ["Tab", "Tasks"], ["/", "Search"], ["o", "Read"], ["Ctrl+X", "Clear all"]] : [];
  if (expansion) secondary.push(expansion);
  const separator = hintSeparator(width < COMPACT_SEPARATOR_WIDTH);
  const pairFits = visibleWidth(formatKeyHint(primary[0]!, theme) + separator + formatKeyHint(primary[1]!, theme)) <= width;
  const rankingWarning = mode === "select" ? inline.rankingWarning : "";
  const warning = inline.warning || (pairFits ? rankingWarning : "");
  const showInlineWarning = layout.headerHeight === 0 || !!(rankingWarning && !warning);
  const header = [content.heading("Choose preferences"), mode === "search" ? content.muted("Search") : mode === "read" ? content.muted("Read-only") : ""];
  const footer = fittingKeyHints([...primary, ...secondary], width, theme, separator);
  if (mode === "select" && !pairFits && layout.headerHeight > 0) {
    header[layout.headerHeight - 1] = formatKeyHint(submit, theme);
  }
  if (warning && layout.headerHeight > 0) header[layout.headerHeight - 1] = theme.fg("warning", sanitizeTerminalText(`⚠ ${warning}`));
  let banner = "";
  if (showOptimizerQuota && mode === "select") {
    const quota = content.optimizerQuotaHint(width);
    if (layout.headerHeight > 1 || (layout.headerHeight === 1 && !warning && (layout.footerHeight !== 1 || pairFits))) {
      const combined = header[0] + content.muted(" · ") + quota;
      header[0] = visibleWidth(combined) <= width ? combined : quota;
    } else {
      banner = quota;
    }
  }
  const chrome = panelHeader(layout, header, banner ? [] : tabs, footer);
  const height = Math.max(1, chrome.layout.bodyHeight - Number(!!banner));
  let body: string[];
  if (width >= 72 && mode !== "read") {
    const leftWidth = Math.min(48, Math.floor(width / 3));
    const rightWidth = width - leftWidth - 3;
    const choices = inline.render(leftWidth, height, showInlineWarning, false);
    const feedbackHeight = Math.min(height, Math.max(2, Math.min(5, Math.floor(height * 0.25))));
    // Bound the original so the highlighted instructions own the reading space.
    // Short originals return their unused rows; checked names stay compact.
    const originalHeight = Math.min(6, Math.max(0, Math.floor((height - feedbackHeight) / 3)));
    const original = originalHeight ? renderOriginal(rightWidth, originalHeight) : [];
    const preview = inline.renderPreview(rightWidth, Math.max(0, height - feedbackHeight - original.length - (original.length ? 1 : 0) - 1));
    const selected = row.record.input.preferences ?? [];
    const feedback = [content.muted(`Selected · ${selected.length}`)];
    const room = Math.min(feedbackHeight, height - original.length - (original.length ? 1 : 0)
      - preview.length - (preview.length ? 1 : 0)) - feedback.length;
    if (!selected.length && room > 0) feedback.push(content.muted("None yet"));
    else if (room > 0) {
      // Keep newly appended selections visible without changing composition order.
      const count = Math.min(selected.length, Math.max(0, room - (selected.length > room ? 1 : 0)));
      if (count < selected.length) feedback.push(content.muted(`… ${selected.length - count} more`));
      for (const item of count ? selected.slice(-count) : []) {
        feedback.push(truncateToWidth(content.muted("· ") + theme.fg("text", sanitizeTerminalText(item.name).replace(/\s+/gu, " ")), rightWidth, "…"));
      }
    }
    const reference = [...original, ...(original.length ? [""] : []), ...preview, ...(preview.length ? [""] : []), ...feedback];
    body = Array.from({ length: height }, (_, i) => {
      const line = choices[i] ?? "";
      return line + " ".repeat(Math.max(0, leftWidth - visibleWidth(line))) + content.muted(" │ ") + (reference[i] ?? "");
    });
  } else {
    // Reading uses the full width. Narrow selection prioritizes choices over references.
    const summary = mode !== "read" && height >= 8
      ? [truncateToWidth(content.muted("Original: ") + theme.fg("text", sanitizeTerminalText(row.record.input.draft).replace(/\s+/gu, " ")), width, "…")] : [];
    body = [...summary, ...inline.render(width, height - summary.length, showInlineWarning)];
  }
  if (banner) body.unshift(banner);
  return chrome.render(body, (text) => theme.fg("borderMuted", text));
}
