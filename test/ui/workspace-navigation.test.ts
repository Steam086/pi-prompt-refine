import { frameHeader } from "../support/panel-chrome.js";
import { Text, visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { selectHistory } from "../../src/context.js";
import type { RefineRecord } from "../../src/history.js";
import { formatKeyHint } from "../../src/key-hints.js";
import { create, textOf } from "../support/workspace.js";

describe("shared refine workspace", () => {

  it.each(["dark", "light"])("cycles workspace tabs in both directions with shared chrome in %s", (name) => {
    const { workspace, actions, theme } = create(40, name, true);
    const height = workspace.render(100).length;
    for (const [key, pages] of [
      ["\x1b[C", ["Usage", "Settings", "Preview"]],
      ["\x1b[D", ["Settings", "Usage", "Preview"]],
    ] as const) {
      for (const page of pages) {
        expect(workspace.handleInput(key)).toBe(true);
        const lines = workspace.render(100);
        expect(lines).toHaveLength(height);
        const strip = frameHeader(lines).find((line) => / Preview +Usage +Settings /.test(stripVTControlCharacters(line)))!;
        expect(strip).toContain(theme.bg("selectedBg", theme.fg("text", theme.bold(` ${page} `))));
        for (const label of ["Preview", "Usage", "Settings"]) expect(strip).toContain(label);
        expect(strip).not.toMatch(/h History|u Usage|←|→/);
        expect(stripVTControlCharacters(lines[1]!)).toContain(page === "Preview" ? "Prompt refine" : page);
        for (const obsolete of ["h", "u"]) {
          workspace.handleInput(obsolete);
          expect(workspace.render(100)).toEqual(lines);
        }
      }
    }
    expect(actions.submit).not.toHaveBeenCalled();
    expect(actions.saveContext).not.toHaveBeenCalled();
    expect(actions.chooseModel).not.toHaveBeenCalled();
    expect(actions.cycleThinking).not.toHaveBeenCalled();
  });

  it("preserves unsaved Context across page arrows and dismissal confirmation", () => {
    const { workspace, actions } = create(40, "dark", true);
    workspace.handleInput("\x1b[D"); // Preview -> Settings, wrapping left.
    workspace.handleInput(" ");
    workspace.handleInput("\t");
    workspace.handleInput("\x1b[B");
    const settings = workspace.render(100);
    for (const key of ["\x1b[C", "\x1b[D", "\x1b[D", "\x1b[C"]) workspace.handleInput(key);
    expect(workspace.render(100)).toEqual(settings);
    expect(textOf(settings)).toContain("Unsaved settings changes");
    expect(stripVTControlCharacters(textOf(settings))).toContain("› Thinking");
    expect(actions.saveContext).not.toHaveBeenCalled();
    expect(workspace.handleInput("\x1b")).toBe(true);
    expect(textOf(workspace.render(100))).toContain("Discard unsaved settings?");
    workspace.handleInput("\x1b");
    expect(workspace.render(100)).toEqual(settings);
    workspace.handleInput("\x1b");
    expect(workspace.handleInput("y")).toBe("close");
  });

  it("switches away from Usage with arrows and keeps Preview's reading state", () => {
    const { workspace, actions, panel } = create(40, "dark", true);
    const input = { draft: "Original", model: { provider: "p", id: "m" }, sessionId: "session", branchLeafId: "leaf", systemPrompt: "Policy", history: selectHistory([], 12, 100) };
    const records: RefineRecord[] = [{ id: 1, taskId: 1, kind: "refine", createdAt: 1, status: "generated", input,
      candidate: { ...input, requestId: 1, version: 1, generation: 0, text: "Historical candidate" } }];
    actions.history.mockReturnValue(records);
    panel.toggleSource();
    workspace.render(100);
    panel.scrollBy(20);
    const preview = workspace.render(100);
    workspace.handleInput("\x1b[C");
    workspace.handleInput("\x1b[B"); // Original root → model run.
    workspace.handleInput("\r");
    expect(textOf(workspace.render(100))).toContain("Historical candidate");
    workspace.handleInput("\x1b[C");
    expect(stripVTControlCharacters(workspace.render(100)[1]!)).toContain("Settings");
    workspace.handleInput("\t");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Default model");
    workspace.handleInput("\x1b[A");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› History characters");
    workspace.handleInput("\x1b[B");
    workspace.handleInput("\x1b[C");
    expect(workspace.render(100)).toEqual(preview);
    expect(actions.submit).not.toHaveBeenCalled();
    expect(actions.saveContext).not.toHaveBeenCalled();
  });

  it("reuses Usage wrapping across page arrows and updates it when the draft changes", () => {
    const { workspace, actions } = create(40, "dark", true);
    const input = { draft: "章节一\n".repeat(800), model: { provider: "p", id: "m" }, sessionId: "session",
      branchLeafId: null, systemPrompt: "Policy", history: selectHistory([], 12, 100) };
    actions.history.mockReturnValue([{ id: 1, taskId: 1, kind: "refine", createdAt: 1, status: "unsent", input }]);
    const wrap = vi.spyOn(Text.prototype, "render");
    try {
      workspace.handleInput("\x1b[C");
      const frame = workspace.render(100);
      expect(wrap).toHaveBeenCalled();
      workspace.handleInput("\x1b[C"); // Usage → Settings → Usage
      workspace.handleInput("\x1b[D");
      wrap.mockClear();
      expect(workspace.render(100)).toEqual(frame);
      expect(wrap).not.toHaveBeenCalled();
      input.draft = "更新后的原稿";
      expect(textOf(workspace.render(100))).toContain(input.draft);
      expect(wrap).toHaveBeenCalled();
    } finally { wrap.mockRestore(); workspace.dispose(); }
  });

  it.each(["dark", "light"])("bounds every top-level page and retains compact active tabs in %s", (name) => {
    for (const rows of [5, 8, 12, 16, 24, 40]) {
      for (const width of [1, 8, 12, 20, 40, 100]) {
        const { workspace } = create(rows, name, true);
        const openingHeight = workspace.render(width).length;
        for (const page of ["Usage", "Settings", "Preview"]) {
          workspace.handleInput("\x1b[C");
          const lines = workspace.render(width);
          expect(lines).toHaveLength(openingHeight);
          for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(width);
          if (width >= 20 && rows >= 16) {
            const strip = lines.find((line) => line.includes(` ${page} `));
            expect(strip).toBeDefined();
          }
        }
      }
    }
  });

  it.each(["\r", " "])("cycles context without saving or moving rows using %j", (key) => {
    const { workspace, actions } = create(40, "dark", true);
    workspace.openSettings({ instructions: "first", tree: true, skills: false });
    const position = () => workspace.render(80).findIndex((line) => line.includes("Directory tree"));
    const originalPosition = position();
    for (const mode of ["Always", "Off", "First request only"]) {
      workspace.handleInput(key);
      expect(stripVTControlCharacters(textOf(workspace.render(80)))).toMatch(new RegExp(`› Project instructions +${mode}`));
      expect(position()).toBe(originalPosition);
      expect(actions.saveContext).not.toHaveBeenCalled();
    }
    workspace.handleInput("\x13");
    expect(actions.saveContext).toHaveBeenCalledWith({ instructions: "first", tree: true, skills: false });
  });

  it("switches groups with Tab without applying pending context and remembers each selection", () => {
    const { workspace, actions } = create(40, "dark", true);
    workspace.openSettings();
    workspace.handleInput("\r");
    workspace.handleInput("\x1b[B");
    workspace.handleInput("\t");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Default model");
    workspace.handleInput("\x1b[B");
    workspace.handleInput("\t");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Directory tree");
    expect(textOf(workspace.render(100))).toContain("Unsaved settings changes");
    workspace.handleInput("\t");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Thinking");
    expect(actions.saveContext).not.toHaveBeenCalled();
    expect(actions.cycleThinking).not.toHaveBeenCalled();
    expect(actions.chooseModel).not.toHaveBeenCalled();
  });

  it.each([8, 16, 40])("keeps the selected row visible when Up and Down cross groups at %i rows", (rows) => {
    const { workspace, theme } = create(rows, "dark", true);
    workspace.openSettings(undefined, 9);
    for (const width of [20, 40, 100]) {
      workspace.render(width);
      workspace.handleInput("\x1b[B");
      const optimizer = workspace.render(width);
      expect(stripVTControlCharacters(textOf(optimizer))).toContain(width < 100 ? "› Model" : "› Default model");
      workspace.handleInput("\x1b[A");
      const context = workspace.render(width);
      expect(stripVTControlCharacters(textOf(context))).toMatch(width === 20 ? /› Chars: 16000/ : /› History characters:? +16000/);
      for (const line of [...context, ...optimizer]) expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      if (rows === 40 && width === 100) {
        for (const frame of [context, optimizer]) {
          expect(textOf(frame)).toContain(formatKeyHint(["↑↓", "Move"], theme, 1, "secondary"));
          expect(stripVTControlCharacters(textOf(frame))).toContain("←→: Tabs");
        }
        expect(textOf(context)).toContain(theme.fg("text", theme.bold("Context")));
        expect(textOf(optimizer)).toContain(theme.fg("text", theme.bold("Optimizer")));
      }
    }
  });

  it.each([
    ["arrows", "\x1b[D", "\x1b[C"],
    ["Kitty arrows", "\x1b[1;1D", "\x1b[1;1C"],
  ])("uses %s to switch workspace tabs from any Settings section and restores the row", (_name, left, right) => {
    for (const [optimizer, cursor, label] of [[false, 0, "Project instructions"], [true, 0, "Project instructions"],
      [true, 4, "Thinking"]] as const) {
      const { workspace } = create(40, "dark", optimizer);
      workspace.openSettings(undefined, cursor);
      const settings = workspace.render(100);
      expect(stripVTControlCharacters(textOf(settings))).toContain(`› ${label}`);
      workspace.handleInput(left);
      expect(stripVTControlCharacters(workspace.render(100)[1]!)).toMatch(/^│ +Usage +Preview +Usage +Settings +│$/m);
      workspace.handleInput(right);
      expect(workspace.render(100)).toEqual(settings);
      workspace.handleInput(right);
      expect(stripVTControlCharacters(workspace.render(100)[1]!)).toContain("Prompt refine");
      workspace.handleInput(left);
      expect(workspace.render(100)).toEqual(settings);
    }
  });

  it("switches groups with Tab using cached frames without refreshing optimizer state", () => {
    const { workspace, actions, theme } = create(40, "dark", true);
    const optimizer = vi.spyOn(actions, "optimizer");
    workspace.openSettings();
    const context = workspace.render(100);
    workspace.handleInput("\t");
    const settings = workspace.render(100);
    const paint = vi.spyOn(theme, "fg");
    for (let i = 0; i < 3; i++) {
      workspace.handleInput("\t");
      expect(workspace.render(100)).toEqual(context);
      workspace.handleInput("\t");
      expect(workspace.render(100)).toEqual(settings);
    }
    expect(paint.mock.calls.filter(([color]) => color !== "borderMuted" && color !== "borderAccent")).toEqual([]);
    expect(optimizer).toHaveBeenCalledOnce();
    paint.mockRestore();
    optimizer.mockRestore();
  });

  it("uses arrows across both groups and wraps at the ends of the list", () => {
    const { workspace } = create(40, "dark", true);
    workspace.openSettings(undefined, 6);
    workspace.handleInput("\x1b[A");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Desktop notifications");
    workspace.handleInput("\x1b[B");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Project context");
    workspace.handleInput("\x1b[B");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Project instructions");
    workspace.openSettings(undefined, 5);
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Optimization prompt");
    workspace.handleInput("\x1b[B");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Output token limit");
    workspace.openSettings(undefined, 11);
    workspace.handleInput("\x1b[B");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Draft character limit");
    workspace.handleInput("\x1b[B");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Quick preview notes");
    workspace.handleInput("\x1b[B");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Generate session title");
    workspace.handleInput("\x1b[B");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Desktop notifications");
    workspace.handleInput("\x1b[B");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Project context");
    workspace.openSettings(undefined, 9);
    workspace.handleInput("\x1b[B");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Default model");
    workspace.handleInput("\x1b[A");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› History characters");
  });

  it("reuses settings frames without re-querying the optimizer on arrow input", () => {
    const { workspace, actions, theme } = create(40, "dark", true);
    const optimizer = vi.spyOn(actions, "optimizer");
    const paint = vi.spyOn(theme, "fg");
    workspace.openSettings();
    const rows = 16;
    for (let i = 0; i < rows; i++) { workspace.render(100); workspace.handleInput("\x1b[B"); }
    paint.mockClear();
    for (let i = 0; i < rows * 2; i++) { workspace.render(100); workspace.handleInput("\x1b[B"); }
    expect(paint.mock.calls.filter(([color]) => color !== "borderMuted" && color !== "borderAccent")).toEqual([]);
    expect(optimizer).toHaveBeenCalledOnce();
    paint.mockRestore();
    optimizer.mockReturnValue({ model: "provider/updated-model", thinking: "low", thinkingEnabled: true });
    workspace.refreshSettings();
    workspace.handleInput("\t");
    expect(textOf(workspace.render(100))).toContain("provider/updated-model");
    workspace.handleInput("\t");
    workspace.handleInput(" ");
    expect(textOf(workspace.render(100))).toContain("Unsaved settings changes");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toMatch(/Project instructions +Off/);
    optimizer.mockRestore();
  });

  it.each([80, 100])("only repaints focus and bounded explanations at %i columns", (width) => {
    const { workspace } = create(40, "dark", true);
    workspace.openSettings();
    let previous = workspace.render(width);
    for (let i = 0; i < 6; i++) {
      workspace.handleInput("\x1b[B");
      const current = workspace.render(width);
      expect(current.filter((line, index) => line !== previous[index]).length).toBeLessThanOrEqual(6);
      previous = current;
    }
  });

  it("refreshes cached settings after theme invalidation and viewport resize", () => {
    const { workspace, actions, theme } = create(40, "dark", true);
    workspace.openSettings();
    const before = workspace.render(100);
    actions.contextEnabled = () => false;
    workspace.refreshSettings();
    expect(textOf(workspace.render(100))).toContain("Project context is off");
    const paint = vi.spyOn(theme, "fg");
    workspace.invalidate();
    workspace.render(100);
    expect(paint).toHaveBeenCalled();
    paint.mockRestore();
    for (const line of workspace.render(40)) expect(visibleWidth(line)).toBeLessThanOrEqual(40);
    actions.contextEnabled = () => true;
    workspace.refreshSettings();
    expect(workspace.render(100)).toEqual(before);
  });
});
