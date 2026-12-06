import type { Theme } from "@earendil-works/pi-coding-agent";
import { Input, ScrollView, isKeyRelease, isKeyRepeat, matchesKey, parseKey, truncateToWidth, visibleWidth,
  wrapTextWithAnsi, type Component, type Focusable, type KeybindingsManager, type TUI } from "@earendil-works/pi-tui";
import { rankSkills, readSkill, type NativeSkill, type createSkillSelections } from "../app/skills.js";
import { fittingKeyHints, formatKeyHint, type KeyHint } from "../key-hints.js";
import { panelHeader } from "../panel-layout.js";
import { READING_WIDTH, sanitizeTerminalText } from "../presentation.js";
import { selectionRange } from "../selection-window.js";
import { quickPanelHeight, workspaceFrame, workspaceLayout, type PanelPlacement } from "../workspace-overlay.js";

const singleLine = (text: string) => sanitizeTerminalText(text).replace(/\s+/g, " ").trim();
const clip = (text: string, width: number) => truncateToWidth(text, width, width > 2 ? "…" : "");

export function skillEntry(name: string | undefined, width: number, theme: Theme): string {
  const label = formatKeyHint(["s", "Skill"], theme);
  if (width <= visibleWidth(label) + 2) return clip(label, width);
  return label + "  " + theme.fg(name ? "text" : "muted", clip(name ? singleLine(name) : "None selected", width - visibleWidth(label) - 2));
}

function choiceRow(skill: NativeSkill, width: number, theme: Theme, focused: boolean, selected: boolean): string {
  const marker = `${focused ? "›" : " "}${selected ? "✓" : " "} `;
  const source = width >= visibleWidth(skill.source) + 13 ? skill.source : "";
  const name = clip(singleLine(skill.name), width - (width > 4 ? 3 : 0) - (source ? visibleWidth(source) + 2 : 0));
  const left = (width > 4 ? theme.fg(focused ? "accent" : "muted", marker) : "") + theme.fg("text", focused ? theme.bold(name) : name);
  const row = left + " ".repeat(Math.max(0, width - visibleWidth(left + source))) + theme.fg("muted", source);
  return focused ? theme.bg("selectedBg", row) : row;
}

interface PickerOptions {
  tui: TUI;
  theme: Theme;
  keys: KeybindingsManager;
  placement: PanelPlacement;
  selected?: NativeSkill;
  skills: Pick<ReturnType<typeof createSkillSelections>, "list" | "check" | "usage">;
  done(selection?: { skill?: NativeSkill }): void;
}

