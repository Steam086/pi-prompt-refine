import { getKeybindings, visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RefineHistory, type RefineRecord } from "../../src/history.js";
import { panelLayout } from "../../src/panel-layout.js";
import { sanitizeTerminalText } from "../../src/presentation.js";
import { TaskPanel } from "../../src/task-panel.js";
import { TaskContent } from "../../src/ui/task-content.js";
import { workspaceLayout } from "../../src/workspace-overlay.js";
import { getThemeByName } from "../support/pi-theme.js";
import { create, record, selectedTreeRow } from "../support/task-panel.js";

afterEach(() => vi.restoreAllMocks());
describe("prompt tree and inspection", () => {
  it("retains the visible top row when a new run arrives above it, including after reopening Usage", () => {
    const records = Array.from({ length: 32 }, (_, index) => record(index + 1));
    const f = create("dark", true, records);
    f.position.selectedId = 15;
    f.size.rows = 24;
    const layout = (width: number) => workspaceLayout(width, f.size.rows);
    const panel = () => new TaskPanel(f.actions, f.theme, () => f.size.rows, getKeybindings(), true, f.position, layout);
    const left = (view: TaskPanel) => view.render(100)
      .filter((line) => line.includes(f.theme.fg("muted", " │ ")))
      .map((line) => stripVTControlCharacters(line.split(f.theme.fg("muted", " │ "))[0]!));
    const opened = panel();
    const before = left(opened);
    const top = f.position.topRowKey;
    expect(before[1]).toMatch(/model-\d+/);
    expect(selectedTreeRow(opened.render(100), f.theme)).toContain("model-15");

    records.push(record(33));
    expect(left(opened)).toEqual(before);
    expect(left(opened)).toEqual(before);
    expect(left(panel())).toEqual(before);
    expect(f.position).toMatchObject({ selectedId: 15, topRowKey: top });
    expect(f.actions.run).not.toHaveBeenCalled();
  });

  it("reuses unchanged tree-row styling during navigation and displays live time without changing the projection", () => {
    const records = Array.from({ length: 30 }, (_, index) => record(index + 1));
    records[15]!.status = "generating";
    records[15]!.elapsedSeconds = undefined;
    records[15]!.candidate = undefined;
    const f = create("dark", true, records);
    const journal = new RefineHistory();
    journal.restore(records);
    f.position.selectedId = 16;
    f.size.rows = 60;
    let elapsed = 31;
    const content = new TaskContent(f.theme);
    const badge = vi.spyOn(content, "badge");
    const panel = new TaskPanel({ ...f.actions, records: () => journal.displaySnapshot("session"),
      elapsedSeconds: (id) => id === 16 ? elapsed : undefined }, f.theme, () => f.size.rows, getKeybindings(), true,
    f.position, (width) => workspaceLayout(width, f.size.rows), undefined, content);
    const frame = () => stripVTControlCharacters(panel.render(160).join("\n"));
    const snapshot = journal.displaySnapshot("session");
    const runningMeta = () => frame().split("\n").find((_, i, lines) => lines[i - 1]?.includes("├─ model-16"));
    expect(runningMeta()).toContain("│  openai-codex · 31s");
    panel.handleInput("\x1b[B");
    frame();
    panel.handleInput("\x1b[A");
    frame();
    badge.mockClear();
    elapsed = 32;
    expect(runningMeta()).toContain("│  openai-codex · 32s");
    expect(journal.displaySnapshot("session")).toBe(snapshot);
    expect(badge.mock.calls.every(([row]) => row.id === 16)).toBe(true);

    panel.handleInput("\x1b[B");
    frame();
    panel.handleInput("\x1b[A");
    frame();
    badge.mockClear();
    panel.handleInput("\x1b[B");
    frame();
    expect(badge.mock.calls.every(([row]) => row.id === 15)).toBe(true);
    expect(f.position.selectedId).toBe(15);
  });

  it.each(["dark", "light"])("emphasizes selection independently of reading focus and Ready status (%s)", (name) => {
    for (const original of [true, false]) {
      const f = create(name);
      f.records[0]!.input.draft = "Original 中文😀\x1b[2J";
      f.records[0]!.input.model.id = "模型😀";
      Object.assign(f.position, { selectedTaskId: original ? 1 : undefined, selectedId: 1 });
      vi.spyOn(f.theme, "bold").mockImplementation((text) => `\x1b[1m${text}\x1b[22m`);
      const fg = vi.spyOn(f.theme, "fg");
      const panel = new TaskPanel(f.actions, f.theme, () => f.size.rows, getKeybindings(), false, f.position,
        (width) => workspaceLayout(width, f.size.rows));
      for (const [width, rows] of [[40, 14], [100, 40], [160, 60]] as const) {
        f.size.rows = rows;
        fg.mockClear();
        const frame = panel.render(width);
        const active = selectedTreeRow(frame, f.theme)!;
        const cell = active.split(f.theme.fg("muted", " │ "))[0]!;
        if (width < 100) expect(cell).toContain(f.theme.fg("accent", f.theme.bold("›")));
        else expect(cell).not.toContain("›");
        expect(cell).toContain(f.theme.bg("selectedBg", "probe").split("probe")[0]);
        expect(fg.mock.calls.some(([token, value]) => token === "text" && value.includes("\x1b[1m") &&
          value.includes(original ? "Original 中文😀" : "模型😀"))).toBe(true);
        if (!original) {
          expect(cell).toContain(f.theme.fg("muted", "└─ "));
          expect(cell).toContain(f.theme.fg("success", "✓ Ready"));
          expect(cell).not.toContain(f.theme.fg("accent", "✓ Ready"));
        }
        // The selected surface spans the entire cell, including ANSI/Unicode
        // content and trailing padding, without swallowing the split divider.
        const layout = workspaceLayout(width, rows);
        const leftWidth = layout.innerWidth >= 72 ? Math.min(layout.innerWidth >= 120 ? 48 : 36, Math.floor(layout.innerWidth / 3)) : layout.innerWidth;
        expect(visibleWidth(cell)).toBe(layout.inset + leftWidth);
        expect(cell.slice(0, cell.indexOf("\x1b[49m"))).not.toContain("\x1b[0m");
        expect(frame.join("\n")).not.toContain("\x1b[2J");
        expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
        if (width >= 100) {
          panel.handleInput("\t");
          const reading = selectedTreeRow(panel.render(width), f.theme)!;
          expect(reading.split(f.theme.fg("muted", " │ "))[0]).toBe(cell);
          panel.handleInput("\x1b[B");
          expect(f.position.selectedId).toBe(1);
          expect(f.position.selectedTaskId).toBe(original ? 1 : undefined);
          panel.handleInput("\t");
        }
      }
      expect(f.actions.run).not.toHaveBeenCalled();
      expect(f.actions.activate).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    }
  });

  it.each(["dark", "light"])("keeps the selected Preview background on truncated text (%s)", (name) => {
    const run = record();
    run.input.draft = "原稿😀".repeat(30);
    run.input.model.provider = "provider-name-".repeat(8);
    const draft = { ...record(2, 2), status: "unsent" as const, candidate: undefined };
    draft.input.draft = "草稿😀".repeat(30);
    const f = create(name, false, [run, draft]);
    f.size.rows = 60;
    const panel = new TaskPanel(f.actions, f.theme, () => f.size.rows, getKeybindings(), false, f.position,
      (width) => workspaceLayout(width, f.size.rows));
    const divider = f.theme.fg("muted", " │ ");
    const selection = f.theme.bg("selectedBg", "probe").split("probe")[0];
    const expectSelectedEllipsis = (label: string, width = 160) => {
      const cell = panel.render(width).filter(line => line.includes(divider)).map(line => line.split(divider)[0]!)
        .find(line => line.includes("…") && stripVTControlCharacters(line).includes(label));
      expect(cell, label).toBeDefined();
      const beforeEllipsis = cell!.slice(0, cell!.lastIndexOf("…"));
      const background = beforeEllipsis.match(/\x1b\[(?:0|49|4[0-7]|10[0-7]|48;[\d;]+)m/g)?.at(-1);
      expect(background, label).toBe(selection);
    };

    expectSelectedEllipsis("provider-name");
    f.position.selectedTaskId = 1;
    expectSelectedEllipsis("原稿😀");
    expectSelectedEllipsis("▾ 原稿😀", 100);
    f.position.selectedTaskId = 2;
    expectSelectedEllipsis("草稿😀");
  });

  it.each(["dark", "light"])("scales current tree cells without filling Preview with earlier tasks (%s)", (name) => {
    const records = Array.from({ length: 24 }, (_, index) => record(index + 1));
    records[0]!.input.draft = "Original 中文😀\x1b[2J";
    records.push({ ...record(90, 9), archivedAt: 1 });
    const f = create(name, false, records);
    vi.spyOn(f.theme, "bold").mockImplementation((text) => `\x1b[1m${text}\x1b[22m`);
    const panel = new TaskPanel(f.actions, f.theme, () => f.size.rows, getKeybindings(), false, f.position,
      (width) => workspaceLayout(width, f.size.rows));
    const left = (frame: string[]) => frame.filter((line) => stripVTControlCharacters(line).includes(" │ "))
      .map((line) => line.split(f.theme.fg("muted", " │ "))[0]!);
    const selectedBg = f.theme.bg("selectedBg", "probe").split("probe")[0]!;
    for (const [width, height, spacious] of [[160, 60, true], [100, 40, false], [160, 14, false], [160, 60, true]] as const) {
      f.size.rows = height;
      const frame = panel.render(width);
      const cells = left(frame);
      const plain = cells.map(stripVTControlCharacters);
      const selectedAt = cells.findIndex((line) => line.includes(selectedBg) && stripVTControlCharacters(line).includes("model-1"));
      expect(plain[selectedAt]).toContain("model-1");
      expect(cells[selectedAt]).toContain(selectedBg);
      if (spacious) {
        expect(plain[selectedAt + 1]!.trim()).toBe("openai-codex · 23s");
        expect(cells[selectedAt + 1]).toContain(selectedBg);
        expect(plain[selectedAt + 2]!.trim()).toBe("");
        expect(visibleWidth(cells[0]!)).toBeGreaterThan(36);
      } else expect(plain.join("\n")).not.toContain("openai-codex · 23s");
      expect(stripVTControlCharacters(frame.join("\n"))).not.toContain("model-90");
      expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
      expect(frame).toHaveLength(workspaceLayout(width, height).height);
      expect(panel.render(width)).toEqual(frame);
      expect(f.position.selectedId).toBe(1);
    }
    // Larger cells still show neighbouring identities while scrolling a long tree.
    for (let id = 1; id <= 24; id++) {
      const plain = left(panel.render(160)).map(stripVTControlCharacters).join("\n");
      expect(plain).toMatch(new RegExp(`model-${id}(?!\\d)`));
      if (id < 24) expect(plain).toMatch(new RegExp(`model-${id + 1}(?!\\d)`));
      panel.handleInput("\x1b[A");
    }
    const original = left(panel.render(160));
    const titleAt = original.findIndex((line) => line.includes(selectedBg) && stripVTControlCharacters(line).includes("▾ Original"));
    expect(stripVTControlCharacters(original[titleAt]!)).toContain(`  ▾ ${sanitizeTerminalText(records[0]!.input.draft)}`);
    expect(stripVTControlCharacters(original[titleAt + 1]!)).toContain("├─ model-24");
    expect(original.join("\n")).not.toContain("\x1b[2J");
    expect(f.position.selectedTaskId).toBe(1);
    expect(f.actions.run).not.toHaveBeenCalled();
    expect(f.actions.activate).not.toHaveBeenCalled();
  });

  it.each(["dark", "light"])("connects spacious roots and siblings but leaves separate prompts and Unsent leaves unjoined (%s)", (name) => {
    const records = [record(1), record(2), { ...record(3, 2), archivedAt: 1 }, record(4, 3)];
    records[0]!.input.draft = "Original 中文😀\x1b[2J";
    records[2]!.input.draft = "Archive 中文😀";
    records[3]!.status = "unsent"; records[3]!.candidate = undefined;
    const f = create(name, true, records);
    f.size.rows = 60; f.position.selectedTaskId = 1;
    vi.spyOn(f.theme, "bold").mockImplementation((text) => `\x1b[1m${text}\x1b[22m`);
    const panel = new TaskPanel(f.actions, f.theme, () => f.size.rows, getKeybindings(), true, f.position,
      (width) => workspaceLayout(width, f.size.rows));
    const frame = panel.render(160);
    const cells = frame.filter((line) => line.includes(f.theme.fg("muted", " │ ")))
      .map((line) => line.split(f.theme.fg("muted", " │ "))[0]!);
    const plain = cells.map((line) => stripVTControlCharacters(line).slice(workspaceLayout(160, f.size.rows).inset).trimEnd());
    const root = plain.findIndex((line) => line === `  ▾ ${sanitizeTerminalText(records[0]!.input.draft)}`);
    expect(root).toBeGreaterThanOrEqual(0);
    expect(plain.slice(root - 2, root)).toEqual(["  ◦ Unsent · 本项目的原始要求", ""]);
    expect(plain[root + 1]).toContain("  ├─ model-2");
    expect(plain[root + 2]).toBe("  │  openai-codex · 23s");
    expect(plain[root + 3]).toContain("  └─ model-1");
    expect(plain.slice(root + 4, root + 8)).toEqual(["     openai-codex · 23s", "", "  ▾ Earlier · 1 prompt", "    ▾ Archive 中文😀"]);
    expect(plain[root + 8]).toContain("    └─ model-3");
    expect(plain[root + 9]).toBe("       openai-codex · 23s");
    expect(cells[root]).toContain(f.theme.bg("selectedBg", "probe").split("probe")[0]);
    expect(cells[root + 1]).toContain(f.theme.fg("muted", "├─ "));
    expect(frame.join("\n")).not.toContain("\x1b[2J");
    expect(frame.every((line) => visibleWidth(line) <= 160)).toBe(true);
    expect(f.position.selectedTaskId).toBe(1);
    expect(f.actions.run).not.toHaveBeenCalled();
    expect(f.actions.activate).not.toHaveBeenCalled();
  });

  it("distinguishes runs of the same model by effort while keeping provider disambiguation in compact rows", () => {
    const records = [record(1), record(2), record(3)];
    for (const run of records) run.input.model.id = "模型😀-luna";
    records[0]!.input.model.provider = "other";
    records[0]!.input.thinkingLevel = undefined;
    records[1]!.input.thinkingLevel = "high";
    const f = create("dark", false, records);
    f.size.rows = 60;
    const panel = new TaskPanel(f.actions, f.theme, () => f.size.rows, getKeybindings(), false, f.position,
      (width) => workspaceLayout(width, f.size.rows));
    const divider = f.theme.fg("muted", " │ ");
    const titles = (width: number) => panel.render(width).map((line) => stripVTControlCharacters(line.split(divider)[0]!))
      .filter((line) => /[├└]─/.test(line));
    expect(titles(160)).toEqual([
      expect.stringMatching(/├─ 模型😀-luna · xhigh +✓ Ready$/),
      expect.stringMatching(/├─ 模型😀-luna · high +✓ Ready$/),
      expect.stringMatching(/└─ 模型😀-luna +✓ Ready$/),
    ]);
    expect(titles(64)).toEqual([
      expect.stringMatching(/├─ 模型😀-luna · xhigh · openai-codex +✓ Ready$/),
      expect.stringMatching(/├─ 模型😀-luna · high · openai-codex +✓ Ready$/),
      expect.stringMatching(/└─ 模型😀-luna · other +✓ Ready$/),
    ]);
    const narrow = titles(48);
    expect(narrow).toHaveLength(3);
    expect(narrow.every((line) => !/#\d|high/.test(line) && line.endsWith("✓ Ready"))).toBe(true);
    expect(narrow[0]).toContain("模型😀-luna · openai-codex");
    expect(f.position.selectedId).toBe(1);
  });

  it.each(["dark", "light"])("keeps offscreen-parent guides aligned through scrolling and compact resize (%s)", (name) => {
    const f = create(name, true, Array.from({ length: 36 }, (_, index) => record(index + 1)));
    f.position.selectedId = 13;
    const panel = new TaskPanel(f.actions, f.theme, () => f.size.rows, getKeybindings(), true, f.position,
      (width) => workspaceLayout(width, f.size.rows));
    for (const [width, height, spacious] of [[160, 60, true], [100, 40, false], [45, 14, false], [160, 14, false], [160, 40, true]] as const) {
      f.size.rows = height;
      const frame = panel.render(width);
      const plain = frame.map(stripVTControlCharacters);
      const activeAt = frame.indexOf(selectedTreeRow(frame, f.theme)!);
      expect(plain[activeAt]).toContain("├─ model-13");
      expect(activeAt).toBeGreaterThanOrEqual(0);
      if (spacious) {
        const left = frame.filter((line) => line.includes(f.theme.fg("muted", " │ ")))
          .map((line) => stripVTControlCharacters(line.split(f.theme.fg("muted", " │ "))[0]!));
        expect(left.join("\n")).not.toContain("Original prompt");
        expect(plain[activeAt + 1]).toContain("  │  openai-codex");
        expect(plain[activeAt + 2]).toContain("  ├─ model-12");
        expect(frame[activeAt]).toContain(f.theme.fg("muted", "├─ "));
      } else expect(plain[activeAt + 1]).not.toContain("  │  openai-codex");
      expect(f.position.selectedId).toBe(13);
      expect(frame).toHaveLength(workspaceLayout(width, height).height);
      expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
      expect(panel.render(width)).toEqual(frame);
    }
    panel.handleInput("\x1b[B");
    expect(f.position.selectedId).toBe(12);
    panel.handleInput("\x1b[A");
    expect(f.position.selectedId).toBe(13);
    expect(f.actions.run).not.toHaveBeenCalled();
    expect(f.actions.activate).not.toHaveBeenCalled();
  });

  it.each(["dark", "light"])("keeps Earlier muted and regular across selection and expansion (%s)", (name) => {
    const records = [record(1), { ...record(2, 2), archivedAt: 1 }, { ...record(3, 3), archivedAt: 1 }];
    const f = create(name, false, records);
    vi.spyOn(f.theme, "bold").mockImplementation((text) => `\x1b[1m${text}\x1b[22m`);
    const check = (width: number, symbol: string, selected: boolean) => {
      const frame = f.panel.render(width);
      const row = frame.find((line) => stripVTControlCharacters(line).includes(`${symbol} Earlier`))!;
      expect(row).toBeDefined();
      expect(row).toContain(f.theme.fg("muted", `${symbol} Earlier`));
      expect(row).toContain(f.theme.fg("muted", " · "));
      expect(row).toContain(f.theme.fg("muted", "2 prompts"));
      expect(row).not.toContain(f.theme.bold(`${symbol} Earlier`));
      expect(row.includes(f.theme.getBgAnsi("selectedBg"))).toBe(selected);
      expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
    };
    for (const width of [45, 100, 160]) check(width, "▸", false);
    f.panel.handleInput("\x1b[B");
    for (const width of [45, 100, 160]) check(width, "▸", true);
    f.panel.handleInput("\r");
    for (const width of [45, 100, 160]) check(width, "▾", true);
    f.panel.handleInput("\r");
    check(100, "▸", true);
    expect(f.actions.run).not.toHaveBeenCalled();
    expect(f.actions.activate).not.toHaveBeenCalled();
  });

  it.each(["dark", "light"])("keeps model identities neutral and archived statuses semantic (%s)", (name) => {
    const records = [record(1), record(2), record(3), record(4)];
    records[1]!.status = "error"; records[1]!.error = "timeout";
    records[2]!.status = "generating";
    records[3]!.status = "cancelled";
    for (const record of records) record.archivedAt = 1;
    const { panel, theme } = create(name, true, records);
    const fg = vi.spyOn(theme, "fg");
    const lines = panel.render(100);
    for (const record of records) {
      const row = lines.find((line) => /[├└]/.test(stripVTControlCharacters(line)) && stripVTControlCharacters(line).includes(record.input.model.id))!;
      expect(row).toBeDefined();
      expect(fg.mock.calls.some(([color, value]) => color === "text" && value.includes(record.input.model.id))).toBe(true);
      expect(row.split(theme.fg("muted", " │ "))[0]).toContain(theme.getFgAnsi("text") + record.input.model.id);
      expect(row).toContain(theme.fg("muted", record.id === 1 ? "└─ " : "├─ "));
    }
    for (const [color, badge] of [["success", "✓ Ready"], ["error", "! Timed out"], ["accent", "◌ Refining"], ["muted", "× Cancelled"]] as const) {
      expect(lines.join("\n")).toContain(theme.fg(color, badge));
    }
    expect(lines.map(stripVTControlCharacters).filter(line => line.includes("Earlier"))).toEqual([
      expect.stringContaining("▾ Earlier · 1 active"),
    ]);
  });

  it.each(["dark", "light"])("keeps neighbouring runs visible without moving the action target on resize (%s)", (name) => {
    const f = create(name, false, Array.from({ length: 24 }, (_, i) => record(24 - i)));
    for (const [width, rows] of [[100, 40], [45, 14], [100, 20]]) {
      f.size.rows = rows!; f.position.selectedTaskId = undefined; f.position.selectedId = 24;
      for (let id = 24; id >= 1; id--) {
        const frame = f.panel.render(width!);
        const left = frame.map((line) => stripVTControlCharacters(line).split("│")[0]).join("\n");
        expect(left).toMatch(new RegExp(`model-${id}(?!\\d)`));
        if (id > 1) expect(left).toMatch(new RegExp(`model-${id - 1}(?!\\d)`));
        const active = selectedTreeRow(frame, f.theme)!;
        expect(active).toContain(f.theme.bg("selectedBg", "probe").split("probe")[0]);
        expect(frame.every((line) => visibleWidth(line) <= width!)).toBe(true);
        expect(f.panel.render(width!)).toEqual(frame);
        expect(f.position.selectedId).toBe(id);
        f.panel.handleInput("\x1b[B");
      }
      for (let id = 2; id <= 24; id++) {
        f.panel.handleInput("\x1b[A");
        const left = f.text(width!).split("\n").map((line) => line.split("│")[0]).join("\n");
        expect(f.position.selectedId).toBe(id);
        if (id < 24) expect(left).toMatch(new RegExp(`model-${id + 1}(?!\\d)`));
      }
    }
    expect(f.actions.activate).not.toHaveBeenCalled();
    expect(f.actions.run).not.toHaveBeenCalled();
  });

  it.each(["dark", "light"])("follows only an explicitly submitted run in %s, including queued starts and resize", (name) => {
    for (const usage of [false, true]) for (const status of ["generating", "queued"] as const) {
      const draft = record(2, 2);
      draft.status = "unsent"; draft.candidate = undefined;
      draft.input.draft = "Draft 中文😀\x1b[2J";
      const f = create(name, usage, [draft, record(1)]);
      Object.assign(f.position, { selectedTaskId: 2, scroll: 8, scrolls: { "task-2": 8 } });
      f.actions.run.mockImplementation(() => { draft.status = status; });
      f.panel.handleInput("\r");
      expect(f.actions.run).toHaveBeenCalledExactlyOnceWith(2);
      expect(f.position.selectedId).toBe(2);
      expect(f.position.selectedTaskId).toBeUndefined();
      expect(f.position.scroll).toBe(0);
      expect(f.position.scrolls?.["task-2"]).toBe(8);
      for (const [width, rows] of [[100, 40], [40, 12], [120, 50]]) {
        f.size.rows = rows!;
        const lines = f.panel.render(width!);
        expect(lines.length).toBeLessThanOrEqual(rows!);
        for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(width!);
        const selected = selectedTreeRow(lines, f.theme)!;
        expect(stripVTControlCharacters(selected)).toContain("└─ model-2");
        const selectionStyle = f.theme.bg("selectedBg", "probe").split("probe")[0]!;
        expect(selectionStyle).toMatch(/\x1b\[/);
        expect(selected).toContain(selectionStyle);
        expect(lines.join("\n")).not.toContain("\x1b[2J");
      }
      f.panel.handleInput("\x1b[B"); // Browse another original before completion.
      const position = structuredClone(f.position);
      draft.status = "generated"; draft.candidate = record(2, 2).candidate;
      f.panel.render(100);
      expect(f.position).toEqual(position);
      expect(f.actions.activate).not.toHaveBeenCalled();
    }
  });

  it("keeps the Unsent original selected when explicit startup is rejected", () => {
    const draft = record(); draft.status = "unsent"; draft.candidate = undefined;
    const f = create("dark", false, [draft]);
    Object.assign(f.position, { selectedTaskId: draft.taskId, scroll: 3 });
    f.panel.handleInput("\r");
    expect(f.actions.run).toHaveBeenCalledExactlyOnceWith(draft.id);
    expect(f.position.selectedTaskId).toBe(draft.taskId);
    expect(f.position.scroll).toBe(3);
    expect(selectedTreeRow(f.panel.render(100), f.theme)).toContain("◦ Unsent");
  });

  it("orders current and Earlier tasks and runs newest first, keeps archived work last and preserves selection", () => {
    const older = { ...record(9, 3), archivedAt: 1 };
    const { panel, position, records, text } = create("dark", true, [record(1), record(2, 2), record(3), older]);
    const output = text();
    const left = output.split("\n").filter((line) => line.includes(" │ ")).map((line) => line.split(" │ ")[0]).join("\n");
    expect(left.indexOf("model-3")).toBeLessThan(left.indexOf("model-1"));
    expect(left.indexOf("model-1")).toBeLessThan(left.indexOf("model-2"));
    expect(left.indexOf("model-2")).toBeLessThan(left.indexOf("model-9"));
    records.push(record(10, 4));
    expect(text()).toContain("Result 1");
    expect(position.selectedId).toBe(1);
    records[0]!.archivedAt = 1;
    expect(text()).not.toContain("Uses earlier conversation context");
    expect(text()).toContain("Earlier ·");
    panel.handleInput("\r");
    let details = "";
    for (let i = 0; i < 6; i++) { details += text(80); panel.handleInput("\x1b[6~"); }
    expect(details).toContain("Earlier");
    for (let i = 0; i < 6; i++) panel.handleInput("\x1b[5~");
    const fg = vi.spyOn(getThemeByName("dark")!, "fg");
    expect(text()).toContain("正文 中文😀");
    expect(fg).not.toHaveBeenCalledWith("dim", records[0]!.candidate!.text);
  });

  it.each(["dark", "light"])("keeps archived and restored trees out of Preview, including stale remembered selections (%s)", (name) => {
    const old = { ...record(9, 3), archivedAt: 1 };
    const restored = { ...record(10, 4), archivedAt: 2, input: { ...record(10, 4).input, contextUnavailable: true } };
    const f = create(name, false, [old, restored, record(2, 2)]);
    expect(f.text()).toContain("model-2");
    expect(f.text()).not.toContain("model-9");
    expect(f.text()).not.toContain("model-10");
    expect(f.position.selectedTaskId).toBe(2);
    f.panel.handleInput("\x1b[B"); f.panel.handleInput("a");
    expect(f.actions.accept).toHaveBeenCalledExactlyOnceWith(2);
    const usage = create(name, true, f.records);
    expect(usage.text()).toContain("Earlier ·");
    expect(usage.text()).toContain("model-9");
    expect(usage.text()).toContain("model-10");
  });

  it.each(["dark", "light"])("retains only an open archived view until explicit Back, without following late completions (%s)", (name) => {
    for (const inspecting of [false, true]) {
      const f = create(name, false, [record(1), record(2, 2)]);
      f.text(); // Establish a live viewing target, not merely a stale saved position.
      if (inspecting) f.panel.handleInput("\r");
      const archived = f.records[0]!;
      archived.archivedAt = 1;
      f.records[1]!.archivedAt = 1;
      f.records.push(record(3, 3));
      const saved = structuredClone(f.position);
      for (const [width, rows] of [[100, 40], [40, 24], [20, 12], [100, 40]]) {
        f.size.rows = rows!;
        const frame = f.panel.render(width!);
        expect(frame.every((line) => visibleWidth(line) <= width!)).toBe(true);
        expect(f.position.selectedId).toBe(saved.selectedId);
        expect(f.position.selectedTaskId).toBe(saved.selectedTaskId);
        expect(f.position.scroll).toBe(saved.scroll);
        if (width! >= 40) {
          expect(stripVTControlCharacters(frame.join("\n"))).toContain("Earlier");
          expect(stripVTControlCharacters(frame.join("\n"))).toContain("Result 1");
          if (width! >= 100) expect(frame.join("\n")).toContain(f.theme.fg("text", "#1 model-1"));
        }
      }
      f.records[1]!.candidate!.text = "Late old result";
      expect(f.text()).not.toContain("Late old result");
      expect(f.text()).not.toContain("model-2");
      f.panel.handleInput("a");
      expect(f.actions.accept).toHaveBeenCalledExactlyOnceWith(1);
      f.panel.handleInput("\x1b");
      expect(f.text()).toContain("model-3");
      expect(f.text()).not.toContain("Earlier · kept open");
      expect(f.position.selectedId).toBe(3);
      expect(f.actions.run).not.toHaveBeenCalled();
    }
  });

  it("exposes archived background work in Usage without restoring it to Preview", () => {
    const running: RefineRecord = { ...record(1), archivedAt: 1, status: "generating", candidate: undefined };
    const f = create("dark", false, [running, record(2, 2)]);
    expect(f.text()).toMatch(/1 (?:active|running \/ queued)/);
    expect(f.text()).not.toContain("Refine model:");
    expect(f.text()).not.toContain("model-1");
    f.panel.openEarlier(true);
    f.panel.handleInput("\x1b[B"); // Earlier original → running child.
    f.panel.handleInput("x");
    expect(f.actions.stop).toHaveBeenCalledExactlyOnceWith(1);
    f.panel.handleInput("\x1b[A"); f.panel.handleInput("\x1b[A");
    f.panel.handleInput("\r"); // Collapse Earlier.
    f.panel.handleInput("\x1b[A"); f.panel.handleInput("\x1b[A");
    running.status = "generated";
    running.candidate = record(1).candidate;
    expect(f.text()).not.toContain("1 running / queued");
    expect(f.text()).toContain("model-2");
    expect(f.position.selectedId).toBe(2);
  });

  it("keeps the mixed tree split and row density when Earlier focus moves to an Unsent with a quota hint", () => {
    const archived: RefineRecord = { ...record(2, 2), archivedAt: 1, status: "unsent", candidate: undefined };
    const f = create("dark", false, [record(), archived]);
    const panel = new TaskPanel({ ...f.actions, showOptimizerQuota: () => true }, f.theme, () => f.size.rows,
      getKeybindings(), false, f.position, width => workspaceLayout(width, f.size.rows));
    const render = () => panel.render(120);
    const divider = f.theme.fg("muted", " │ ");
    const tree = (frame: string[]) => frame.filter(line => line.includes(divider))
      .map(line => stripVTControlCharacters(line.split(divider)[0]!));
    const initial = render();
    expect(selectedTreeRow(initial, f.theme)).toContain("model-1");
    expect(initial.join("\n")).toContain("Result 1");
    panel.handleInput("\x1b[B");
    const collapsed = render();
    expect(selectedTreeRow(collapsed, f.theme)).toContain("▸ Earlier");
    expect(collapsed.join("\n")).not.toContain("Result 1");
    panel.handleInput("\r");
    const expanded = render();
    const earlier = tree(expanded).findIndex(line => line.includes("▾ Earlier"));
    expect(earlier).toBeGreaterThanOrEqual(0);
    expect(tree(expanded)[earlier + 1]).toContain("◦ Unsent · 本项目的原始要求");
    expect(expanded.join("\n")).not.toContain("May use optimizer quota");

    panel.handleInput("\x1b[B");
    const selected = render();
    expect(selected.join("\n")).toContain(f.theme.fg("warning", "May use optimizer quota or incur charges"));
    expect(tree(selected)[earlier + 1]).toContain("◦ Unsent · 本项目的原始要求");
    expect(selectedTreeRow(selected, f.theme)).toContain("◦ Unsent");
    expect(f.position.selectedTaskId).toBe(archived.taskId);
    panel.handleInput("\x1b[A");
    expect(render()).toEqual(expanded);
    panel.handleInput("\r");
    expect(render()).toEqual(collapsed);
    expect(f.actions.run).not.toHaveBeenCalled();
  });

  it("pages by visible entries, not by physical rows, across the Earlier heading and group gaps", () => {
    const records = Array.from({ length: 14 }, (_, i) => {
      const id = 14 - i;
      const source = record(id, id);
      return { ...source, archivedAt: i || undefined, input: { ...source.input, draft: `Draft ${id}` } };
    });
    const f = create("dark", true, records);
    const panel = new TaskPanel(f.actions, f.theme, () => f.size.rows, getKeybindings(), true, f.position,
      width => workspaceLayout(width, f.size.rows));
    const render = () => stripVTControlCharacters(panel.render(120).join("\n"));
    const initial = render();
    expect(initial).toMatch(/└─ model-10 · xhigh +✓ Ready[^\n]*\n[^\n]*openai-codex · 23s/);
    expect(initial).toContain("Draft 9");
    expect(initial).not.toContain("model-9");
    expect(initial).not.toContain("Draft 8");
    f.size.rows = 44;
    const expanded = render();
    expect(expanded).toContain("Draft 8");
    expect(expanded).not.toContain("model-8");
    expect(render()).toBe(expanded);
    panel.handleInput("\x1b[6~");
    expect(selectedTreeRow(panel.render(120), f.theme)).toContain("▾ Draft 7");
    expect(f.position.selectedTaskId).toBe(7);
  });

  it.each([[85, 40], [46, 40], [85, 12], [46, 12]])("keeps the current draft in place when an archived run finishes at %i × %i", (width, rows) => {
    const current: RefineRecord = { ...record(2, 2), status: "unsent", candidate: undefined };
    const archived: RefineRecord = { ...record(), archivedAt: 1, status: "generating", candidate: undefined };
    const f = create("dark", false, [current, archived]);
    f.size.rows = rows;
    Object.assign(f.actions, { launchModel: () => "stub-model", preferences: undefined });
    const render = () => f.panel.render(width).map(stripVTControlCharacters);
    const running = render();
    archived.status = "generated";
    archived.candidate = record().candidate;
    const settled = render();
    const taskRow = (frame: string[]) => frame.findIndex((line) => line.includes("◦ Unsent"));
    expect(taskRow(running)).toBeGreaterThan(0);
    expect(taskRow(settled)).toBe(taskRow(running));
    expect(settled[taskRow(settled)]).toBe(running[taskRow(running)]);
    const hintRow = (frame: string[]) => frame.findIndex((line) => line.includes("▸ Earlier"));
    expect(hintRow(settled)).toBe(hintRow(running));
    expect(running[hintRow(running)]).toMatch(/1 (?:active|running \/ queued)/);
    expect(settled[hintRow(settled)]).not.toMatch(/active|running \/ queued/);
    for (const frame of [running, settled]) {
      const modelRow = frame.findIndex((line) => line.includes("stub-model"));
      expect(modelRow).toBeGreaterThan(0);
      expect(hintRow(frame)).toBeGreaterThan(modelRow);
      expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
    }
    expect(f.position.selectedTaskId).toBe(current.taskId);
  });

  it("does not submit or edit an Unsent whose open view has just been archived", () => {
    for (const expanded of [false, true]) {
      const source: RefineRecord = { ...record(), status: "unsent", candidate: undefined };
      const f = create("dark", expanded, [source]);
      f.text(); source.archivedAt = 1;
      f.panel.handleInput("\r");
      expect(f.text()).toContain("Earlier");
      expect(f.text()).not.toContain("Enter Optimize");
      expect(f.actions.run).not.toHaveBeenCalled();
      f.panel.handleInput("\x1b");
      expect(f.text()).not.toContain("Prompt details");
    }
  });

  it.each(["dark", "light"])("explains the historical destination even in short and narrow Preview empty states (%s)", (name) => {
    const f = create(name, false, [{ ...record(), archivedAt: 1 }]);
    for (const [width, rows] of [[100, 40], [40, 24], [20, 12], [100, 40]]) {
      f.size.rows = rows!;
      const frame = f.panel.render(width!);
      const text = stripVTControlCharacters(frame.join("\n"));
      expect(text).toContain("Earlier");
      expect(frame.every((line) => visibleWidth(line) <= width!)).toBe(true);
      if (width! >= 40) {
        expect(text).toContain("No current prompts");
        expect(text).toContain("▸ Earlier");
      }
    }
    const full = f.panel.render(100);
    const history = "▸ Earlier · 1 prompt";
    const title = full.find((line) => line.includes("Refine"))!;
    expect(title).toContain(f.theme.fg("text", f.theme.bold("Refine")));
    expect(stripVTControlCharacters(full.join("\n"))).toContain(history);
    expect(visibleWidth(title)).toBe(panelLayout(100, f.size.rows).inset + panelLayout(100, f.size.rows).innerWidth);
    expect(stripVTControlCharacters(title)).not.toContain("Current round");
    expect(full.join("\n")).not.toContain("0 prompts");
    expect(full.join("\n")).not.toContain("0 runs");
    const usage = create(name, true, f.records);
    expect(usage.panel.render(100).join("\n")).toContain(usage.theme.fg("text", usage.theme.bold("Refine")));
    expect(usage.text()).not.toContain("Current + history");
    usage.panel.handleInput("?");
    expect(usage.text()).toContain("Prompts shows the current round");
    expect(f.actions.run).not.toHaveBeenCalled();
  });

  it("gives the pending optimization model priority over history chrome, but not over warnings", () => {
    const draft: RefineRecord = { ...record(2, 2), status: "unsent", candidate: undefined };
    const f = create("dark", false, [draft, { ...record(), archivedAt: 1 }]);
    f.actions.launchModel = () => "provider/refine-test";
    expect(f.text(100)).toContain("▸ Earlier");
    expect(f.text(100)).toContain("Refine model: provider/refine-test");
    f.size.rows = 12; // Only one header row.
    expect(f.text(32)).toContain("Model: provider/refine-test");
    f.panel.setNotice("Request failed", "warning");
    expect(f.panel.render(32).join("\n")).toContain(f.theme.fg("warning", "Request failed"));
    expect(f.text(32)).not.toContain("refine-test");
    expect(f.actions.run).not.toHaveBeenCalled();
  });

  it("uses selectable original roots; Enter runs unsent and otherwise inspects without Apply", () => {
    const draft: RefineRecord = { ...record(), status: "unsent", candidate: undefined };
    const { panel, actions, text, position } = create("dark", false, [draft]);
    expect(text()).toContain("Original prompt");
    expect(position.selectedTaskId).toBe(1);
    panel.handleInput("i"); panel.handleInput("e"); panel.handleInput("n"); panel.handleInput("m");
    expect(actions.editOriginal.mock.calls).toEqual([[1], []]);
    expect(actions.chooseModel).toHaveBeenCalledWith(1);
    panel.handleInput("\r");
    expect(actions.run).toHaveBeenCalledWith(1);
    draft.status = "generated";
    panel.handleInput("\r");
    expect(text()).toContain("Prompt details");
    expect(actions.activate).not.toHaveBeenCalled();
  });

  it("opens Preferences for empty, original and child rows, equally before and after Inspect", () => {
    for (const status of ["unsent", "queued", "generating", "generated"] as const) {
      for (const contextUnavailable of [false, true]) {
        const source = { ...record(), status, input: { ...record().input, contextUnavailable } };
        const f = create("dark", false, [source]);
        f.position.selectedTaskId = 1;
        f.panel.handleInput("p"); f.panel.handleInput("\x1bp");
        if (contextUnavailable) {
          expect(f.actions.preferences).not.toHaveBeenCalled();
          if (status !== "unsent") {
            f.panel.handleInput("u");
            expect(f.text()).toContain("Usage · Original");
          }
          continue;
        }
        expect(f.actions.preferences.mock.calls).toEqual([[1, true]]);
        f.panel.handleInput("?"); expect(f.text()).toMatch(/p +Preferences/);
        f.panel.handleInput("p"); expect(f.actions.preferences).toHaveBeenCalledTimes(1);
        f.panel.handleInput("\x1b");
        if (status !== "unsent") {
          for (const original of [true, false]) {
            f.position.selectedTaskId = original ? 1 : undefined; f.position.selectedId = 1;
            f.panel.handleInput("p"); f.panel.handleInput("\r"); f.panel.handleInput("p");
            expect(f.actions.preferences.mock.calls.slice(-2)).toEqual([[1, original], [1, original]]);
            f.panel.handleInput("\x1b");
          }
        }
        expect(f.actions.run).not.toHaveBeenCalled(); expect(f.actions.activate).not.toHaveBeenCalled();
      }
    }
    const f = create("light", false, []);
    expect(f.text()).not.toContain("p: Preferences");
    f.panel.handleInput("?"); expect(f.text()).toMatch(/p +Preferences/); f.panel.handleInput("\x1b");
    f.panel.handleInput("p"); expect(f.actions.preferences).toHaveBeenCalledWith(undefined, undefined);
  });

  it.each(["dark", "light"])("shows selected Unsent snapshots with neutral semantic styling and bounded %s layouts", (name) => {
    const source = { ...record(), status: "unsent" as const, candidate: undefined };
    source.input.preferences = [{ id: "a", scope: "project", version: 1, name: "Bullets 中文😀\x1b[2J", body: "Keep **literal** 中文😀", sourceBody: "Keep **literal** 中文😀" }];
    source.input.editingInstruction = source.input.preferences[0]!.body;
    const f = create(name, false, [source]);
    const full = f.panel.render(100).join("\n");
    const subtitle = full.split("\n").find((line) => line.includes("Refine model:"))!;
    expect(subtitle).toContain(f.theme.fg("muted", sanitizeTerminalText(`Preferences: 1 · ${source.input.preferences[0]!.name}`)));
    expect(f.panel.render(40).find((line) => line.includes("Refine model:"))).not.toContain("Preferences:");
    expect(f.text()).toContain("Enter Optimize");
    expect(full).not.toContain("\x1b[2J");
    for (const [width, rows] of [[100, 40], [40, 16], [20, 8], [12, 6], [100, 40]]) {
      f.size.rows = rows!;
      for (const key of ["\t", "\x1b[B", "\x1b[6~", "\x1b[5~", "\t"]) {
        f.panel.handleInput(key);
        const lines = f.panel.render(width!);
        expect(lines).toHaveLength(panelLayout(width!, rows!).height);
        for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(width!);
        expect(lines.join("\n")).not.toContain("\x1b[2J");
      }
    }
    expect(f.text(40)).toContain("P:1");
    expect(f.actions.run).not.toHaveBeenCalled();
    f.panel.handleInput("\r"); expect(f.actions.run).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("directly accepts/stops only the selected child, never its siblings or parent", () => {
    const { panel, actions, records, position } = create("dark", false, [record(), record(2)]);
    panel.handleInput("a");
    expect(actions.accept).toHaveBeenCalledWith(1);
    panel.handleInput("x");
    expect(actions.stop).not.toHaveBeenCalled();
    records[0]!.status = "generating";
    panel.handleInput("x");
    expect(actions.stop).toHaveBeenCalledWith(1);
    position.selectedTaskId = 1;
    panel.handleInput("a"); panel.handleInput("x");
    expect(actions.accept).toHaveBeenCalledTimes(1);
    expect(actions.stop).toHaveBeenCalledTimes(1);
    for (const key of ["s", "f", "g", "c", "[", "]", "d", "z"]) expect(panel.handleInput(key)).toBe(true);
    expect(actions.activate).not.toHaveBeenCalled();
  });

  it.each([80, 100, 160])("right-aligns variable statuses without reserving a fixed column at %s", (width) => {
    const { records, text } = create("dark", false, [record(1), record(2), record(3)]);
    records[0]!.input.model.id = "模型😀";
    records[1]!.acceptedAt = 1;
    records[2]!.status = "generating";
    const children = text(width).split("\n").filter((line) => /[├└]/.test(line)).map((line) => line.split(" │ ")[0]!.trimEnd());
    expect(children).toHaveLength(3);
    expect(new Set(children.map(visibleWidth)).size).toBe(1);
    expect(children.some((line) => line.includes("模型😀"))).toBe(true);
    expect(children.map((line) => line.match(/ +([◌✓] \w+)$/)?.[1])).toEqual(["◌ Refining", "✓ Accepted", "✓ Ready"]);
  });

  it("truncates long model names without escaping its own ANSI resets or hiding the status", () => {
    const { records, text } = create();
    records[0]!.input.model.id = "claude-sonnet-long-model-name";
    records[0]!.status = "generating";
    records[0]!.candidate = undefined;
    const output = text(80);
    const child = output.split("\n").find((line) => line.includes("└─"))!;
    expect(child.split(" │ ")[0]).toContain("Refining");
    expect(output).not.toContain("�");
    expect(output).not.toContain("[0m");
  });
});

describe("delete confirmation", () => {
  it("requires explicit confirmation and captures the selected run", () => {
    const { panel, actions, text, position } = create();
    const remove = vi.fn(() => true);
    Object.assign(actions, { deleteRecords: remove });
    expect(text()).not.toContain("d: Delete");
    panel.handleInput("?"); expect(text()).toMatch(/d +Delete/); panel.handleInput("\x1b");
    panel.handleInput("d");
    expect(text()).toContain("Delete run #1?");
    expect(text()).toContain("Running requests will be stopped");
    panel.handleInput("\r");
    panel.handleInput("\x1b[B");
    expect(remove).not.toHaveBeenCalled();
    expect(position.selectedId).toBe(1);
    panel.handleInput("\x1b");
    expect(panel.isConfirmingDelete()).toBe(false);
    panel.handleInput("d");
    panel.handleInput("y");
    expect(remove).toHaveBeenCalledWith([1]);
  });

  it("confirms the original's entire group without including later additions", () => {
    const { panel, actions, position, records, text } = create("dark", false, [record(1), record(2)]);
    const remove = vi.fn(() => true);
    Object.assign(actions, { deleteRecords: remove });
    position.selectedTaskId = 1;
    panel.handleInput("d");
    expect(text()).toContain("all 2 request(s)");
    records.push(record(3));
    panel.handleInput("y");
    expect(remove).toHaveBeenCalledWith([1, 2]);
  });
});
