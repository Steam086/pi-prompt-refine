import { stripVTControlCharacters } from "node:util";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { Input, ScrollView, isKeyRelease, isKeyRepeat, matchesKey, parseKey, sliceByColumn, truncateToWidth, visibleWidth,
  wrapTextWithAnsi, type Component, type Focusable, type KeybindingsManager, type TUI } from "@earendil-works/pi-tui";
import { rankSkills, readSkill, type NativeSkill, type createSkillSelections } from "../app/skills.js";
import { COMPACT_HINT_WIDTH, COMPACT_SEPARATOR_WIDTH, compactKey, fittingKeyHints, fittingStyledHints, formatKeyHint, hintSeparator, type KeyHint } from "../key-hints.js";
import { fittingHints, focusMarker, panelConfirmation, panelHeader } from "../panel-layout.js";
import { READING_WIDTH, sanitizeTerminalText } from "../presentation.js";
import { frameOnScreen } from "./frame-on-screen.js";
import { selectionRange } from "../selection-window.js";
import { quickPanelHeight, workspaceFrame, workspaceLayout, type PanelPlacement } from "../workspace-overlay.js";

const singleLine = (text: string) => sanitizeTerminalText(text).replace(/\s+/g, " ").trim();
const clip = (text: string, width: number) => truncateToWidth(text, width, width > 2 ? "…" : "");
const clipText = (text: string, width: number) => stripVTControlCharacters(clip(text, width));
const pad = (text: string, width: number) => text + " ".repeat(Math.max(0, width - visibleWidth(text)));

function sourceLabel(source: string): string {
  return source.replace(/^Temporary\b/, "Temp").replace(/ package$/, " pkg").replace(/^Unknown source$/, "Unknown");
}

function listName(name: string, width: number): string {
  const columns = visibleWidth(name);
  if (columns <= width || width < 16) return clipText(name, width);
  // Long names can share a namespace or prefix. Keep some of the differentiating suffix.
  const tail = Math.min(9, Math.floor(width / 3));
  return clipText(name, width - tail) + sliceByColumn(name, columns - tail, tail, true);
}

function listColumns(width: number, longestName: number, source: number) {
  const marker = width >= 10 ? 3 : width >= 3 ? 1 : 0;
  const content = width - marker;
  const wide = content >= Math.max(54, source + 42);
  const text = content - source - 4;
  const name = wide ? Math.min(Math.max(16, longestName), Math.floor(text * .44)) : content;
  return { marker, content, name, description: wide ? text - name : 0 };
}

export function skillEntry(name: string | undefined, width: number, theme: Theme): string {
  const label = formatKeyHint(["s", "Skill"], theme);
  if (width <= visibleWidth(label) + 2) return clip(label, width);
  return label + "  " + theme.fg(name ? "text" : "muted", clip(name ? singleLine(name) : "None selected", width - visibleWidth(label) - 2));
}

function choiceRow(skill: NativeSkill, columns: ReturnType<typeof listColumns>, width: number, theme: Theme, focused: boolean, selected: boolean): string {
  const { marker, content, name: nameWidth, description } = columns;
  const name = singleLine(skill.name);
  const source = sourceLabel(skill.source);
  const sourceWidth = visibleWidth(source);
  const showSource = description > 0 || visibleWidth(name) + sourceWidth + 2 <= content;
  const shownName = listName(name, description ? nameWidth : content - (showSource ? sourceWidth + 2 : 0));
  const check = selected ? theme.fg("text", "✓") : " ";
  const cursor = marker === 3 ? focusMarker(focused, theme, 1) + check + " "
    : marker ? (focused ? focusMarker(true, theme, 1) : check) : "";
  const label = theme.fg("text", focused ? theme.bold(shownName) : shownName);
  const summary = description ? "  " + theme.fg("muted", clipText(singleLine(skill.description), description)) : "";
  const main = cursor + (summary ? pad(label, nameWidth) : label) + summary;
  const row = showSource ? pad(main, width - sourceWidth) + theme.fg("muted", source) : pad(main, width);
  return focused ? theme.bg("selectedBg", row) : row;
}