export function mountSkillPicker({ tui, theme, keys, placement, selected, skills, done }: PickerOptions):
  Component & Focusable & { dispose(): void } {
  let focused = false, disposed = false;
  const redraw = () => { if (!disposed) tui.requestRender(); };
  const search = new Input({ prompt: "", placeholder: "Type to filter", placeholderStyle: text => theme.fg("muted", text) });
  const scroll = new ScrollView({ render: () => [], invalidate() {} });
  let notice: string | undefined;
  let available: NativeSkill[] = [], items: NativeSkill[] = [];
  let usage = new Map<string, number>();
  let loading = true;
  let index = 0, top = 0, page = 1, listVisible = false, direction = 1;
  let preview: { skill: NativeSkill; text?: string; error?: string; wrap?: { width: number; lines: string[] } } | undefined;
  const focusSearch = () => { search.focused = focused && !preview; };
  const rebuild = () => { index = top = 0; items = rankSkills(available, search.getValue(), usage); };
  void Promise.allSettled([skills.list(), skills.usage()]).then(([catalog, counts]) => {
    if (disposed) return;
    if (catalog.status === "fulfilled") available = catalog.value;
    if (counts.status === "fulfilled") usage = counts.value;
    notice = catalog.status === "rejected" ? "Could not read Pi's skill commands."
      : counts.status === "rejected" ? "Skill acceptance counts unavailable." : undefined;
    loading = false;
    rebuild();
    redraw();
  });
  const openPreview = (skill: NativeSkill) => {
    const document: NonNullable<typeof preview> = { skill, error: skills.check(skill) };
    preview = document;
    scroll.scrollToStart();
    focusSearch();
    if (document.error) return;
    if (!skill.path) { document.error = "Pi did not provide a local file for preview."; return; }
    void readSkill(skill).then(text => { document.text = text; }, () => {
      document.error = "Could not read the skill file. It may have moved or been removed.";
    }).finally(() => { if (preview === document) redraw(); });
  };
  return {
    get focused() { return focused; },
    set focused(value: boolean) { focused = value; focusSearch(); },
    dispose() { disposed = true; search.focused = false; preview = undefined; },
    invalidate() { search.invalidate(); },
    render(width) {
      if (width < 1) return [];
      const { rows } = tui.terminal;
      const budget = quickPanelHeight(rows);
      const layout = workspaceLayout(width, rows, placement, budget);
      const w = layout.innerWidth;
      const title = theme.fg(focused ? "accent" : "muted", theme.bold("● Refine")) + theme.fg("muted", " · ")
        + theme.fg("text", preview ? "Skill Preview" : "Skill Picker");
      const compact = w < (selected && !preview ? 34 : 24);
      const back: KeyHint = ["Esc", !compact || preview && w >= 17 ? "Back" : ""];
      const select: KeyHint[] = items.length ? [[compact ? "↵" : "Enter", w >= 18 ? "Select" : ""]] : [];
      const clear: KeyHint[] = selected ? [[w >= 58 ? "Ctrl+X" : "^X", w >= 58 ? "Clear skill" : w >= 17 ? "Clear" : ""]] : [];
      const previewHint: KeyHint[] = items.length ? [["Tab", selected && w < 52 ? "" : "Preview"]] : [];
      const hints: KeyHint[] = preview ? [back, ["↑↓", "Scroll"], ["PgUp/PgDn", "Page"]]
        : [back, ...select, ...(w < 58 ? [...clear, ...previewHint] : [...previewHint, ...clear]), ["↑↓", "Move"], ["PgUp/PgDn", "Page"]];
      const chrome = panelHeader(layout, [clip(title, w)], [], fittingKeyHints(hints, w, theme, compact ? " " : " · "));
      const h = chrome.layout.bodyHeight;
      let body: string[];
      if (preview) {
        const name = clip(`${singleLine(preview.skill.name)} · ${preview.skill.source}`, w);
        const text = preview.text;
        const wrapWidth = Math.min(w, READING_WIDTH);
        if (text !== undefined && preview.wrap?.width !== wrapWidth) preview.wrap = { width: wrapWidth,
          lines: sanitizeTerminalText(text).split("\n").flatMap(line => wrapTextWithAnsi(line, wrapWidth)) };
        const lines = preview.wrap?.lines ?? [];
        const room = h - Number(h > 1);
        scroll.updateLayout(lines.length, room, redraw);
        const count = lines.length > room ? `  ${scroll.scrollTop + 1}–${scroll.scrollTop + room}/${lines.length}` : "";
        const range = w >= visibleWidth(count) + 10 ? count : "";
        body = [...(h > 1 ? [theme.fg("text", theme.bold(clip(name, w - visibleWidth(range)))) + theme.fg("muted", range)] : []),
          ...(preview.error ? wrapTextWithAnsi(preview.error, w).map(line => theme.fg("warning", line))
            : text === undefined ? [theme.fg("muted", "Reading skill…")]
            : lines.slice(scroll.scrollTop, scroll.scrollTop + room).map(line => theme.fg("text", line)))];
      } else {
        const label = w >= 24 ? "Search skills: " : w >= 12 ? "Search: " : "";
        const status = notice ?? (loading ? "Loading skills…" : !available.length ? "No native skill commands in this session."
          : !items.length ? "No matching skills." : search.getValue().trim() ? `${items.length} matching skill${items.length === 1 ? "" : "s"}`
          : `${items.length} skill${items.length === 1 ? "" : "s"}`);
        const showStatus = h >= 4 || !items.length && h >= 2;
        const room = Math.max(0, h - 1 - Number(showStatus));
        const rowHeight = room >= 2 && w >= 24 ? 2 : 1;
        page = Math.max(1, Math.floor(room / rowHeight));
        listVisible = room > 0 && items.length > 0;
        const range = selectionRange(items.length, index, room, top, direction,
          { first: () => rowHeight, next: () => rowHeight, preserveStart: true });
        top = range.start;
        const rangeLabel = items.length > page && listVisible ? ` · ${top + 1}–${range.end}/${items.length}` : "";
        body = [theme.fg("muted", label) + theme.fg("text", search.render(w - visibleWidth(label))[0] ?? ""),
          ...(showStatus ? [theme.fg(notice ? "warning" : "muted", clip(status + rangeLabel, w))] : []),
          ...items.slice(top, range.end).flatMap((skill, offset) => [choiceRow(skill, w, theme, focused && top + offset === index, skill.key === selected?.key),
            ...(rowHeight === 2 ? [theme.fg("muted", `   ${clip(singleLine(skill.description), w - 3)}`)] : [])])];
      }
      return workspaceFrame(width, rows, chrome.render(body, line => theme.fg("borderMuted", line)), theme, placement, focused, budget);
    },
    handleInput(data) {
      if (disposed || !focused || isKeyRelease(data)) return;
      const key = parseKey(data);
      const back = matchesKey(data, "escape") || keys.matches(data, "tui.select.cancel");
      if (preview) {
        if ((back || key === "tab") && !isKeyRepeat(data)) { preview = undefined; focusSearch(); }
        else if (key === "up" || key === "down") scroll.scrollBy(key === "up" ? -1 : 1);
        else if (key === "pageUp" || key === "pageDown") scroll.scrollBy((key === "pageUp" ? -1 : 1) * Math.max(1, scroll.viewportHeight - 1));
        else if (matchesKey(data, "home")) scroll.scrollToStart();
        else if (matchesKey(data, "end")) scroll.scrollToEnd();
      } else if (back) {
        if (!isKeyRepeat(data)) done();
      } else if (key === "ctrl+x" && selected) {
        if (!isKeyRepeat(data)) done({});
      } else if (key === "tab" || key === "enter" || keys.matches(data, "tui.input.submit")) {
        const target = items[index];
        if (!target || !listVisible || isKeyRepeat(data)) return;
        if (key === "tab") openPreview(target);
        else {
          notice = skills.check(target);
          if (!notice) done({ skill: target });
        }
      } else if (key === "up" || key === "down" || key === "pageUp" || key === "pageDown" ||
          keys.matches(data, "tui.select.up") || keys.matches(data, "tui.select.down")) {
        direction = key === "up" || key === "pageUp" || keys.matches(data, "tui.select.up") ? -1 : 1;
        index = Math.max(0, Math.min(items.length - 1, index + direction * (key === "pageUp" || key === "pageDown" ? page : 1)));
      } else {
        const before = search.getValue();
        search.handleInput(data);
        if (search.getValue() !== before) rebuild();
      }
      redraw();
    },
  };
}
