import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { passiveHeaderHints, type KeyHint } from "../key-hints.js";
import { childTitle, focusMarker, panelHeader, workspaceTabs, type PanelLayout } from "../panel-layout.js";
import { formatCount, sanitizeTerminalText } from "../presentation.js";
import type { PromptInput } from "../prompt-input.js";
import { historyWarning, outputFeedback, type ContextSettings, type OptimizerCapacity, defaultNumberSettingValue, parseNumberSettingValue, type NumberSettingSpec } from "../settings.js";

export interface NumberSettingDraft {
  spec: NumberSettingSpec;
  input: PromptInput;
  error: string;
  preset?: number;
}

function valueRows(draft: NumberSettingDraft, width: number, height: number, theme: Theme): string[] {
  const active = draft.preset === undefined;
  const label = width >= 18 ? "Value: " : "";
  const prefix = width < 6 ? "" : focusMarker(active, theme) + theme.fg(active ? "text" : "muted", active ? theme.bold(label) : label);
  const prefixWidth = visibleWidth(prefix);
  const unit = `  ${draft.spec.unit}`;
  const showUnit = width >= prefixWidth + 10 + unit.length;
  const fieldWidth = Math.min(16, width - prefixWidth - (showUnit ? unit.length : 0));
  return draft.input.render(fieldWidth, height).map((line, i) => {
    const value = theme.fg("text", line + " ".repeat(Math.max(0, fieldWidth - visibleWidth(line))));
    const row = (i === 0 ? prefix : " ".repeat(prefixWidth)) + value
      + (showUnit ? i === 0 ? theme.fg("muted", unit) : " ".repeat(unit.length) : "");
    return active ? theme.bg("selectedBg", row) : row;
  });
}

function presetRows(draft: NumberSettingDraft, width: number, height: number, theme: Theme): string[] {
  if (height < 1) return [];
  const { presets } = draft.spec;
  const current = parseNumberSettingValue(draft.input.editor.getExpandedText(), draft.spec);
  const dot = (value: number) => theme.fg(value === current ? "text" : "muted", value === current ? "●" : "○");
  const chip = (value: number, active: boolean) => {
    const label = formatCount(value);
    return focusMarker(active, theme) + dot(value) + " "
      + theme.fg(active || value === current ? "text" : "muted", active ? theme.bold(label) : label);
  };
  const lines: string[] = [];
  for (const [index, value] of presets.entries()) {
    const active = index === draft.preset;
    const text = chip(value, active) + " ";
    const cell = active ? theme.bg("selectedBg", text) : text;
    const last = lines.at(-1);
    if (last && visibleWidth(last + " " + cell) <= width) lines[lines.length - 1] = last + " " + cell;
    else lines.push(cell);
  }
  const heading = theme.fg("text", theme.bold("  Presets"));
  if (lines.every(line => visibleWidth(line) <= width) && lines.length <= height) {
    return lines.length < height ? [heading, ...lines] : lines;
  }
  if (draft.preset === undefined) return [theme.fg("muted", `  Presets (${presets.length})`)];
  const selected = chip(presets[draft.preset]!, true);
  const position = `  ${draft.preset + 1}/${presets.length}`;
  const label = selected + (visibleWidth(selected + position) <= width ? theme.fg("muted", position) : "");
  return [theme.bg("selectedBg", truncateToWidth(label, width, ""))];
}

export function renderNumberSetting(layout: PanelLayout, draft: NumberSettingDraft, theme: Theme,
  saving: boolean, saveError: string, capacity: OptimizerCapacity | undefined, settings: ContextSettings): string[] {
  const { innerWidth: width } = layout;
  const { spec, preset, error } = draft;
  const browsing = preset !== undefined;
  const exit = browsing ? "Back" : "Cancel";
  const submit = browsing ? "Fill value" : "Stage";
  const hints: KeyHint[] = [["Esc", exit], ["Ctrl+S", width >= 66 ? "Save changes" : "Save"],
    ["Enter", submit], ["Tab", browsing ? "Value" : "Presets"], ["↑↓", "Move"]];
  const compact: KeyHint[] = [["Esc", width >= 18 ? exit : ""], ["^S", width >= 11 ? "Save" : ""],
    ["↵", width >= 30 ? browsing ? "Fill" : "Stage" : ""], ["Tab", ""], ["↑↓", ""]];
  const footer = passiveHeaderHints(hints, compact, width, theme);
  const warning = error || saveError;
  const feedback = saving ? "Saving…" : warning;
  const value = parseNumberSettingValue(draft.input.editor.getExpandedText(), spec);
  const output = spec.field === "maxOutputTokens" && value !== undefined ? outputFeedback(capacity, value) : undefined;
  const range = `${formatCount(spec.min)}–${formatCount(spec.max)} ${spec.unit}`;
  const limits = `${range} · Default ${formatCount(defaultNumberSettingValue(spec.field) / spec.scale)}`;
  const historyIssue = spec.field === "historyMaxChars" && settings.historyEnabled !== false && value !== undefined
    ? historyWarning({ ...settings, historyMaxChars: value }, settings.enabled ?? true) : undefined;
  const conflict = feedback ? undefined : output?.warning ? output.text : historyIssue;
  const wrapConflict = conflict && visibleWidth(conflict) + 2 > width;
  const conflictLabel = conflict && (!wrapConflict ? "⚠ " + conflict
    : output?.warning ? "⚠ Default model blocked" : "⚠ Check history limit");
  const status = theme.fg(!saving && (warning || conflict) ? "warning" : "muted",
    sanitizeTerminalText(feedback || conflictLabel || (visibleWidth(limits) <= width ? limits : range)));
  const tabs = layout.headerHeight > 1 ? workspaceTabs(layout, "Settings", theme) : [];
  const titleRoom = tabs.length ? width - visibleWidth(tabs[0]!) - 2 : width;
  const title = childTitle("Settings", spec.label, titleRoom, theme);
  const header = layout.headerHeight === 1 && (feedback || conflict) ? [status] : [title, status];
  const chrome = panelHeader(layout, header, tabs, footer);
  const height = chrome.layout.bodyHeight;
  const body: string[] = (feedback || conflict) && !layout.headerHeight && height > 1 ? [status] : [];
  let room = height - body.length;
  if (!browsing || room > 1) {
    const value = valueRows(draft, width, Math.max(1, Math.min(3, room - 1)), theme);
    body.push(...value);
    room -= value.length;
  }
  const indent = width >= 16 ? "  " : "";
  if (conflict && wrapConflict && room > 1) {
    const lines = wrapTextWithAnsi(conflict, width - indent.length).slice(0, room - 1);
    body.push(...lines.map(line => indent + theme.fg("warning", line)));
    room -= lines.length;
  }
  const choices = presetRows(draft, width, room, theme);
  if (choices.length) {
    if (room > choices.length + 1 && choices.length > 1) body.push("");
    body.push(...choices);
  }
  const paused = (spec.field === "maxMessages" || spec.field === "historyMaxChars") && settings.historyEnabled === false;
  const helpText = conflict ? limits : paused ? "Conversation history stays off when you edit this limit."
    : [output?.text, spec.description].filter(Boolean).join(" ");
  const help = wrapTextWithAnsi(helpText, Math.min(72, width - indent.length));
  if (body.length + help.length <= height) {
    if (body.length + help.length < height) body.push("");
    body.push(...help.map(line => indent + theme.fg("muted", line)));
  }
  return chrome.render(body, text => theme.fg("borderMuted", text));
}
