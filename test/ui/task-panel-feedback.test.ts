import { frameHeader, frameHints } from "../support/panel-chrome.js";
import { getKeybindings, visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatKeyHint } from "../../src/key-hints.js";
import { panelLayout, workspaceTabs } from "../../src/panel-layout.js";
import { TaskPanel } from "../../src/task-panel.js";
import { workspaceLayout } from "../../src/workspace-overlay.js";
import { create, record, selectedTreeRow } from "../support/task-panel.js";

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
    expect(text(40)).toContain("a Accept");
    expect(text(40)).toContain("?");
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
      const destination = "Accept";
      expect(output).toContain(`a ${destination}`);
      if (width > 20) {
        expect(output).toContain("?");
        expect(output).toContain("Esc Back");
      }
      const styled = panel.render(width).join("\n");
      const hints = [["a", destination]];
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
    for (const action of ["Accept into Pi editor", "Edit result", "Revise"]) expect(all).toContain(action);
    for (const key of ["a", "s", "f", "m"]) panel.handleInput(key);
    expect(actions.accept).not.toHaveBeenCalled(); expect(actions.activate).not.toHaveBeenCalled();
    expect(position.selectedId).toBe(1);
    panel.handleInput("\x1b");
    size.rows = 8;
    expect(text(40)).toContain("a Accept");
    expect(text(40)).toContain("?"); expect(text(40)).not.toContain("Enter Inspect");
    panel.handleInput("o");
    size.rows = 24;
    expect(text(20)).toContain("Original prompt");
    expect(text(20)).toContain("a Accept");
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
    expect(text(40)).not.toContain("↑↓ Scroll");
    expect(text(100)).toContain("Tab Read");
    panel.handleInput("\t");
    expect(text(100).split("\n").at(-1)).toContain("↑↓ Scroll result");
    expect(frameHeader(panel.render(100)).join("\n")).not.toMatch(/↑↓/);
    panel.handleInput("\x1b[B");
    expect(position.selectedId).toBe(1);
    expect(text(100)).toContain("Tab Select");
    panel.handleInput("\t"); expect(text(100).split("\n").at(-1)).toContain("↑↓ Select prompt");
  });

  it.each(["dark", "light"])("changes heading styles and footer while keeping Prompts aligned (%s)", (name) => {
    const records = Array.from({ length: 24 }, (_, i) => ({ ...record(i + 1, i + 1), archivedAt: 1 }));
    const run = records[11]!;
    run.acceptedAt = 1;
    const { actions, theme, size, position } = create(name, true, records);
    const panel = new TaskPanel(actions, theme, () => size.rows, getKeybindings(), true, position,
      width => workspaceLayout(width, size.rows));
    const divider = theme.fg("muted", " │ ");
    const selected = theme.getBgAnsi("selectedBg");
    for (const { width, rows, long } of [{ width: 120, rows: 40, long: true }, { width: 82, rows: 12, long: false }]) {
      size.rows = rows;
      position.selectedId = run.id;
      run.candidate!.text = long ? Array.from({ length: 80 }, (_, i) => `Result line ${i} 中文😀`).join("\n") : "Short 中文😀";
      const frame = () => panel.render(width);
      const first = frame();
      const headingAt = first.findIndex(line => line.includes(divider) && stripVTControlCharacters(line).includes("Prompt list"));
      expect(headingAt).toBeGreaterThanOrEqual(0);
      const heading = stripVTControlCharacters(first[headingAt]!);
      const inset = " ".repeat(workspaceLayout(width, size.rows).inset);
      expect(heading.split(" │ ")[0]?.trimEnd()).toBe(inset + " Prompt list");
      expect(heading.split(" │ ")[1]?.trimEnd()).toBe(" Result  · model-12");
      const expectFocus = (lines: string[], reading: boolean) => {
        const [list, preview] = lines[headingAt]!.split(divider);
        const listTitle = theme.fg(reading ? "muted" : "accent", theme.bold(" Prompt list "));
        const resultTitle = theme.fg(reading ? "accent" : "muted", theme.bold(" Result "));
        expect(list?.trimEnd()).toBe(inset + (reading ? listTitle : theme.bg("customMessageBg", listTitle)));
        expect(preview?.trimEnd()).toBe((reading ? theme.bg("customMessageBg", resultTitle) : resultTitle)
          + theme.fg("muted", " · model-12"));
        expect(stripVTControlCharacters(lines[headingAt]!)).toBe(heading);
      };
      expectFocus(first, false);
      expect(selectedTreeRow(first, theme)?.split(divider)[0]).toContain(selected);
      expect(first.join("\n")).toContain(theme.fg("success", "✓ Accepted"));
      panel.handleInput("\t");
      if (long) panel.handleInput("\x1b[6~");
      const reading = frame();
      expectFocus(reading, true);
      if (long) {
        expect(first.join("\n")).toContain("Result line 0");
        expect(reading.join("\n")).not.toContain("Result line 0");
      } else expect(reading.join("\n")).toContain("Short 中文😀");
      const left = (lines: string[]) => lines.slice(headingAt + 1, -1).map(line => line.split(divider)[0]);
      expect(left(reading)).toEqual(left(first));
      expect(stripVTControlCharacters(left(reading).join("\n"))).toContain("No current prompts.");
      expect(stripVTControlCharacters(left(reading).join("\n"))).toContain("n New draft");
      const positionBefore = structuredClone(position);
      for (let i = 0; i < 20; i++) {
        panel.handleInput("\t");
        const next = frame();
        expect(next).toHaveLength(reading.length);
        expect(next.map(visibleWidth).every(cells => cells <= width)).toBe(true);
        expect(next.slice(0, headingAt)).toEqual(reading.slice(0, headingAt));
        expect(next.slice(headingAt + 1, -1)).toEqual(reading.slice(headingAt + 1, -1));
        expectFocus(next, i % 2 === 1);
        expect(position).toEqual(positionBefore);
      }
      panel.handleInput("\t");
      panel.handleInput("\x1b[B");
      expect(position.selectedTaskId).toBe(11);
      expect(position.scrolls).toEqual(positionBefore.scrolls);
      position.selectedTaskId = undefined;
    }
    expect(actions.accept).not.toHaveBeenCalled();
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
    expect(panel.render(100).join("\n")).toContain(theme.fg("text", theme.bold("Refine")));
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
        const empty = frame.findIndex((line) => line.includes("No current"));
        if (width === 120) expect(frame[empty]).toContain(f.theme.fg("text", "No current prompts."));
        {
          const actionRow = plain.findIndex(line => /(?:^| )n(?::? New|\s|$)/.test(line));
          expect(actionRow, `${width}×${rows}, history ${archived}`).toBeGreaterThanOrEqual(0);
          if (width >= 40 && rows > 8) {
            if (archived) expect(actionRow).toBe(empty + 1);
            else {
              expect(actionRow).toBeGreaterThan(empty + 1);
              expect(plain.slice(empty + 1, actionRow).map(line => line.trim()).join(" ")).toContain("Refine a prompt");
              expect(frame[actionRow]).toContain(f.theme.fg("accent", f.theme.bold("n") + " New draft"));
            }
            expect(plain.at(-1)).not.toMatch(/n:? New/);
          }
        }
        expect(text).not.toContain("│");
        for (const unavailable of ["0 prompts", "0 runs", "↑↓ select", "↑↓ scroll", "Inspect", "i Edit", "m Model", "Tab Read"]) {
          expect(text).not.toContain(unavailable);
        }
        expect(text).toMatch(width === 10 ? /\bEsc\b/ : /Esc:? Close/);
        expect(text).not.toContain("Tab Read");
        expect(text).not.toContain("Optimizer:");
        expect(text).not.toContain("Refine model:");
        if (width === 120) expect(frame.join("\n")).toContain(formatKeyHint(["?", "Help"], f.theme));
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
        const tabs = lines.findIndex((line) => line.includes("Prompts"));
        const back = lines.findIndex((line) => /Esc:? Close/.test(line));
        const content = lines.findIndex((line) => line.includes("n New draft"));
        expect(back).toBeGreaterThanOrEqual(0);
        expect(content).toBeGreaterThan(0);
        if (workspaceTabs(layout, "Prompts", theme).length) {
          expect(back).toBeGreaterThan(content);
          expect(tabs).toBeGreaterThanOrEqual(0);
        }
        expect(frame[back]).toContain(formatKeyHint(["Esc", "Close"], theme));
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
      expect(after.map((line) => line.replace(/(Tab:?) Select/, "$1 Read  ").replace(/↑↓ Scroll( result)?/, (_, result) => result ? "↑↓ Select prompt" : "↑↓ Select").trimEnd()), `hints at width ${width}`)
        .toEqual(before.map((line) => line.trimEnd()));
      panel.handleInput("\t");
      expect(hints()).toEqual(before);
    }
  });
});
