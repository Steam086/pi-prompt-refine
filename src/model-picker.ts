import { stripVTControlCharacters } from "node:util";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi, type SelectItem } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { sanitizeTerminalText } from "./presentation.js";
import { fittingHints, panelHeader, panelLayout, workspaceTabs, type PanelLayout } from "./panel-layout.js";
import { workspaceFrame, workspaceLayout, workspaceViewport, type PanelPlacement } from "./workspace-overlay.js";
import { COMPACT_HINT_WIDTH, COMPACT_SEPARATOR_WIDTH, compactKey, fittingKeyHints, formatKeyHint, hintSeparator, type KeyHint } from "./key-hints.js";
import { selectionWindow } from "./selection-window.js";

export interface ModelChoice extends SelectItem {
  provider: string;
  thinkingCapable: boolean;
  current?: boolean;
  usedInTask?: boolean;
  runStatus?: string;
  priorityLabel?: "Recent" | "Favorite";
}

export interface ModelPickerPosition {
  listStart: number;
  detailPage: number;
}

const singleLine = (text: string) => sanitizeTerminalText(text).replaceAll("\n", " ");
// Clip before styling so a truncation reset cannot interrupt the selection background.
const clip = (text: string, width: number) => stripVTControlCharacters(truncateToWidth(text, width, "…"));

function modelBadges(item: ModelChoice, mixedThinking: boolean): string[] {
  return [item.current ? "Current" : "", item.usedInTask ? "This task" : "", item.runStatus, item.priorityLabel,
    mixedThinking && !item.thinkingCapable ? "No thinking" : ""].filter((label): label is string => !!label);
}

function rowBadges(item: ModelChoice, mixedThinking: boolean, width: number): string[] {
  let room = width - 2 - Math.min(visibleWidth(singleLine(item.label || item.value)), 18);
  return modelBadges(item, mixedThinking).filter((badge) => {
    const size = 3 + visibleWidth(badge);
    if (size > room) return false;
    room -= size;
    return true;
  });
}

export function renderModelChoices(
  items: ModelChoice[], selectedKey: string | undefined, width: number, height: number, theme: Theme, position?: ModelPickerPosition,
): string[] {
  if (width < 1 || height < 1) return [];
  if (!items.length) return [theme.fg("muted", clip("No matching models", width))];
  const selected = Math.max(0, items.findIndex((item) => item.value === selectedKey));
  const group = (index: number) => items[index]!.provider;
  const start = position?.listStart ?? Math.max(0, selected - Math.floor(height / 2));
  const window = (room: number) => selectionWindow(items.length, selected, room, start, group);
  const full = window(height);
  const scroll = height >= 3 && (full.start > 0 || full.end < items.length);
  const view = scroll ? window(height - 1) : full;
  if (position) position.listStart = view.start;
  const mixedThinking = items.some((item) => item.thinkingCapable) && items.some((item) => !item.thinkingCapable);
  const lines = view.rows.map((entry): string => {
    if (typeof entry === "string") return theme.fg("muted", clip(singleLine(entry), width));
    const item = items[entry]!;
    const active = entry === selected;
    const prefix = width === 1 ? (active ? "›" : " ") : active ? "› " : "  ";
    const room = width - visibleWidth(prefix);
    const name = singleLine(item.label || item.value);
    const badges = rowBadges(item, mixedThinking, width);
    const metadata = badges.map((badge) => ` · ${badge}`).join("");
    const label = room > 0 ? clip(name, room - visibleWidth(metadata)) : "";
    const row = (active ? theme.fg("accent", prefix) : prefix)
      + theme.fg("text", active ? theme.bold(label) : label) + (metadata ? theme.fg("muted", metadata) : "");
    return active ? theme.bg("selectedBg", row + " ".repeat(Math.max(0, width - visibleWidth(row)))) : row;
  });
  if (scroll) lines.push(theme.fg("muted", clip(`  ${selected + 1}/${items.length} · More models`, width)));
  return lines;
}

