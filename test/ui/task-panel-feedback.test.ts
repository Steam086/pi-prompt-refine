import { frameHints } from "../support/panel-chrome.js";
import { visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatKeyHint } from "../../src/key-hints.js";
import { panelLayout, workspaceTabs } from "../../src/panel-layout.js";
import { create, record } from "../support/task-panel.js";

afterEach(() => vi.restoreAllMocks());

describe("short and narrow feedback", () => {
  it.each(["dark", "light"])("keeps overflow diagnostics scrollable in %s", (name) => {
    const failed = record();
    failed.status = "error"; failed.error = "truncated"; failed.candidate = undefined;
    failed.usage = { output: 2048, reasoning: 2048 };
    const { panel, size, theme } = create(name, false, [failed]);
    panel.handleInput("\r");
    for (const [width, rows] of [[100, 12], [40, 8], [20, 12], [100, 40]] as const) {
      size.rows = rows;
      let all = "";
      for (let i = 0; i < 100; i++) {
        const lines = panel.render(width);
        expect(lines).toHaveLength(panelLayout(width, rows).height);
        expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
        all += stripVTControlCharacters(lines.join("\n")).replace(/\n\s*/g, "") + "\n";
        panel.handleInput("\x1b[B");
      }
      expect(all).toContain("Error: truncated");
      expect(all.replace(/\s+/g, " ")).toContain("maxOutputTokens");
      for (let i = 0; i < 100; i++) panel.handleInput("\x1b[5~");
    }
    size.rows = 12;
    panel.render(100);
    const frames = panel.render(100).join("\n");
    expect(frames).toContain(theme.fg("error", "Error: truncated"));
  });

  it.each(["dark", "light"])("keeps short-layout notices visible and full feedback readable in %s", (name) => {
    const restored = record(); restored.input.contextUnavailable = true;
    const { panel, size, position, actions, text } = create(name, false, [restored]);
    size.rows = 12;
    panel.handleInput("m");
    expect(text(100)).toContain("Background not saved");
    panel.handleInput("\x1b[B");
    expect(text(100)).toContain("Background not saved");
    size.rows = 8;
    expect(text(40)).toContain("Background not saved");
    expect(text(40)).toContain("? Help");
    panel.handleInput("?");
    let all = "";
    for (let i = 0; i < 40; i++) {
      // At eight terminal rows the document viewport is one line, so assemble
      // that viewport rather than inserting repeated frame chrome into the text.
      all += stripVTControlCharacters(panel.render(40).at(-2)!).trim() + " ";
      panel.handleInput("\x1b[B");
    }
    expect(all).toContain("Press i to copy into current round");
    for (const key of ["a", "s", "f", "d", "m", "i", "\x1b[C", "\x1b[D"]) panel.handleInput(key);
    expect(actions.accept).not.toHaveBeenCalled(); expect(actions.activate).not.toHaveBeenCalled();
    expect(actions.chooseModel).not.toHaveBeenCalled(); expect(actions.editOriginal).not.toHaveBeenCalled();
    expect(position.selectedId).toBe(1);
    panel.handleInput("\x1b");
    expect(text(100)).toContain("Background not saved");
  });

  it.each(["dark", "light"])("prioritizes core actions and offers complete read-only help in %s", (name) => {
    const { panel, text, size, position, actions, theme } = create(name);
    vi.spyOn(theme, "bold").mockImplementation((value) => `\x1b[1m${value}\x1b[22m`);
    panel.handleInput("\r");
    for (const width of [20, 40, 80, 100]) {
      const output = text(width);
      const destination = width <= 40 ? "Editor" : "Editor only";
      expect(output).toContain(`a ${destination}`);
      expect(output).toMatch(width === 20 ? /\bs(?: |$)/m : /s Send(?: to Pi)?/);
      if (width > 20) {
        expect(output).toContain("?");
        expect(output).toContain("Esc Back");
      }
      const styled = panel.render(width).join("\n");
      const hints = [["a", destination]];
      if (width > 20) hints.push(["s", width < 48 ? "Send" : "Send to Pi"]);
      if (width > 20) hints.push(["Esc", "Back"]);
      for (const [key, label] of hints) {
        expect(styled).toContain(theme.fg("text", theme.bold(key!)) + " " + theme.fg("muted", label!));
        expect(styled).not.toContain(theme.bold(label!));
      }
    }
    panel.handleInput("?");
    let all = "";
    for (let i = 0; i < 50; i++) { all += text(40); panel.handleInput("\x1b[B"); }
    expect(all).toMatch(/^\s*#1 · model-1\s*$/m);
    for (const action of ["Accept", "Send to Pi", "Edit result", "Revise"]) expect(all).toContain(action);
    for (const key of ["a", "s", "f", "m"]) panel.handleInput(key);
    expect(actions.accept).not.toHaveBeenCalled(); expect(actions.activate).not.toHaveBeenCalled();
    expect(position.selectedId).toBe(1);
    panel.handleInput("\x1b");
    size.rows = 8;
    expect(text(40)).toContain("a Editor"); expect(text(40)).toContain("s Send");
    expect(text(40)).toContain("?"); expect(text(40)).not.toContain("Enter Inspect");
    panel.handleInput("o");
    size.rows = 24;
    expect(text(20)).toContain("Original prompt");
    expect(text(20)).toContain("a Editor");
    panel.handleInput("a"); expect(actions.accept).toHaveBeenCalledWith(1);
  });

  it("only advertises comparison focus switching when a comparison is active", () => {
    const { panel, text } = create("dark", false, [record(1), record(2)]);
    panel.handleInput("\r"); panel.handleInput("?");
    let help = "";
    for (let i = 0; i < 20; i++) { help += text(); panel.handleInput("\x1b[B"); }
    expect(help).not.toContain("Switch compared result");
    panel.handleInput("\x1b"); panel.handleInput("c"); panel.handleInput("?");
    help = "";
    for (let i = 0; i < 20; i++) { help += text(); panel.handleInput("\x1b[B"); }
    expect(help).toContain("Switch compared result");
  });

  it("describes the current arrow-key focus without changing the selected target", () => {
    const { panel, text, position } = create();
    expect(text(40)).not.toContain("↑↓ select");
    expect(text(100)).toContain("Tab: Read");
    panel.handleInput("\t");
    expect(text(40)).toContain("↑↓ scroll"); expect(text(100)).toContain("↑↓ scroll");
    panel.handleInput("\x1b[B");
    expect(position.selectedId).toBe(1);
    expect(text(100)).toContain("Tab: Select");
    panel.handleInput("\t"); expect(text(40)).not.toContain("↑↓ scroll");
  });
});

describe("history storage details", () => {
  it("keeps storage sections and the scroll anchor fixed when saving finishes", () => {
    const { panel, actions } = create("dark", true);
    const status = { state: "saving" as "saving" | "saved", path: "/session.prompt-refine.json",
      savedIds: [11], memoryOnlyIds: [22, 33], omittedIds: [33] };
    Object.assign(actions, { historyStorage: () => status });
    panel.handleInput("b");
    const render = () => panel.render(40).map((line) => stripVTControlCharacters(line).trim());
    const saving = render();
    panel.handleInput("\x1b[B"); panel.handleInput("\x1b[B");
    const scrolledSaving = render();
    status.state = "saved";
    const scrolledSaved = render();
    panel.handleInput("\x1b[H");
    const saved = render();
    expect(saving.join("\n")).toContain("Saving…");
    expect(saved.find((line) => /^Saved(?:$| ·)/.test(line))).toBeDefined();
    for (const label of ["File", "Confirmed saved runs", "Memory-only / pending runs", "Capacity omissions"]) {
      expect(saving.indexOf(label)).toBeGreaterThan(0);
      expect(saved.indexOf(label)).toBe(saving.indexOf(label));
    }
    expect(scrolledSaved).toEqual(scrolledSaving);
    expect(saved).toContain("#11");
    expect(saved).toContain("#22, #33");
    expect(saved).toContain("#33");
  });

  it.each(["dark", "light"])("shows live status, saved IDs, omissions and a sanitized path in %s", (name) => {
    const { panel, actions, size, position, text, theme } = create(name, true);
    const status = { state: "saved" as "saved" | "save-error", path: "/项目/中文😀\x1b[2J/session.jsonl.prompt-refine.json", savedIds: [1], memoryOnlyIds: [2], omittedIds: [2] };
    Object.assign(actions, { historyStorage: () => status });
    expect(text(40)).not.toContain("b: Storage");
    panel.handleInput("?");
    expect(text(100)).toMatch(/b +History storage status and file location/);
    panel.handleInput("\x1b");
    panel.handleInput("b");
    const first = panel.render(100).join("\n");
    expect(first).toContain("Confirmed saved runs"); expect(first).toContain("#1");
    expect(first).toContain("Memory-only / pending runs"); expect(first).toContain("#2");
    expect(first).not.toContain("\x1b[2J");
    status.state = "save-error";
    expect(panel.render(100).join("\n")).toContain(theme.fg("error", "Save failed · saving paused until reload"));
    for (const [width, rows] of [[20, 12], [40, 8], [100, 40]] as const) {
      size.rows = rows;
      for (const key of ["\x1b[H", "\x1b[6~", "\x1b[F"]) {
        panel.handleInput(key);
        const lines = panel.render(width);
        expect(lines).toHaveLength(panelLayout(width, rows).height);
        expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
      }
    }
    panel.handleInput("a"); panel.handleInput("m"); panel.handleInput("d");
    expect(actions.accept).not.toHaveBeenCalled(); expect(actions.chooseModel).not.toHaveBeenCalled();
    panel.handleInput("\x1b"); expect(position.selectedId).toBe(1);
    expect(panel.render(100).join("\n")).toContain(theme.fg("text", theme.bold("Usage")));
  });
});

describe("top action hints", () => {
  it.each(["dark", "light"])("keeps empty pages full-width and advertises only usable actions in %s", (name) => {
    for (const usage of [false, true]) for (const archived of [false, true]) {
      if (usage && archived) continue;
      const f = create(name, usage, archived ? [{ ...record(), archivedAt: 1 }] : []);
      const launchModel = f.actions.launchModel = vi.fn(() => "provider/模型😀\x1b[2J");
      for (const [width, rows] of [[120, 40], [40, 24], [20, 12], [40, 8], [10, 8], [120, 40]] as const) {
        f.size.rows = rows;
        for (const key of ["\t", "\x1b[B", "\x1b[6~", "\t"]) f.panel.handleInput(key);
        const frame = f.panel.render(width);
        const plain = frame.map(stripVTControlCharacters);
        const text = plain.join("\n");
        const layout = panelLayout(width, rows);
        const empty = frame.findIndex((line) => line.includes(usage ? "No records" : "No current"));
        if (width === 120) expect(frame[empty]).toContain(f.theme.fg("muted", usage ? "No records yet." : "No current prompts."));
        if (!usage) {
          const action = formatKeyHint(["n", width < 11 ? "New" : "New draft"], f.theme);
          const actionRow = frame.findIndex((line) => line.startsWith(" ".repeat(layout.inset) + action));
          expect(actionRow).toBeGreaterThanOrEqual(0);
          expect(frame.at(-1)).not.toContain(action);
          if (rows === 8) expect(empty).toBe(-1);
          if (width >= 40 && rows > 8) expect(actionRow).toBe(empty + 1);
        } else if (width >= 20) {
          expect(plain.at(-1)).toMatch(/n:? New/);
        }
        expect(text).not.toContain("│");
        for (const unavailable of ["0 prompts", "0 runs", "↑↓ select", "↑↓ scroll", "Inspect", "i Edit", "m Model", "Tab Read"]) {
          expect(text).not.toContain(unavailable);
        }
        expect(text).toMatch(/Esc:? Close/);
        expect(text).not.toContain("p: Preferences");
        expect(text).not.toContain("Optimizer:");
        expect(text).not.toContain("Refine model:");
        if (width === 120) expect(frame.join("\n")).toContain(formatKeyHint(["?", "Help"], f.theme, 1, "secondary"));
        expect(frame.join("\n")).not.toContain("\x1b[2J");
        expect(frame).toHaveLength(layout.height);
        expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
      }
      expect(launchModel).not.toHaveBeenCalled();
      f.panel.handleInput("?");
      const help = f.text(120).replace(/ {2,}/g, " ");
      for (const unavailable of ["Focus:", "Enter Inspect", "Tab Read", "i Edit original", "m Run model"]) expect(help).not.toContain(unavailable);
      expect(help).toContain("n New");
      expect(help).toContain("p Preferences");
      f.panel.handleInput("\x1b");
      f.panel.handleInput("n");
      expect(f.actions.editOriginal).toHaveBeenCalledExactlyOnceWith();
      expect(f.actions.run).not.toHaveBeenCalled();
      expect(f.actions.chooseModel).not.toHaveBeenCalled();
    }
  });
  it.each(["dark", "light"])("places empty Preview and Usage hints beside or below tabs in %s", (name) => {
    for (const usage of [false, true]) {
      const { panel, theme, size } = create(name, usage, []);
      for (const [width, rows] of [[100, 40], [40, 24], [20, 12], [40, 8], [100, 40]] as const) {
        size.rows = rows;
        const frame = panel.render(width);
        const lines = frame.map(stripVTControlCharacters);
        const layout = panelLayout(width, rows);
        const tabs = lines.findIndex((line) => line.includes(usage ? "Usage" : "Preview"));
        const back = lines.findIndex((line) => /Esc:? Close/.test(line));
        const content = lines.findIndex((line) => line.includes(usage ? "No records" : "n New draft"));
        expect(back).toBeGreaterThanOrEqual(0);
        expect(content).toBeGreaterThan(0);
        if (workspaceTabs(layout, usage ? "Usage" : "Preview", theme).length) {
          expect(back).toBeGreaterThan(content);
          expect(tabs).toBeGreaterThanOrEqual(0);
        }
        expect(frame[back]).toContain(formatKeyHint(["Esc", "Close"], theme, 1, lines[back]!.includes("Esc:") ? "secondary" : "secondary-compact"));
        expect(frame).toHaveLength(layout.height);
        expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
        expect(lines.filter((line) => /Esc:? Close/.test(line))).toHaveLength(1);
      }
    }
  });
  it.each(["dark", "light"])("keeps hint columns and visibility fixed across Tab toggles in %s", (name) => {
    const { panel } = create(name);
    for (let width = 20; width <= 140; width++) {
      const hints = () => frameHints(panel.render(width)).map(stripVTControlCharacters);
      const before = hints();
      expect(before.join("\n")).toMatch(/Esc:? Close/);
      panel.handleInput("\t");
      const after = hints();
      expect(after.map((line) => line.replace(/(Tab:?) Select/, "$1 Read  ").trimEnd()), `hints at width ${width}`)
        .toEqual(before.map((line) => line.trimEnd()));
      panel.handleInput("\t");
      expect(hints()).toEqual(before);
    }
  });
});
