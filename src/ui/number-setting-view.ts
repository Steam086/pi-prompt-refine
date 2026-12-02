import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { passiveHeaderHints, type KeyHint } from "../key-hints.js";
import { panelHeader, workspaceTabs, type PanelLayout } from "../panel-layout.js";
import { sanitizeTerminalText } from "../presentation.js";
import type { PromptInput } from "../prompt-input.js";
import { defaultNumberSettingValue, parseNumberSettingValue, type NumberSettingSpec } from "../settings.js";

export interface NumberSettingDraft {
  spec: NumberSettingSpec;
  input: PromptInput;
  error: string;
  preset?: number;
}

const grouped = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
const format = (value: number) => grouped.format(value);
const presetLabel = (value: number) => value === 0 ? "Off (0)" : format(value);

function valueRows(draft: NumberSettingDraft, width: number, height: number, theme: Theme): string[] {
  const active = draft.preset === undefined;
  const marker = active ? "›" : " ";
  const label = width >= 18 ? `${marker} Value: ` : width >= 6 ? `${marker} ` : "";
  const unit = `  ${draft.spec.unit}`;
  const showUnit = width >= label.length + 10 + unit.length;
  const fieldWidth = Math.min(16, width - label.length - (showUnit ? unit.length : 0));
  const prefix = theme.fg(active ? "text" : "muted", active ? theme.bold(label) : label);
  return draft.input.render(fieldWidth, height).map((line, i) => {
    const value = theme.fg("text", line + " ".repeat(Math.max(0, fieldWidth - visibleWidth(line))));
    const row = (i === 0 ? prefix : " ".repeat(label.length)) + value
      + (showUnit ? i === 0 ? theme.fg("muted", unit) : " ".repeat(unit.length) : "");
    return active ? theme.bg("selectedBg", row) : row;
  });
}

function presetRows(draft: NumberSettingDraft, width: number, height: number, theme: Theme): string[] {
  if (height < 1) return [];
  const { presets } = draft.spec;
  const current = parseNumberSettingValue(draft.input.editor.getExpandedText(), draft.spec);
  const dot = (value: number) => theme.fg(value === current ? "accent" : "muted", value === current ? "●" : "○");
  const chip = (value: number, active: boolean) => {
    const label = presetLabel(value);
    return (active ? theme.fg("text", theme.bold("› ")) : "  ") + dot(value) + " "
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
  saving: boolean, saveError: string): string[] {
  const { innerWidth: width } = layout;
  const { spec, preset, error } = draft;
  const browsing = preset !== undefined;
  const exit = browsing ? "Back" : "Cancel";
  const submit = browsing ? "Use preset" : "Stage";
  const hints: KeyHint[] = [["Esc", exit], ["Ctrl+S", width >= 62 ? "Save value" : "Save"],
    [width < (browsing ? 68 : 52) ? "↵" : browsing ? "Enter/Space" : "Enter", submit],
    ["Tab", browsing ? "Value" : "Presets"], [browsing ? width >= 68 ? "←→ / ↑↓" : "←→" : "↑↓", "Browse"]];
  const compact: KeyHint[] = [["Esc", width >= 18 ? exit : ""], ["^S", width >= 11 ? "Save" : ""],
    ["↵", width >= 30 ? browsing ? "Use" : "Stage" : ""], ["Tab", ""], [browsing ? "←→" : "↑↓", ""]];
  const footer = passiveHeaderHints(hints, compact, width, theme);
  const warning = error || saveError;
  const feedback = saving ? "Saving…" : warning;
  const range = `${format(spec.min)}–${format(spec.max)} ${spec.unit}`;
  const limits = `${range}  ·  Default ${format(defaultNumberSettingValue(spec.field) / spec.scale)}`;
  const status = theme.fg(!saving && warning ? "warning" : "muted", sanitizeTerminalText(feedback || (visibleWidth(limits) <= width ? limits : range)));
  const title = theme.fg("text", theme.bold(spec.label));
  const header = layout.headerHeight === 1 && feedback ? [status] : [title, status];
  const chrome = panelHeader(layout, header, layout.headerHeight > 1 ? workspaceTabs(layout, "Settings", theme) : [], footer);
  const height = chrome.layout.bodyHeight;
  const body: string[] = feedback && !layout.headerHeight && height > 1 ? [status] : [];
  let room = height - body.length;
  if (!browsing || room > 1) {
    const value = valueRows(draft, width, Math.max(1, Math.min(3, room - 1)), theme);
    body.push(...value);
    room -= value.length;
  }
  const choices = presetRows(draft, width, room, theme);
  if (choices.length) {
    if (room > choices.length + 1 && choices.length > 1) body.push("");
    body.push(...choices);
  }
  const indent = width >= 16 ? "  " : "";
  const help = wrapTextWithAnsi(spec.description, Math.min(72, width - indent.length));
  if (body.length + help.length <= height) {
    if (body.length + help.length < height) body.push("");
    body.push(...help.map(line => indent + theme.fg("muted", line)));
  }
  return chrome.render(body, text => theme.fg("borderMuted", text));
}