export interface ModelPickerOptions {
  items: ModelChoice[];
  selectedKey?: string;
  fromSettings?: boolean;
  forDraft?: boolean;
  title: string;
  subtitle: string;
  query: string;
  thinkingStatus: string;
  thinkingKeys: string;
  run: boolean;
  position?: ModelPickerPosition;
}

function formatThinkingStatus(status: string, width: number, theme: Theme, keys: string): string {
  const text = singleLine(status);
  const match = /^Thinking(?: level)?: (\S+)(?= · |$)/.exec(text);
  if (!match) return theme.fg("muted", clip(text.replace(/^Thinking level: /, "Thinking: "), width));
  const level = match[1]!;
  const label = visibleWidth(`Thinking: ${level}`) <= width ? "Thinking: " : "";
  const value = (label ? theme.fg("muted", label) : "") + theme.fg("text", theme.bold(clip(level, width)));
  const note = text.slice(match[0].length);
  const shortcut = keys ? "  " + formatKeyHint([keys, "Change"], theme) : "";
  const compact = keys ? "  " + formatKeyHint([keys, ""], theme) : "";
  const hint = [shortcut, compact].find(part => visibleWidth(value + part) <= width) ?? "";
  return value + (visibleWidth(value + note + hint) <= width ? theme.fg("muted", note) : "") + hint;
}

function optimizerCost(width: number, theme: Theme): string {
  const text = ["May use optimizer quota or incur charges.", "Quota or charges may apply", "May incur charges", "Cost may apply"]
    .find((line) => visibleWidth(line) <= width);
  return theme.fg("muted", clip(text ?? "Cost may apply", width));
}

function focusedModelDetails(item: ModelChoice, width: number, listWidth: number, height: number, theme: Theme,
  position?: ModelPickerPosition): string[] {
  if (height < 1) return [];
  const visibleBadges = rowBadges(item, false, listWidth);
  const missing = modelBadges(item, false).filter((badge) => !visibleBadges.includes(badge));
  const id = singleLine(item.value);
  const detailLines = (room: number) => [
    ...wrapTextWithAnsi(id, room), ...(missing.length ? wrapTextWithAnsi(missing.join(" · "), room) : []),
  ];
  const full = detailLines(width);
  const paged = full.length > height;
  const inlineHint = paged && height === 1 && width >= 20 ? "  " + formatKeyHint(["PgDn", ""], theme) : "";
  const details = inlineHint ? detailLines(width - visibleWidth(inlineHint)) : full;
  const pageSize = paged && height > 1 ? height - 1 : height;
  const pages = Math.ceil(details.length / pageSize);
  const page = Math.min(position?.detailPage ?? 0, pages - 1);
  if (position) position.detailPage = page;
  const lines = details.slice(page * pageSize, (page + 1) * pageSize).map((line) => theme.fg("muted", line));
  if (inlineHint) lines[0] += inlineHint;
  if (paged && height > 1) {
    while (lines.length < pageSize) lines.push("");
    const indicator = fittingHints([formatKeyHint(["PgUp/PgDn", ""], theme), theme.fg("muted", `${page + 1}/${pages}`)],
      width, theme.fg("muted", " · "));
    lines.push(indicator);
  }
  return lines;
}

