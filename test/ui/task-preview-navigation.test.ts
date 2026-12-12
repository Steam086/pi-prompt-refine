import { getKeybindings } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { TaskPanel } from "../../src/task-panel.js";
import { workspaceLayout } from "../../src/workspace-overlay.js";
import { describe, expect, it } from "vitest";
import { create, record, selectedTreeRow } from "../support/task-panel.js";

describe.each(["dark", "light"])("run preview navigation (%s)", theme => {
  it("keeps the selected prompt, provider, status and result together across resize", () => {
    const done = record(3, 2), running = record(2, 2), failed = record(1, 1);
    const prefix = "Please review these requested changes to ";
    for (const run of [done, running, failed]) {
      run.input.draft = prefix + (run.taskId === 2 ? "billing" : "privacy");
      run.input.model = { id: "shared", provider: run === running ? "beta" : "alpha" };
    }
    running.status = "generating"; delete running.candidate;
    failed.status = "error"; failed.error = "Model unavailable"; delete failed.candidate;
    const f = create(theme, false, [done, running, failed]);
    const { size, position } = f;
    const panel = new TaskPanel(f.actions, f.theme, () => size.rows, getKeybindings(), false, position,
      width => workspaceLayout(width, size.rows));
    const text = (width: number) => stripVTControlCharacters(panel.render(width).join("\n"));
    size.rows = 20;
    const frame = () => text(84);
    expect(stripVTControlCharacters(selectedTreeRow(panel.render(84), f.theme)!)).toMatch(/├─ shared · alp.*✓ Ready/);
    expect(stripVTControlCharacters(selectedTreeRow(panel.render(88), f.theme)!)).toMatch(/├─ shared · alpha +✓ Ready/);
    expect(frame()).toContain("billing");
    expect(frame()).toContain("Result  · shared · alpha");
    expect(panel.render(84).join("\n")).toContain(f.theme.fg("muted", f.theme.bold(" Result ")) + f.theme.fg("muted", " · shared · alpha"));
    expect(frame()).toContain("Result 3");
    expect(frame()).toContain("a Accept");
    expect(frame()).not.toContain("Thinking: xhigh");
    panel.handleInput("\x1b[B");
    expect(stripVTControlCharacters(selectedTreeRow(panel.render(84), f.theme)!)).toMatch(/└─ shared[^\n]*◌ Refining/);
    expect(position.selectedId).toBe(2);
    expect(frame()).toContain("beta · Thinking");
    expect(frame()).not.toContain("a Accept");
    panel.handleInput("\x1b[B"); panel.handleInput("\x1b[B");
    expect(stripVTControlCharacters(selectedTreeRow(panel.render(84), f.theme)!)).toMatch(/└─ shared +! Failed/);
    expect(frame()).toContain("privacy");
    expect(frame()).toContain("Error: Model unavailable");
    expect(frame()).not.toContain("Result 3");
    panel.handleInput("\t");
    expect(text(60)).toContain("Error: Model unavailable");
    expect(position.selectedId).toBe(1);
    size.rows = 45;
    const wide = text(160).split("\n");
    const at = wide.findIndex(line => /└─ shared.*Failed/.test(line));
    expect(at).toBeGreaterThan(0);
    expect(wide[at]).toMatch(/└─ shared · xhigh +! Failed/);
    expect(wide[at + 1]).toContain("alpha · 23s");
    expect(wide.slice(0, at).join("\n")).toContain("privacy");
  });

  it("keeps the clipped original title stable when focus moves to its child", () => {
    const run = record(3);
    run.input.draft = "先检查这个显示问题，再区分原稿摘要和请求结果。😀\x1b[2J ".repeat(5);
    run.input.draft = `原稿开头 ${run.input.draft} 原稿结尾`;
    for (const archived of [false, true]) {
      run.archivedAt = archived ? 1 : undefined;
      const f = create(theme, archived, [run]);
      f.position.selectedTaskId = run.taskId;
      const panel = new TaskPanel(f.actions, f.theme, () => f.size.rows, getKeybindings(), archived, f.position,
        width => workspaceLayout(width, f.size.rows));
      for (const [columns, rows] of [[160, 50], [100, 24], [118, 40], [160, 50]] as const) {
        f.size.rows = rows;
        const split = f.theme.fg("muted", " │ ");
        const left = () => panel.render(columns).filter(line => line.includes(split)).map(line => line.split(split)[0]!);
        const parent = left();
        panel.handleInput("\x1b[B");
        const child = left();
        panel.handleInput("\x1b[A");
        expect(left()).toEqual(parent);
        const plain = (lines: string[]) => lines.map(line => stripVTControlCharacters(line).trim());
        const first = plain(parent), second = plain(child);
        for (const row of [...parent, ...child]) expect(row).not.toContain("\x1b[2J");
        const titleAt = first.findIndex(line => line.includes("原稿开头"));
        expect(first[titleAt]).toMatch(/^▾ 原稿开头 .*….*原稿结尾$/);
        expect(second[titleAt]).toBe(first[titleAt]);
        const selection = f.theme.getBgAnsi("selectedBg");
        expect(parent[titleAt]).toContain(selection);
        expect(child[titleAt]).not.toContain(selection);
        expect(first[titleAt + 1]).toMatch(/^└─ model-3/);
        expect(second[titleAt + 1]).toBe(first[titleAt + 1]);
        expect(child[titleAt + 1]).toContain(selection);
      }
      expect(f.actions.run).not.toHaveBeenCalled();
      expect(f.actions.activate).not.toHaveBeenCalled();
    }
  });
});
