import { frameHints } from "../support/panel-chrome.js";
import { getKeybindings, TuiAltScreen, TuiMainScreen, visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters as strip } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { formatKeyHint } from "../../src/key-hints.js";
import { TaskPanel, type TaskPanelPosition } from "../../src/task-panel.js";
import { workspaceLayout } from "../../src/workspace-overlay.js";
import { getThemeByName } from "../support/pi-theme.js";
import { createRecordingTerminal } from "../support/recording-terminal.js";
import { record, selectedTreeRow } from "../support/task-panel.js";

// Exercise the connected tree through both real Pi renderer paths.
describe.each(["regular", "fullscreen"] as const)("task tree rendering (%s)", (mode) => {
  it.each(["dark", "light"])("keeps Tasks preview hierarchy and reading width through scroll and resize (%s)", (name) => {
    vi.useFakeTimers();
    const { terminal, writes, input } = createRecordingTerminal({ rows: 40, columns: 160 });
    const tui = mode === "regular" ? new TuiMainScreen(terminal) : new TuiAltScreen(terminal);
    const theme = getThemeByName(name)!;
    const bold = vi.spyOn(theme, "bold").mockImplementation((text) => `\x1b[1m${text}\x1b[22m`);
    const source = record();
    source.input.preferences = [
      { id: "tone", scope: "project", version: 1, name: "Neutral Prompt Tone", body: "Neutral tone", sourceBody: "Neutral tone" },
      { id: "structure", scope: "project", version: 1, name: "Prompt Bullet Structure", body: "Use bullets", sourceBody: "Use bullets" },
    ];
    source.input.draft = "Original 中文😀 **literal**\n\n" + "Long mixed 中英文 prose for reading. ".repeat(14)
      + "\n\n```ts\n    const path = '/src/中文/path.ts';\n```\n\n" + "X".repeat(220)
      + "\n\n" + Array.from({ length: 30 }, (_, i) => `Paragraph line ${i} 中文😀`).join("\n") + "\nPREVIEW_END";
    const frozen = structuredClone(source);
    const position: TaskPanelPosition = { selectedTaskId: 1 };
    const run = vi.fn();
    const accept = vi.fn();
    const remove = vi.fn(() => true);
    const panel = new TaskPanel({ records: () => [source], appliedId: () => undefined, activate: () => false,
      run, stop() {}, accept, preferences() {}, deleteRecords: remove }, theme, () => terminal.rows, getKeybindings(), false, position,
      (width) => workspaceLayout(width, terminal.rows));
    const view = { render: (width: number) => panel.render(width), invalidate: () => panel.invalidate(),
      handleInput: (data: string) => { panel.handleInput(data); tui.requestRender(); } };
    const render = () => {
      tui.renderNow();
      const frame = panel.render(terminal.columns);
      expect(frame).toHaveLength(workspaceLayout(terminal.columns, terminal.rows).height);
      expect(frame.every((line) => visibleWidth(line) <= terminal.columns)).toBe(true);
      expect(position.selectedTaskId).toBe(1);
      return frame;
    };
    const right = (frame: string[]) => frame.filter((line) => line.includes(theme.fg("muted", " │ ")))
      .map((line) => line.split(theme.fg("muted", " │ "))[1]!);
    tui.addChild(view); tui.setFocus(view);
    try {
      tui.start();
      const initial = right(render());
      const stats = "  " + theme.fg("muted", "1 run · 0 active");
      expect(initial[0]).toBe(theme.fg("muted", theme.bold(" Original prompt ")) + stats);
      expect(initial[1]).toContain(theme.fg("muted", "Preferences: 2 · Neutral Prompt Tone, Prompt Bullet Structure"));
      expect(initial[2]).toContain(theme.fg("muted", "─".repeat(88)));
      expect(strip(initial[3]!).trim()).toBe("");
      expect(initial.slice(4).every((line) => visibleWidth(strip(line).trimEnd()) <= 88)).toBe(true);
      expect(writes.join("")).toContain(theme.fg("muted", theme.bold(" Original prompt ")));
      input("\t"); render(); // Read the same original without changing the task target.
      for (const [columns, rows] of [[45, 14], [80, 24], [100, 40], [160, 14], [240, 40], [160, 40]]) {
        Object.assign(terminal, { columns, rows }); view.invalidate(); render();
      }
      let read = "";
      for (let line = 0; line < 60; line++) { read += strip(render().join("\n")); input("\x1b[B"); }
      expect(read).toContain("PREVIEW_END");
      for (let line = 0; line < 60; line++) { input("\x1b[A"); render(); }
      const top = right(render());
      expect(top[0]).toBe(theme.bg("customMessageBg", theme.fg("accent", theme.bold(" Original prompt "))) + stats);
      expect(strip(top[0]!)).toBe(strip(initial[0]!));
      expect(top.slice(1)).toEqual(initial.slice(1));
      const redraws = tui.fullRedraws;
      writes.length = 0;
      input("d");
      expect(strip(render().join("\n"))).toContain("Delete original prompt and all 1 request(s)?");
      input("n"); render();
      expect(remove).not.toHaveBeenCalled();
      expect(accept).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
      expect(source).toEqual(frozen);
      expect(tui.fullRedraws).toBe(redraws);
      expect(writes.join("")).not.toMatch(/\x1b\[(?:2J|3J)/);
    } finally { tui.stop(); bold.mockRestore(); vi.useRealTimers(); }
  });

  it.each(["dark", "light"])("retains connected guides, selection and action targets through focus and resize (%s)", (name) => {
    vi.useFakeTimers();
    const { terminal, writes, input } = createRecordingTerminal({ rows: 60, columns: 160 });
    const tui = mode === "regular" ? new TuiMainScreen(terminal) : new TuiAltScreen(terminal);
    const theme = getThemeByName(name)!;
    const bold = vi.spyOn(theme, "bold").mockImplementation((text) => `\x1b[1m${text}\x1b[22m`);
    const underline = vi.spyOn(theme, "underline").mockImplementation((text) => `\x1b[4m${text}\x1b[24m`);
    const records = [record(1), record(2), record(3, 2)];
    for (const record of records) record.archivedAt = 1;
    records[0]!.input.draft = "完成此改动并提交😀\x1b[2J\n保留后续原文";
    records[2]!.input.draft = "考虑如何合理修复此 bug";
    records[0]!.acceptedAt = 1;
    records[0]!.input.thinkingLevel = undefined;
    records[1]!.input.model.id = "模型😀\x1b[2J";
    const position: TaskPanelPosition = { selectedTaskId: 1 };
    const accept = vi.fn();
    const run = vi.fn();
    const remove = vi.fn(() => true);
    const panel = new TaskPanel({ records: () => records, appliedId: () => undefined, activate: () => false,
      run, stop() {}, accept, deleteRecords: remove }, theme, () => terminal.rows, getKeybindings(), true, position,
      (width) => workspaceLayout(width, terminal.rows));
    const view = { render: (width: number) => panel.render(width), invalidate: () => panel.invalidate(),
      handleInput: (data: string) => { panel.handleInput(data); tui.requestRender(); } };
    const render = () => {
      tui.renderNow();
      const frame = panel.render(terminal.columns);
      expect(frame).toHaveLength(workspaceLayout(terminal.columns, terminal.rows).height);
      expect(frame.every((line) => visibleWidth(line) <= terminal.columns)).toBe(true);
      expect(frame.join("\n")).not.toContain("\x1b[2J");
      return frame;
    };
    const left = (frame: string[]) => frame.filter((line) => line.includes(theme.fg("muted", " │ ")))
      .map((line) => strip(line.split(theme.fg("muted", " │ "))[0]!).trimEnd());
    tui.addChild(view); tui.setFocus(view);
    try {
      tui.start();
      const initial = render();
      expect(initial.join("\n")).toContain(theme.bg("selectedBg", theme.fg("text", theme.bold(" Prompts "))));
      const tabs = initial.findIndex((line) => / Prompts +Settings /.test(strip(line)));
      const divider = initial.findIndex((line, index) => index > tabs && /^─+$/u.test(strip(line).trim()));
      const hints = frameHints(initial);
      expect(strip(initial[tabs]!).trim()).toMatch(/^Refine/);
      expect(divider).toBe(tabs + 2);
      expect(hints).toHaveLength(1);
      expect(hints[0]).toContain(formatKeyHint(["Enter", "Inspect"], theme));
      expect(hints[0]).toContain("\x1b[1m");
      expect(strip(initial[divider + 1]!).trim()).not.toBe("");
      expect(writes.join("")).toContain(formatKeyHint(["Esc", "Close"], theme));
      expect(writes.join("")).toContain(theme.bg("customMessageBg", theme.fg("accent", theme.bold(" Prompt list "))));
      expect(writes.join("")).toContain(theme.bg("selectedBg", theme.fg("text", theme.bold(" Prompts "))));
      const tree = left(initial);
      expect(tree.join("\n")).not.toContain("Original prompt");
      expect(tree.filter(line => line.includes("Earlier"))).toEqual(["    ▾ Earlier · 2 prompts"]);
      expect(strip(initial[tabs + 1]!).trim()).toBe("");
      expect(initial.find((line) => strip(line).includes("▾ 完成此改动并提交😀"))).toContain(theme.getBgAnsi("selectedBg"));
      const root = tree.findIndex((line) => line.includes("▾ 完成此改动并提交😀"));
      expect(root).toBeGreaterThanOrEqual(0);
      const earlier = tree.findIndex(line => line.includes("▾ Earlier"));
      expect(tree[earlier + 1]).toContain("▾ 考虑如何合理修复此 bug");
      expect(tree[root - 1]).toBe("");
      expect(tree[root + 1]).toMatch(/    ├─ 模型😀.* · xhigh +✓ Ready$/);
      expect(tree[root + 2]!.trim()).toBe("│  openai-codex · 23s");
      expect(tree[root + 3]).toMatch(/└─ model-1 +✓ Accepted$/);
      expect(tree.join("\n")).not.toMatch(/#\d/);
      const summary = initial.map(line => line.split(theme.fg("muted", " │ "))[1] ?? "").join("\n");
      expect(summary).toContain(theme.fg("muted", theme.bold(" Original prompt ")));
      expect(strip(summary)).toContain("保留后续原文");
      expect(strip(writes.join(""))).toContain("├─ 模型😀");
      input("\x1b[B");
      const selected = render();
      const active = selected.indexOf(selectedTreeRow(selected, theme)!);
      expect(selected[active]).toContain(theme.fg("muted", "├─ "));
      expect(selected[active]).not.toContain("›");
      expect(selected[active]).toContain(theme.fg("text", theme.bold("模型😀�[2J")) + theme.fg("muted", " · xhigh"));
      expect(selected[active]).toContain(theme.fg("success", "✓ Ready"));
      expect(selected[active]).toContain(theme.bg("selectedBg", "probe").split("probe")[0]);
      expect(selected[active + 1]).toContain(theme.fg("muted", "openai-codex · 23s"));
      expect(left(selected)[root + 2]?.trimStart()).toBe("│  openai-codex · 23s");
      expect(position.selectedId).toBe(2);
      input("\t"); render();
      input("\x1b[B"); render(); // Scroll the summary, not the selected run.
      expect(position.selectedId).toBe(2);
      input("\t"); input("\x1b[B");
      const last = left(render());
      const lastAt = last.findIndex((line) => line.includes("└─ model-1"));
      expect(last[lastAt + 1]!.trimStart()).toBe("openai-codex · 23s");
      expect(last[lastAt + 2]!.trim()).toBe("");
      for (const [columns, rows] of [[45, 14], [160, 14], [100, 40], [160, 60]]) {
        Object.assign(terminal, { columns, rows }); view.invalidate(); render();
        expect(position.selectedId).toBe(1);
        expect(position.selectedTaskId).toBeUndefined();
      }
      const redraws = tui.fullRedraws;
      writes.length = 0;
      input("\x1b[A"); render();
      input("d");
      expect(strip(render().join("\n"))).toContain("Delete run #2?");
      input("n"); render();
      input("a"); render();
      expect(accept).toHaveBeenCalledExactlyOnceWith(2);
      expect(remove).not.toHaveBeenCalled();
      expect(run).not.toHaveBeenCalled();
      expect(tui.fullRedraws).toBe(redraws);
      expect(writes.join("")).not.toMatch(/\x1b\[(?:2J|3J)/);
    } finally { tui.stop(); underline.mockRestore(); bold.mockRestore(); vi.useRealTimers(); }
  });
});