/** Budget actual content rows inside the same bounded frame as the workspace. */
export function renderModelPicker(options: ModelPickerOptions, width: number, rows: number, theme: Theme,
  layout: PanelLayout = panelLayout(width, rows)): string[] {
  if (width < 1) return [];
  const w = layout.innerWidth;
  const fromSettings = options.fromSettings;
  const selected = options.items.find((item) => item.value === options.selectedKey) ?? options.items[0];
  const compact = w < COMPACT_HINT_WIDTH;
  const separator = hintSeparator(w < COMPACT_SEPARATOR_WIDTH);
  const keys: KeyHint[] = [["Esc", w >= 16 ? (options.forDraft ? "Back" : "Cancel") : ""]];
  if (selected) {
    const action = options.run ? "Run" : options.forDraft ? "Select" : compact ? "Save" : "Save default";
    keys.push([compactKey("Enter", compact), action]);
    if (compact && visibleWidth(keys[0]!.join(" ") + separator + keys[1]!.join(" ")) > w) {
      keys[0] = ["Esc", ""];
      if (w < 12) keys[1] = ["↵", ""];
    }
    keys.push(["↑↓", "Move"]);
  }
  const hints = fittingKeyHints(keys, w, theme, separator);
  const tabs = fromSettings ? workspaceTabs(layout, "Settings", theme) : [];
  const title = singleLine(options.title);
  const subtitle = singleLine(fromSettings ? "Saves only optimizer settings" : options.subtitle);
  const inlineCost = selected && options.run && w >= 23 && layout.headerHeight === 1 && layout.bodyHeight <= 2;
  const scope = options.forDraft && w >= visibleWidth("Optimizer model · This draft") ? theme.fg("muted", " · This draft") : "";
  const heading = theme.fg("text", theme.bold(inlineCost ? "Model" : visibleWidth(title) <= w ? title : "Optimizer model")) + scope;
  const chrome = panelHeader(layout, [heading + (inlineCost ? "  " + optimizerCost(w - 7, theme) : ""),
    !options.forDraft && visibleWidth(subtitle) <= w ? theme.fg("muted", subtitle) : ""], tabs, hints);
  const h = chrome.layout.bodyHeight;
  const cost = selected && !inlineCost && h >= 2 && options.run ? [optimizerCost(w, theme)] : [];
  const draftNote = options.forDraft && h >= 7 ? [theme.fg("muted", clip("Applies to this run only.", w))] : [];
  const duplicateName = selected && options.items.some(item => item.value !== selected.value && item.label === selected.label);
  const contentHeight = h - cost.length - draftNote.length;
  const search = contentHeight >= ((options.query || !selected) && !duplicateName ? 2 : 3) && w > 8 ? [theme.fg("muted", "Search: ") + theme.fg(options.query ? "text" : "muted",
    clip(singleLine(options.query || "Type to filter"), w - 8))] : [];
  const thinking = selected && contentHeight - search.length >= (duplicateName ? 3 : 2)
    ? [formatThinkingStatus(options.thinkingStatus, w, theme, options.thinkingKeys)] : [];
  const room = contentHeight - search.length - thinking.length;
  // With duplicate names, the ID is the only unambiguous action target in a one-row viewport.
  const idOnly = room === 1 && duplicateName;
  const detailHeight = idOnly ? 1 : room >= 2 ? Math.max(1, Math.floor(room / 3)) : 0;
  const listWidth = Math.min(80, w);
  const detail = selected ? focusedModelDetails(selected, w, listWidth, detailHeight, theme, options.position) : [];
  const list = renderModelChoices(options.items, options.selectedKey, listWidth, room - detail.length, theme, options.position);
  const spacer = detail.length > 0 && list.length + detail.length < room ? [""] : [];
  return chrome.render([...search, ...thinking, ...cost, ...list, ...spacer,
    ...detail.map(line => idOnly ? theme.bg("selectedBg", line) : line), ...draftNote], (line) => theme.fg("borderMuted", line));
}

/** Model selection shares the workspace shell, including when embedded as a child page. */
export function renderFramedModelPicker(options: ModelPickerOptions, width: number, rows: number, theme: Theme,
  placement?: PanelPlacement, focused = false): string[] {
  if (width < 1) return [];
  return workspaceFrame(width, rows, renderModelPicker(options, workspaceViewport(width, rows, placement).width, rows, theme,
    workspaceLayout(width, rows, placement)), theme, placement, focused);
}