function focusedDetails(skill: NativeSkill, width: number, height: number, theme: Theme): string[] {
  const guide = theme.fg("borderMuted", "│ ");
  const room = Math.min(READING_WIDTH, width - visibleWidth(guide));
  const name = singleLine(skill.name);
  const source = ` · ${skill.source}`;
  const provenance = visibleWidth(name + source) <= room ? theme.fg("muted", source) : "";
  const description = singleLine(skill.description);
  const lines = description ? wrapTextWithAnsi(description, room) : [];
  const visible = lines.slice(0, height - 1);
  if (visible.length && lines.length > visible.length) visible[visible.length - 1] =
    stripVTControlCharacters(truncateToWidth(visible.at(-1)!, room - 1, "")) + "…";
  return [guide + theme.fg("text", theme.bold(clipText(name, room))) + provenance,
    ...Array.from({ length: height - 1 }, (_, i) => guide + theme.fg("muted", visible[i] ?? ""))];
}

function searchLine(search: Input, status: string, width: number, theme: Theme): string {
  const badge = status && width - visibleWidth(status) >= 12 ? status : "";
  const left = width - (badge ? visibleWidth(badge) + 2 : 0);
  const label = left >= 16 ? "Search: " : "";
  return theme.fg("muted", label) + theme.fg("text", search.render(left - visibleWidth(label))[0] ?? "")
    + (badge ? theme.fg("muted", `  ${badge}`) : "");
}

function pickerActions(width: number, count: number, room: number, theme: Theme, focused: boolean, selected: boolean, preview: boolean): string {
  const compact = width < (selected && !preview ? 34 : 24);
  const compactKeys = width < COMPACT_HINT_WIDTH;
  const separator = hintSeparator(width < COMPACT_SEPARATOR_WIDTH);
  const back: KeyHint = ["Esc", preview ? (width >= 17 ? "Back" : "") : !compact && (!selected || width >= 46) ? "Back" : ""];
  if (preview) return fittingKeyHints([back, ["↑↓", "Scroll"], ["PgUp/PgDn", "Page"]], width, theme, separator);
  const canBrowse = count > 0 && room > 0;
  const select = compactKeys ? (width >= 14 ? "↵ Select" : "↵") : "Enter Select";
  const clear: KeyHint[] = selected ? [[compactKey("Ctrl+X", compactKeys), width >= 58 ? "Clear skill" : width >= 17 ? "Clear" : ""]] : [];
  const apply: KeyHint[] = canBrowse ? [[compactKey("Ctrl+S", compactKeys), "Apply"]] : [];
  const open: KeyHint[] = canBrowse ? [["Tab", width >= (selected ? 70 : 58) ? "Preview" : ""]] : [];
  const navigation: KeyHint[] = canBrowse && count > 1 ? [["↑↓", width >= 49 ? "Move" : ""]] : [];
  if (canBrowse && count > room) navigation.push(["PgUp/PgDn", "Page"]);
  return fittingStyledHints([...(canBrowse ? [{ key: "Enter", text: theme.fg(focused ? "accent" : "muted", theme.bold(select)), role: "primary" as const }] : []),
    ...[back, ...apply, ...(width < 58 ? [...clear, ...open] : [...open, ...clear]), ...navigation]
      .map(hint => ({ key: hint[0], text: formatKeyHint(hint, theme) }))],
  width, theme.fg("muted", separator));
}

interface PickerOptions {
  tui: TUI;
  theme: Theme;
  keys: KeybindingsManager;
  placement: PanelPlacement;
  selected?: NativeSkill;
  skills: Pick<ReturnType<typeof createSkillSelections>, "list" | "check" | "usage">;
  apply(skill: NativeSkill): string | undefined;
  done(selection?: { skill?: NativeSkill }): void;
}

