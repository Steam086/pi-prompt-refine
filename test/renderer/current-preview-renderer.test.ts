import { frameHeader } from "../support/panel-chrome.js";
import { getKeybindings, TuiAltScreen, TuiMainScreen, visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { selectHistory } from "../../src/context.js";
import type { RefineRecord } from "../../src/history.js";
import { PreviewPanel } from "../../src/preview.js";
import { workspaceHeight } from "../../src/workspace-overlay.js";
import { RefineWorkspace } from "../../src/workspace.js";
import { getThemeByName } from "../support/pi-theme.js";
import { createRecordingTerminal } from "../support/recording-terminal.js";
import { record, selectedTreeRow } from "../support/task-panel.js";

describe.each(["regular", "fullscreen"] as const)("current-round Prompts (%s)", (mode) => {
  it.each(["dark", "light"])("keeps the next Refine model readable from both Prompts and the history shortcut (%s)", (themeName) => {
    vi.useFakeTimers();
    const { terminal, input } = createRecordingTerminal({ rows: 40, columns: 120 });
    const tui = mode === "regular" ? new TuiMainScreen(terminal) : new TuiAltScreen(terminal);
    const theme = getThemeByName(themeName)!;
    const id = "vendor/模型😀-turbo";
    const model = `openai-codex/${id}`;
    const source = { ...record(), status: "unsent" as const, candidate: undefined };
    const run = vi.fn();
    const accept = vi.fn();
    let showOptimizerQuota = false;
    const preview = new PreviewPanel({ state: { phase: "idle", requestId: 0 }, contextLabel: "Draft only",
      elapsedSeconds: 0, openHint: "", canRestore: false }, theme, () => terminal.rows, () => tui.requestRender());
    const workspace = new RefineWorkspace(preview, tui, theme, getKeybindings(), {
      tasks: { records: () => [source], appliedId: () => undefined, activate: () => false, run, stop() {}, accept, launchModel: () => model,
        showOptimizerQuota: () => showOptimizerQuota },
      context: () => ({ instructions: "always", tree: false, skills: false }), contextEnabled: () => true,
      saveContext: async () => ({ message: "Saved", persisted: true }), submit: () => undefined,
    });
    tui.addChild(workspace); tui.setFocus(workspace);
    try {
      tui.start();
      for (const usage of [false, true]) {
        if (usage) workspace.openHistory();
        for (const [columns, rows, label, name, counts] of [
          [120, 40, "Refine model: ", model, true], [54, 24, "Refine model: ", model, false],
          [46, 24, "Model: ", model, false], [34, 24, "Model: ", id, false], [24, 24, "", id, false],
          [17, 24, "", "vendor/模型😀-…", false], [54, 10, "Refine model: ", model, false],
          [120, 40, "Refine model: ", model, true],
        ] as const) {
          Object.assign(terminal, { columns, rows }); workspace.invalidate();
          tui.requestRender(); tui.renderNow();
          const frame = workspace.render(columns);
          expect(frame).toHaveLength(workspaceHeight(rows));
          expect(frame.every((line) => visibleWidth(line) <= columns)).toBe(true);
          const styled = (label ? theme.fg("muted", label) : "") + theme.fg("text", name);
          const header = frameHeader(frame).find((line) => line.includes(styled));
          expect(header, `${columns}×${rows}`).toBeDefined();
          expect(stripVTControlCharacters(header!).replace(/^│|│$/g, "").trim())
            .toContain(label + name + (counts ? " · 1 prompt · 0 runs" : ""));
          if (!counts) expect(frameHeader(frame).join("\n")).not.toContain("1 prompt · 0 runs");
        }
        showOptimizerQuota = true;
        for (const [columns, rows, hint] of [[120, 40, "May use optimizer quota or incur charges"],
          [26, 10, "May use quota"], [17, 4, "May use quota"]] as const) {
          Object.assign(terminal, { columns, rows }); workspace.invalidate();
          tui.requestRender(); tui.renderNow();
          const frame = workspace.render(columns);
          expect(frame).toHaveLength(workspaceHeight(rows));
          expect(frame.every((line) => visibleWidth(line) <= columns)).toBe(true);
          expect(frame.join("\n")).toContain(theme.fg("warning", hint));
        }
        showOptimizerQuota = false;
        Object.assign(terminal, { columns: 120, rows: 40 }); workspace.invalidate();
      }
      expect(run).not.toHaveBeenCalled();
      input("\r");
      expect(run).toHaveBeenCalledExactlyOnceWith(1);
      expect(accept).not.toHaveBeenCalled();
    } finally { workspace.dispose(); tui.stop(); vi.useRealTimers(); }
  });
  it.each(["dark", "light"])("keeps the empty state compact and the expanded Earlier tree stable through focus and resize (%s)", (themeName) => {
    vi.useFakeTimers();
    const { terminal, writes, input } = createRecordingTerminal({ rows: 40, columns: 120 });
    const tui = mode === "regular" ? new TuiMainScreen(terminal) : new TuiAltScreen(terminal);
    const theme = getThemeByName(themeName)!;
    const request = { draft: "历史原稿 中文😀\x1b[2J", sessionId: "s", branchLeafId: null, roundId: 1,
      model: { provider: "p", id: "model" }, systemPrompt: "Policy", history: selectHistory([], 0, 0) };
    const source: RefineRecord = { id: 1, taskId: 1, kind: "refine", status: "generated", createdAt: 1, archivedAt: 1, input: request,
      candidate: { ...request, requestId: 1, recordId: 1, generation: 0, version: 1, text: "Earlier result 中文😀" } };
    const run = vi.fn();
    const panel = new PreviewPanel({ state: { phase: "ready", requestId: 1 },
      contextLabel: "Draft only", elapsedSeconds: 0, openHint: "ctrl+\\", canRestore: false }, theme, () => terminal.rows, () => tui.requestRender());
    const workspace = new RefineWorkspace(panel, tui, theme, getKeybindings(), {
      tasks: { records: () => [source], appliedId: () => undefined, activate: () => false, run, stop() {},
        launchModel: () => "provider/模型😀\x1b[2J" },
      context: () => ({ instructions: "always", tree: false, skills: false }), contextEnabled: () => true,
      saveContext: async () => ({ message: "Saved", persisted: true }), submit: () => undefined,
    });
    tui.addChild(workspace); tui.setFocus(workspace);
    const render = () => {
      tui.requestRender(); tui.renderNow();
      const frame = workspace.render(terminal.columns);
      expect(frame).toHaveLength(workspaceHeight(terminal.rows));
      expect(frame.every((line) => visibleWidth(line) <= terminal.columns)).toBe(true);
      expect(frame.join("\n")).not.toContain("\x1b[2J");
      return frame;
    };
    const divider = theme.fg("muted", " │ ");
    const panes = (frame: string[]) => frame.filter(line => line.includes(divider)).map(line => {
      const [left, right] = line.split(divider);
      return { column: visibleWidth(left!), left: stripVTControlCharacters(left!), right: stripVTControlCharacters(right!).replace(/│$/, "").trim() };
    });
    try {
      tui.start();
      for (const [columns, rows] of [[120, 40], [40, 24], [20, 12], [120, 40]] as const) {
        Object.assign(terminal, { columns, rows }); workspace.invalidate();
        const frame = render();
        const text = stripVTControlCharacters(frame.join("\n"));
        expect(text.replace(/│/g, "").replace(/\s+/g, " ")).toContain("No current prompts.");
        for (const unavailable of ["0 prompts", "0 runs", "Inspect", "Edit original", "Tab Read", "↑↓ select", "Earlier result"]) {
          expect(text).not.toContain(unavailable);
        }
        expect(text).toContain("Earlier");
        expect(frame.filter((line) => stripVTControlCharacters(line).includes("n New draft"))).toHaveLength(1);
        expect(stripVTControlCharacters(frame.at(-2)!)).not.toMatch(/n:? New/);
        expect(text).toMatch(/Esc:? Close/);
        expect(text).not.toContain("Optimizer:");
        expect(text).not.toContain("Refine model:");
        if (columns === 120) {
          expect(text).toContain("▸ Earlier · 1 prompt");
          const empty = frame.find((line) => line.includes("No current prompts."))!;
          expect(stripVTControlCharacters(empty).match(/│/g)).toHaveLength(2); // Outer shell only, no empty tree split.
        }
        const redraws = tui.fullRedraws;
        input("\r");
        const expanded = render();
        expect(selectedTreeRow(expanded, theme)).toContain("▾ Earlier");
        input("\x1b[B");
        const selected = render();
        const before = panes(expanded), after = panes(selected);
        if (columns === 120) {
          const heading = before.findIndex(row => row.left.includes("▾ Earlier"));
          expect(heading).toBeGreaterThanOrEqual(0);
          expect(before[heading + 1]?.left).toContain("▾ 历史原稿 中文😀");
          expect(after[heading]?.left).toContain("▾ Earlier · 1 prompt");
          expect(after[heading + 1]?.left).toContain("▾ 历史原稿 中文😀");
          expect(after[heading + 2]?.left).toContain("└─ model");
          expect(selectedTreeRow(selected, theme)).toContain("▾ 历史原稿 中文😀");
          expect(after.every(row => !row.left.includes("Original prompt"))).toBe(true);
          expect(after.map(row => row.column)).toEqual(before.map(row => row.column));
          expect(before.every(row => !row.right)).toBe(true);
          expect(after.map(row => row.right)).toContainEqual(expect.stringContaining("历史原稿 中文😀"));
        } else {
          expect(before).toEqual([]);
          expect(after).toEqual([]);
          expect(stripVTControlCharacters(selected.join("\n"))).toContain("›   ▾ 历");
        }
        input("\x1b[A"); expect(render()).toEqual(expanded);
        input("\r"); expect(render()).toEqual(frame);
        expect(tui.fullRedraws).toBe(redraws);
        expect(run).not.toHaveBeenCalled();
        input("\x1b[C"); expect(stripVTControlCharacters(render().join("\n"))).toContain("Settings");
        input("\x1b[D"); expect(stripVTControlCharacters(render().join("\n")).replace(/│/g, "").replace(/\s+/g, " ")).toContain("No current prompts.");
      }
      const settled = tui.fullRedraws;
      writes.length = 0;
      input("\x1b[C"); render(); input("\x1b[D"); render();
      expect(tui.fullRedraws).toBe(settled);
      expect(writes.join("")).not.toMatch(/\x1b\[(?:2J|3J)/);
    } finally { workspace.dispose(); tui.stop(); vi.useRealTimers(); }
  });
  it.each(["dark", "light"])("reads the staged editor draft without moving the list or losing its scroll on resize (%s)", (themeName) => {
    vi.useFakeTimers();
    const { terminal, input } = createRecordingTerminal({ rows: 30, columns: 120 });
    const tui = mode === "regular" ? new TuiMainScreen(terminal) : new TuiAltScreen(terminal);
    const theme = getThemeByName(themeName)!;
    const first = "# 原稿 中文😀";
    const last = "End of the draft";
    const text = [first, "Literal `code` \x1b[2J", ...Array.from({ length: 60 }, (_, i) => `Draft line ${i + 1}`), last].join("\n");
    const editorDraft = { text, resume: vi.fn() };
    const source = { ...record(), archivedAt: 1 };
    const run = vi.fn();
    const panel = new PreviewPanel({ state: { phase: "idle", requestId: 0 }, contextLabel: "Draft only", elapsedSeconds: 0,
      openHint: "ctrl+\\", canRestore: false }, theme, () => terminal.rows, () => tui.requestRender());
    const workspace = new RefineWorkspace(panel, tui, theme, getKeybindings(), {
      tasks: { records: () => [source], appliedId: () => undefined, activate: () => false, run, stop() {}, editorDraft: () => editorDraft },
      context: () => ({ instructions: "always", tree: false, skills: false }), contextEnabled: () => true,
      saveContext: async () => ({ message: "Saved", persisted: true }), submit: () => undefined,
    }, vi.fn());
    tui.addChild(workspace); tui.setFocus(workspace);
    workspace.openTasks(true);
    const render = () => {
      tui.renderNow();
      const frame = workspace.render(terminal.columns);
      expect(frame).toHaveLength(workspaceHeight(terminal.rows));
      expect(frame.every((line) => visibleWidth(line) <= terminal.columns)).toBe(true);
      expect(frame.join("\n")).not.toContain("\x1b[2J");
      return frame;
    };
    const divider = theme.fg("muted", " │ ");
    const panes = (frame: string[]) => frame.filter(line => line.includes(divider)).map(line => line.split(divider));
    const left = (frame: string[]) => panes(frame).map(([line]) => stripVTControlCharacters(line!));
    const right = (frame: string[]) => panes(frame).map(([, line]) => stripVTControlCharacters(line!).replace(/│$/, "").trimEnd());
    try {
      tui.start();
      const initial = render();
      expect(right(initial)).toContain(first);
      expect(right(initial)).toContain("Literal `code` �[2J");
      expect(right(initial)).not.toContain(last);
      const y = initial.findIndex(line => line.split(divider)[1]?.includes(first));
      expect(y).toBeGreaterThan(0);
      const x = visibleWidth(initial[y]!.split(divider)[0]!) + 3;
      const wheel = { type: "wheel", button: "none", x, y, screenX: x, screenY: y, width: terminal.columns, height: terminal.rows,
        shift: false, alt: false, ctrl: false, wheelDelta: 100 } as const;
      expect(workspace.handleMouse(wheel)).toEqual({ handled: true, render: true });
      const end = render();
      expect(left(end)).toEqual(left(initial));
      expect(right(end)).toContain(last);
      input("\t");
      const focused = render();
      expect(right(focused)[0]).toBe(" Original prompt");
      expect(panes(focused)[0]?.[1]).toContain(theme.bg("customMessageBg", theme.fg("accent", theme.bold(" Original prompt "))));
      input("\x1b[A");
      const scrolled = render();
      expect(right(scrolled)).not.toEqual(right(end));
      expect(right(scrolled)).not.toContain(first);
      expect(right(scrolled)).not.toContain(last);
      terminal.columns = 44;
      const narrow = stripVTControlCharacters(render().join("\n"));
      expect(narrow).toContain("Original prompt");
      expect(narrow).not.toContain("In Pi editor");
      terminal.columns = 120;
      expect(render()).toEqual(scrolled);
      input("\t");
      expect(right(render()).slice(1)).toEqual(right(scrolled).slice(1));
      input("\x1b[B");
      expect(right(render()).every(line => !line.trim())).toBe(true);
      input("\x1b[A");
      expect(right(render()).slice(1)).toEqual(right(scrolled).slice(1));
      input("\r");
      expect(editorDraft.resume).toHaveBeenCalledOnce();
      expect(run).not.toHaveBeenCalled();
    } finally { workspace.dispose(); tui.stop(); vi.useRealTimers(); }
  });
  it.each(["dark", "light"])("keeps an archived view stable and history reachable through resize (%s)", (themeName) => {
    vi.useFakeTimers();
    const { terminal, writes, input } = createRecordingTerminal({ rows: 40, columns: 100 });
    const tui = mode === "regular" ? new TuiMainScreen(terminal) : new TuiAltScreen(terminal);
    const theme = getThemeByName(themeName)!;
    const request = { draft: "Original 中文😀\x1b[2J", sessionId: "s", branchLeafId: null, roundId: 1,
      model: { provider: "p", id: "model" }, systemPrompt: "Policy", history: selectHistory([], 0, 0) };
    const source: RefineRecord = { id: 1, taskId: 1, kind: "refine", status: "generated", createdAt: 1, input: request,
      candidate: { ...request, requestId: 1, recordId: 1, generation: 0, version: 1, text: "Result 中文😀\n".repeat(40) } };
    const records = [source];
    const position = { selectedId: 1 };
    const run = vi.fn();
    const panel = new PreviewPanel({ state: { phase: "ready", requestId: 1 },
      contextLabel: "Draft only", elapsedSeconds: 0, openHint: "ctrl+\\", canRestore: false }, theme, () => terminal.rows, () => tui.requestRender());
    const workspace = new RefineWorkspace(panel, tui, theme, getKeybindings(), {
      tasks: { records: () => records.map((record) => structuredClone(record)), appliedId: () => 1, activate: () => false, run, stop() {} },
      taskPosition: position,
      context: () => ({ instructions: "always", tree: false, skills: false }), contextEnabled: () => true,
      saveContext: async () => ({ message: "Saved", persisted: true }), submit: () => undefined,
    });
    tui.addChild(workspace); tui.setFocus(workspace);
    const render = () => {
      tui.requestRender(); tui.renderNow();
      const frame = workspace.render(terminal.columns);
      expect(frame).toHaveLength(workspaceHeight(terminal.rows));
      expect(frame.every((line) => visibleWidth(line) <= terminal.columns)).toBe(true);
      expect(frame.join("\n")).not.toContain("\x1b[2J");
      return stripVTControlCharacters(frame.join("\n"));
    };
    try {
      tui.start(); render(); input("\r"); input("\x1b[6~"); render();
      const scroll = structuredClone(position);
      source.archivedAt = 1;
      records.push({ ...structuredClone(source), id: 2, taskId: 2, archivedAt: undefined,
        input: { ...request, draft: "NEW CURRENT" }, candidate: { ...source.candidate!, text: "NEW RESULT" } });
      const redraws = tui.fullRedraws;
      for (const [columns, rows] of [[100, 40], [40, 24], [20, 12], [180, 80], [100, 40]]) {
        Object.assign(terminal, { columns, rows }); workspace.invalidate();
        const text = render();
        expect(position).toEqual(scroll);
        if (columns! >= 40) expect(text).toContain("Earlier");
        expect(text).not.toContain("NEW RESULT");
      }
      expect(workspace.render(100).join("\n")).toContain(theme.fg("muted", "Earlier · kept open"));
      input("\x1b[C"); expect(render()).toMatch(/^│ +Settings +Prompts +Settings +│$/m);
      expect(position.selectedId).toBe(1);
      input("\x1b[D"); expect(render()).toContain("Earlier · kept open");
      input("\x1b"); expect(render()).toContain("NEW CURRENT");
      expect(render()).not.toContain("Earlier · kept open");
      workspace.openHistory(true);
      expect(render()).toContain("▾ Earlier");
      expect(position.selectedId).toBe(1);
      expect(run).not.toHaveBeenCalled();
      // Resizes may redraw; ordinary archival/navigation must not add screen clearing.
      const settled = tui.fullRedraws;
      writes.length = 0;
      input("\x1b[D"); render(); input("\x1b[C"); render();
      expect(tui.fullRedraws).toBe(settled);
      expect(settled).toBeGreaterThanOrEqual(redraws);
      expect(writes.join("")).not.toMatch(/\x1b\[(?:2J|3J)/);
    } finally { workspace.dispose(); tui.stop(); vi.useRealTimers(); }
  });
});