export function mountSkillPicker({ tui, theme, keys, placement, selected, skills, apply, done }: PickerOptions):
  Component & Focusable & { dispose(): void } {
  let focused = false, disposed = false;
  const redraw = () => { if (!disposed) tui.requestRender(); };
  const search = new Input({ prompt: "", placeholder: "Type to filter", placeholderStyle: text => theme.fg("muted", text) });
  const scroll = new ScrollView({ render: () => [], invalidate() {} });
  let loadNotice: string | undefined, actionNotice: string | undefined;
  let available: NativeSkill[] = [], items: NativeSkill[] = [];
  let longestName = 0, longestSource = 0;
  let usage = new Map<string, number>();
  let loading = true;
  let index = 0, top = 0, page = 1, listVisible = false, direction = 1;
  let preview: { skill: NativeSkill; text?: string; error?: string; wrap?: { width: number; lines: string[] } } | undefined;
  let applying: NativeSkill | undefined;
  let confirmation: { rows: number; columns: number; lines: string[] } | undefined;
  const focusSearch = () => { search.focused = focused && !preview && !applying; };
  const rebuild = () => { index = top = 0; items = rankSkills(available, search.getValue(), usage); };
  void Promise.allSettled([skills.list(), skills.usage()]).then(([catalog, counts]) => {
    if (disposed) return;
    if (catalog.status === "fulfilled") {
      available = catalog.value;
      for (const skill of available) {
        longestName = Math.max(longestName, visibleWidth(singleLine(skill.name)));
        longestSource = Math.max(longestSource, visibleWidth(sourceLabel(skill.source)));
      }
    }
    if (counts.status === "fulfilled") usage = counts.value;
    loadNotice = catalog.status === "rejected" ? "Could not read Pi's skill commands."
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
      const base = workspaceLayout(width, rows, placement, budget);
      if (applying) {
        const w = base.innerWidth;
        const question = w >= 24 ? "Apply skill to editor?" : "Apply skill?";
        const command = wrapTextWithAnsi(singleLine(applying.command), w);
        const confirm: KeyHint = ["y", "Apply"];
        const back: KeyHint = ["Esc", w >= 24 ? "Back" : ""];
        const fits = command.length + 2 <= base.height - base.topSeparatorHeight && visibleWidth(question) <= w &&
          visibleWidth(formatKeyHint(confirm, theme) + " · " + formatKeyHint(back, theme)) <= w;
        const hints = fittingKeyHints(fits ? [confirm, back] : [back], w, theme);
        const body = panelConfirmation(base, theme.fg("accent", theme.bold(fits ? question : "Resize to confirm")), hints,
          command.map(line => theme.fg("text", line)), line => theme.fg("borderMuted", line));
        const lines = workspaceFrame(width, rows, body, theme, placement, focused, budget);
        confirmation = fits ? { rows, columns: tui.terminal.columns, lines } : undefined;
        return lines;
      }
      // At three rows, spend the title row on the focused item instead.
      const layout = !preview && base.height === 3 ? { ...base, headerHeight: 0, bodyHeight: base.bodyHeight + 1 } : base;
      const w = layout.innerWidth;
      const title = theme.fg(focused ? "accent" : "muted", theme.bold(`${focused ? "▪ " : "  "}Refine`)) + theme.fg("muted", " · ")
        + theme.fg("text", preview ? "Skill preview" : "Skill picker");
      const bodyHeight = layout.bodyHeight + Math.max(0, layout.headerHeight - 1);
      const detailHeight = w >= 18 && bodyHeight >= 7 ? (bodyHeight >= 9 ? 3 : 2) : 0;
      const notice = actionNotice ?? loadNotice;
      const warningRow = !!notice && !detailHeight && bodyHeight >= 3;
      const room = Math.max(0, bodyHeight - 1 - detailHeight - Number(warningRow));
      const actions = pickerActions(w, items.length, room, theme, focused, !!selected, !!preview);
      const chrome = panelHeader(layout, [clip(title, w)], [], actions);
      const h = chrome.layout.bodyHeight;
      let body: string[];
      if (preview) {
        const name = clip(`${singleLine(preview.skill.name)} · ${preview.skill.source}`, w);
        const text = preview.text;
        const wrapWidth = Math.min(w, READING_WIDTH);
        if (text !== undefined && preview.wrap?.width !== wrapWidth) preview.wrap = { width: wrapWidth,
          lines: sanitizeTerminalText(text).split("\n").flatMap(line => wrapTextWithAnsi(line, wrapWidth)) };
        const lines = preview.wrap?.lines ?? [];
        const documentHeight = h - Number(h > 1);
        scroll.updateLayout(lines.length, documentHeight, redraw);
        const count = lines.length > documentHeight ? `  ${scroll.scrollTop + 1}–${scroll.scrollTop + documentHeight}/${lines.length}` : "";
        const range = w >= visibleWidth(count) + 10 ? count : "";
        body = [...(h > 1 ? [theme.fg("text", theme.bold(clip(name, w - visibleWidth(range)))) + theme.fg("muted", range)] : []),
          ...(preview.error ? wrapTextWithAnsi(preview.error, w).map(line => theme.fg("warning", line))
            : text === undefined ? [theme.fg("muted", "Reading skill…")]
            : lines.slice(scroll.scrollTop, scroll.scrollTop + documentHeight).map(line => theme.fg("text", line)))];
      } else {
        page = Math.max(1, room);
        listVisible = room > 0 && items.length > 0;
        const range = selectionRange(items.length, index, room, top, direction,
          { first: () => 1, next: () => 1, preserveStart: true });
        top = range.start;
        if (!items.length) {
          const status = notice ?? (loading ? "Loading skills…" : available.length ? "No matching skills." : "No native skill commands in this session.");
          body = [searchLine(search, h === 1 ? (loading ? "Loading…" : available.length ? "No matches" : "No skills") : "", w, theme),
            theme.fg(notice ? "warning" : "muted", clipText(status, w))];
        } else {
          const gap = w >= 30 ? " / " : "/";
          const total = search.getValue().trim() ? (items.length === 1 ? "1 match" : `${items.length} matches`)
            : items.length === 1 ? "1 skill" : `${items.length} skills`;
          const count = room > 0 && items.length > room ? `${top + 1}–${range.end}${gap}${items.length}` : total;
          const status = notice && !warningRow && !detailHeight ? (actionNotice ? "Unavailable" : "Ranking unavailable") : count;
          const columns = listColumns(w, longestName, longestSource);
          const list = items.slice(top, range.end).map((skill, offset) => choiceRow(skill, columns, w, theme, focused && top + offset === index, skill.key === selected?.key));
          const detail = detailHeight ? (notice ? wrapTextWithAnsi(notice, w).slice(0, detailHeight).map(line => theme.fg("warning", line))
            : focusedDetails(items[index]!, w, detailHeight, theme)) : [];
          body = [searchLine(search, status, w, theme), ...list, ...Array<string>(room - list.length).fill(""),
            ...(warningRow ? [theme.fg("warning", clipText(notice, w))] : []), ...detail];
        }
      }
      return workspaceFrame(width, rows, chrome.render(body, line => theme.fg("borderMuted", line)), theme, placement, focused, budget);
    },
    handleInput(data) {
      if (disposed || !focused || isKeyRelease(data)) return;
      const key = parseKey(data);
      const back = matchesKey(data, "escape") || keys.matches(data, "tui.select.cancel");
      if (applying) {
        if (isKeyRepeat(data)) return;
        if (back) applying = undefined;
        else if (key === "y" && confirmation?.rows === tui.terminal.rows && confirmation.columns === tui.terminal.columns &&
            (placement !== "dock" || frameOnScreen(tui, confirmation.lines))) {
          actionNotice = apply(applying);
          applying = undefined;
        }
        focusSearch();
      } else if (preview) {
        if ((back || key === "tab") && !isKeyRepeat(data)) { preview = undefined; focusSearch(); }
        else if (key === "up" || key === "down") scroll.scrollBy(key === "up" ? -1 : 1);
        else if (key === "pageUp" || key === "pageDown") scroll.scrollBy((key === "pageUp" ? -1 : 1) * Math.max(1, scroll.viewportHeight - 1));
        else if (matchesKey(data, "home")) scroll.scrollToStart();
        else if (matchesKey(data, "end")) scroll.scrollToEnd();
      } else if (back) {
        if (!isKeyRepeat(data)) done();
      } else if (key === "ctrl+x" && selected) {
        if (!isKeyRepeat(data)) done({});
      } else if (key === "tab" || key === "ctrl+s" || key === "enter" || keys.matches(data, "tui.input.submit")) {
        const target = items[index];
        if (!target || !listVisible || isKeyRepeat(data)) return;
        if (key === "tab") openPreview(target);
        else if (key === "ctrl+s") {
          applying = target;
          confirmation = undefined;
          focusSearch();
        } else {
          actionNotice = skills.check(target);
          if (!actionNotice) done({ skill: target });
        }
      } else if (key === "up" || key === "down" || key === "pageUp" || key === "pageDown" ||
          keys.matches(data, "tui.select.up") || keys.matches(data, "tui.select.down")) {
        actionNotice = undefined;
        direction = key === "up" || key === "pageUp" || keys.matches(data, "tui.select.up") ? -1 : 1;
        index = Math.max(0, Math.min(items.length - 1, index + direction * (key === "pageUp" || key === "pageDown" ? page : 1)));
      } else {
        const before = search.getValue();
        search.handleInput(data);
        if (search.getValue() !== before) { actionNotice = undefined; rebuild(); }
      }
      redraw();
    },
  };
}
