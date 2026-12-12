import { frameHeader } from "../support/panel-chrome.js";
import { KeybindingsManager, TUI_KEYBINDINGS, visibleWidth, type TUI } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "../../src/config.js";
import { formatKeyHint } from "../../src/key-hints.js";
import { PreviewPanel } from "../../src/preview.js";
import { SettingsPage } from "../../src/ui/settings-page.js";
import { workspaceLayout } from "../../src/workspace-overlay.js";
import { RefineWorkspace, type SettingsResult } from "../../src/workspace.js";
import { getThemeByName } from "../support/pi-theme.js";
import { create, footer, options, panelLayout, textOf } from "../support/workspace.js";

describe("shared refine workspace", () => {

  it.each([20, 40, 80])("keeps instruction values readable at %i columns", (width) => {
    const { workspace } = create();
    for (const [instructions, value] of [["first", "First"], ["always", "Always"], ["off", "Off"]] as const) {
      workspace.openSettings({ instructions, tree: true, skills: false });
      const selected = workspace.render(width).map(stripVTControlCharacters).find((line) => line.includes("› "));
      expect(selected).toContain(value);
    }
  });

  it.each(["dark", "light"])("renders aligned columns, group headings and full row focus in %s", (name) => {
    const { workspace, theme } = create(40, name, true);
    workspace.openSettings();
    const rendered = workspace.render(100);
    const lines = rendered.map(stripVTControlCharacters);
    expect(rendered[1]).toContain(theme.fg("text", theme.bold("Settings")));
    expect(textOf(rendered)).toContain(theme.fg("text", theme.bold("Context")));
    const rules = lines.find((line) => line.includes("Project instructions"))!;
    const tree = lines.find((line) => line.includes("Directory tree"))!;
    const skills = lines.find((line) => line.includes("Skill metadata"))!;
    expect(rules.indexOf("Always")).toBe(tree.indexOf("[x] On"));
    expect(tree.indexOf("[x] On")).toBe(skills.indexOf("[ ] Off"));
    expect(rules.indexOf("AGENTS.md")).toBe(tree.indexOf("Default tree"));
    expect(tree.indexOf("Default tree")).toBe(skills.indexOf("Skill names"));
    expect(textOf(lines)).toContain("Default model");
    const before = lines.findIndex((line) => line.includes("Directory tree"));
    workspace.handleInput("\x1b[B");
    expect(workspace.render(100).findIndex((line) => line.includes("Directory tree"))).toBe(before);
    expect(textOf(workspace.render(100))).toContain(formatKeyHint(["↑↓", "Move"], theme));
  });

  it.each(["dark", "light"])("bounds the Settings table and aligns its sections on wide terminals in %s", (name) => {
    const { workspace, theme } = create(50, name, true);
    workspace.openSettings();
    try {
      for (const width of [100, 120, 160, 200]) {
        const lines = workspace.render(width);
        const body = lines.map((line) => stripVTControlCharacters(line).slice(1, -1));
        const column = (label: string, value: string) => visibleWidth(body.find((line) => line.includes(label))!.split(value)[0]!);
        expect(column("Directory tree", "[x] On")).toBe(column("Request timeout", "60 seconds"));
        expect(column("Directory tree", "Default tree")).toBe(column("Request timeout", "Excludes queue time"));
        const optimizer = body.findIndex((line) => line.trim() === "Optimizer");
        expect(body[optimizer - 1]?.trim()).toBe("");
        const focus = lines.find((line) => line.includes(theme.getBgAnsi("selectedBg")) && line.includes("Project instructions"))!;
        const focusSurface = focus.split(theme.getBgAnsi("selectedBg"))[1]!.split("\x1b[49m")[0]!;
        expect(visibleWidth(focusSurface)).toBe(Math.min(108, workspaceLayout(width, 50).innerWidth));
      }
    } finally { workspace.dispose(); }
  });

  it.each(["dark", "light"])("keeps a continuous highlight around clipped Unicode values in %s", (name) => {
    const { workspace, actions, theme } = create(40, name, true);
    actions.optimizer = () => ({ model: "provider/中文😀é".repeat(12), thinking: "high", thinkingEnabled: true });
    workspace.openSettings(undefined, 3);
    for (const width of [40, 80, 100]) {
      const row = workspace.render(width).find((line) => /› (?:Model|Default model)/.test(stripVTControlCharacters(line)))!;
      expect(row).toContain("…");
      expect(row.slice(row.indexOf("›"), row.indexOf("\x1b[49m"))).not.toContain("\x1b[0m");
      expect(row).toContain(theme.bg("selectedBg", "").split("\x1b[49m")[0]);
      expect(visibleWidth(row)).toBe(width);
    }
  });

  it("removes the dirty marker when a staged toggle returns to its original value", () => {
    const { workspace, theme } = create(24, "dark", true);
    workspace.openSettings(undefined, 1);
    const marker = theme.fg("warning", "*");
    const frame = () => workspace.render(32).join("\n");
    expect(frame()).not.toContain(marker);
    workspace.handleInput(" ");
    expect(frame()).toContain(marker);
    workspace.handleInput(" ");
    expect(frame()).not.toContain(marker);
    workspace.dispose();
  });

  it.each(["dark", "light"])("moves the accent and full-row highlight with Settings focus in %s", (name) => {
    const { workspace, theme, actions } = create(40, name, true);
    const row = (frame: string[], label: string) => frame.find((line) => stripVTControlCharacters(line).includes(label))!;
    try {
      workspace.openSettings({ ...actions.context(), instructions: "off" });
      for (const width of [100, 60, 40, 100]) {
        const before = workspace.render(width);
        const selected = row(before, "Project instructions");
        expect(stripVTControlCharacters(selected)).toMatch(/› Project instructions:? +Off/);
        expect(selected).toContain(theme.getBgAnsi("selectedBg") + theme.fg("warning", "*") + theme.fg("accent", "› "));
        expect(before.join("\n")).toContain("Ctrl+S to save.");
        expect(selected).toContain(theme.fg("accent", "Off"));
        expect(row(before, "Directory tree")).toContain(theme.fg("muted", "[x] On"));
        workspace.handleInput("\x1b[B");
        const after = workspace.render(width);
        expect(row(after, "Directory tree")).toContain(theme.getBgAnsi("selectedBg") + theme.fg("accent", "› "));
        expect(row(after, "Directory tree")).toContain(theme.fg("accent", "[x] On"));
        expect(row(after, "Project instructions")).toContain(theme.fg("muted", "Off"));
        expect(row(after, "Project instructions")).not.toContain(theme.getBgAnsi("selectedBg"));
        workspace.handleInput("\x1b[A");
        expect(row(workspace.render(width), "Project instructions")).toBe(selected);
      }
      expect(actions.saveContext).not.toHaveBeenCalled();
    } finally { workspace.dispose(); }
  });

  it.each(["dark", "light"])("accents but does not bold focused values across resize in %s", (name) => {
    const { workspace, terminal, actions, theme } = create(40, name, true);
    const bold = vi.spyOn(theme, "bold").mockImplementation((text) => `\x1b[1m${text}\x1b[22m`);
    actions.optimizer = () => ({ model: "provider/中文😀\x1b[31m".repeat(8), thinking: "Unavailable", thinkingEnabled: false });
    try {
      workspace.openSettings(undefined, 3);
      for (const rows of [40, 8, 16, 40]) for (const width of [20, 40, 80, 160, 40]) {
        terminal.rows = rows;
        const frame = workspace.render(width);
        const row = frame.find((line) => /› (?:Model|Default model)/.test(stripVTControlCharacters(line)))!;
        expect(row).toContain(theme.bold(width >= 80 ? "Default model" : "Model"));
        expect(row).not.toContain(theme.bold("provider/"));
        expect(row).not.toContain(theme.bold("Model:"));
        expect(row.slice(row.indexOf("›"), row.indexOf("\x1b[49m"))).not.toContain("\x1b[0m");
        expect(row).toContain(theme.bg("selectedBg", "X").split("X")[0]);
        expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
        expect(frame.join("\n")).not.toContain("\x1b[31m");
        expect(workspace.render(width)).toEqual(frame);
      }
      workspace.handleInput("\x1b[B");
      for (const width of [20, 40, 100]) {
        const frame = workspace.render(width);
        const current = frame.find((line) => stripVTControlCharacters(line).includes("› Thinking"))!;
        const previous = frame.find((line) => /(?:Model|Default model)(?::| {2})/.test(stripVTControlCharacters(line)))!;
        expect(current).toContain(theme.fg("dim", theme.bold("Thinking")));
        expect(current).toContain(theme.fg("dim", width === 20 ? "Una…" : "Unavailable"));
        expect(previous).toBeDefined();
        expect(previous).not.toContain("\x1b[1m");
      }
      expect(actions.chooseModel).not.toHaveBeenCalled();
      expect(actions.cycleThinking).not.toHaveBeenCalled();
      expect(actions.saveContext).not.toHaveBeenCalled();
      expect(actions.submit).not.toHaveBeenCalled();
    } finally { bold.mockRestore(); workspace.dispose(); }
  });

  it.each(["dark", "light"])("shares title, group strip and key styles between Main and Settings in %s", (name) => {
    const { workspace, theme } = create(40, name, true);
    const main = workspace.render(100);
    workspace.openSettings();
    const settings = workspace.render(100);
    expect(settings[1]).toContain(theme.fg("text", theme.bold("Settings")));
    expect(frameHeader(main).join("\n")).toContain(theme.bg("selectedBg", theme.fg("text", theme.bold(" Prompts "))));
    expect(frameHeader(settings).join("\n")).toContain(theme.bg("selectedBg", theme.fg("text", theme.bold(" Settings "))));
    expect(textOf(settings)).toContain(theme.fg("text", theme.bold("Context")));
    expect(footer(main)[0]).toContain(formatKeyHint(["a", "Accept"], theme));
    expect(footer(settings)[0]).toContain(formatKeyHint(["Enter", "Change"], theme));
    expect(main).toHaveLength(settings.length);
  });

  it.each(["dark", "light"])("keeps Settings content between the header and available shortcuts in %s", (name) => {
    const { workspace, terminal, actions, theme } = create(40, name, true);
    actions.optimizer = () => ({ model: "provider/中文😀\x1b[31m".repeat(8), thinking: "high", thinkingEnabled: true });
    for (const rows of [40, 12, 8, 5, 40]) for (const width of [20, 40, 100]) {
      terminal.rows = rows;
      for (const cursor of [0, 3, 4]) {
        workspace.openSettings(undefined, cursor);
        const lines = workspace.render(width);
        const plain = lines.map(stripVTControlCharacters);
        const layout = workspaceLayout(width, rows);
        const hints = footer(lines);
        const output = hints.join("\n");
        const save = [layout.innerWidth >= 40 ? "Ctrl+S" : "^S", "Save"] as const;
        if (layout.innerWidth >= 12) expect(output).toContain(formatKeyHint(save, theme));
        expect(output).toContain(formatKeyHint(["Esc", layout.innerWidth < 17 ? "" : "Close"], theme));
        if (layout.separatorHeight) {
          const divider = plain.findIndex((line) => /^[│ ]*─+[│ ]*$/u.test(line));
          expect(divider).toBeGreaterThan(0);
          expect(plain.findIndex((line) => line.includes("› "))).toBeGreaterThan(divider);
        }
        expect(lines).toHaveLength(panelLayout(width, rows).height);
        expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
        expect(lines.join("\n")).not.toContain("\x1b[31m");
        expect(workspace.render(width)).toEqual(lines);
      }
    }
    expect(actions.saveContext).not.toHaveBeenCalled();
    expect(actions.submit).not.toHaveBeenCalled();
  });

  it.each(["dark", "light"])("keeps optimizer values and detail bounded across widths in %s", (theme) => {
    for (const rows of [8, 16, 24, 40]) {
      for (const width of [12, 20, 40, 80, 160]) {
        const { workspace } = create(rows, theme, true);
        workspace.openSettings({ instructions: "off", tree: true, skills: false }, 3);
        for (const cursor of [3, 4]) {
          if (cursor === 4) workspace.handleInput("\x1b[B");
          const lines = workspace.render(width);
          expect(lines).toHaveLength(panelLayout(width, rows).height);
          for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(width);
          if (width >= 20) expect(textOf(lines)).toMatch(cursor === 3 ? /Model|Default model/ : /Thinking/);
        }
      }
    }
  });

  it("shows a full model value below the table and keeps long rows fixed", () => {
    const { workspace } = create(40, "dark", true);
    workspace.openSettings(undefined, 3);
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toMatch(/Default model +provider\/long-model-identifier-with-extra-details/);
    const lines = workspace.render(40).map(stripVTControlCharacters);
    const model = lines.findIndex((line) => line.includes("› Model:"));
    expect(lines[model]).toContain("…");
    expect(lines[model + 1]).toContain("Thinking:");
    workspace.handleInput("\x1b[B");
    expect(workspace.render(40).findIndex((line) => stripVTControlCharacters(line).includes("Model:"))).toBe(model);
  });

  it("drops notes before values and retains their information in the selected detail", () => {
    const { workspace, actions } = create(40, "dark", true);
    const prompt = "workspace/" + "long-policy-name-".repeat(3) + "end";
    const optimizer = actions.optimizer!();
    actions.optimizer = () => ({ ...optimizer, prompt });
    const lines = (width: number) => workspace.render(width).map((line) => stripVTControlCharacters(line).replace(/^│|│$/g, "").trim());
    const row = (frame: string[], label: string) => frame.find((line) => line.includes(label))!;
    try {
      workspace.openSettings(undefined, 8);
      const context = lines(100).join("\n");
      expect(context).not.toMatch(/Max (messages|characters) to include/);
      expect(context).toContain("Counts visible user and assistant messages only.");
      workspace.openSettings(undefined, 7);
      expect(row(lines(100), "Directory references")).toContain("Names from @directory refs");
      const narrowContext = lines(40).join(" ");
      expect(narrowContext).not.toContain("Names from @directory refs");
      expect(narrowContext).toContain("Sends names from @directory references, not file contents.");
      workspace.openSettings(undefined, 11);
      expect(row(lines(100), "Request timeout")).toMatch(/60 seconds +Excludes queue time/);
      const narrowOptimizer = lines(60);
      expect(row(narrowOptimizer, "Request timeout")).toMatch(/› Request timeout +60 seconds$/);
      expect(narrowOptimizer.join(" ")).toContain("Starts when the request runs, not in queue.");
      workspace.openSettings(undefined, 5);
      const policy = lines(100);
      expect(row(policy, "Optimization prompt")).toMatch(new RegExp(`${prompt}$`));
      expect(policy.join(" ")).toContain("not the main agent's prompt. Applies next round.");
      expect(lines(40).join("")).toContain(prompt);
    } finally { workspace.dispose(); }
  });

  it.each(["dark", "light"])("keeps Optimizer values and key details readable from 32 to 120 columns in %s", (name) => {
    const { workspace, actions, terminal } = create(16, name, true);
    const model = "provider/中文😀-long-model-with-a-distinctive-suffix";
    actions.optimizer = () => ({ model, thinking: "high", thinkingEnabled: true, thinkingDetail: "Inherited from current session. Changes save immediately." });
    const selected = { ...actions.context(), maxOutputTokens: 65536, timeoutMs: 300000, maxDraftChars: 100000 };
    for (const [width, rows] of [[120, 32], [80, 24], [60, 20], [40, 16], [32, 16], [80, 24]] as const) {
      terminal.rows = rows;
      for (const [cursor, value, detail] of [
        [3, /provider\//, ""],
        [4, /high/, "Inherited from current session. Changes save immediately."],
        [5, /(?:Optimization prompt|Prompt)/, "Refine's rewrite policy, not the main agent's prompt. Applies next round."],
        [10, /65,536 tokens/, "Includes reasoning; capped by model capacity."],
        [11, /300 (?:seconds)|300s/, "Starts when the request runs, not in queue. Running timers are unchanged."],
        [12, /100,000 (?:characters|chars)/, "Oversized drafts and revision instructions are rejected, not truncated. Existing work is kept."],
      ] as const) {
        workspace.openSettings(selected, cursor);
        const frame = workspace.render(width);
        const plain = frame.map((line) => stripVTControlCharacters(line).replace(/^│|│$/g, "").trim());
        const row = plain.find((line) => /^\*?› /.test(line))!;
        expect(row).toMatch(value);
        if (cursor !== 3) expect(row).not.toContain("…");
        else if (width === 120) expect(row).toContain(model);
        else expect(plain.slice(plain.indexOf(row) + 1).join("")).toContain(model);
        const detailText = (lines: string[]) => lines.slice(lines.findIndex((line) => line === row) + 1)
          .filter((line) => !line.startsWith("PgUp/PgDn") && !line.endsWith("›") && !line.startsWith("╰")).join(" ");
        const pages = Number(plain.find((line) => line.startsWith("PgUp/PgDn"))?.split("/").at(-1) ?? 1);
        const detailPages = [detailText(plain)];
        for (let page = 2; page <= pages; page++) {
          workspace.handleInput("\x1b[6~");
          const lines = workspace.render(width).map((line) => stripVTControlCharacters(line).replace(/^│|│$/g, "").trim());
          expect(lines).toContain(row);
          expect(lines.join(" ")).toContain(`${page}/${pages}`);
          detailPages.push(detailText(lines));
        }
        expect(detailPages.join(" ").replace(/ +/g, " ")).toContain(detail);
        expect(plain.join(" ")).not.toMatch(/Advanced|Choose the prompt refinement model|Set refinement reasoning effort/);
        expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
      }
    }
    expect(actions.saveContext).not.toHaveBeenCalled();
    expect(actions.submit).not.toHaveBeenCalled();
  });

  it("pages a long model ID in the selected detail without moving or saving the setting", () => {
    const { workspace, actions } = create(12, "dark", true);
    const model = `provider/${"中文😀-unusually-long-".repeat(12)}complete`;
    actions.optimizer = () => ({ model, thinking: "high", thinkingEnabled: true });
    workspace.openSettings(undefined, 3);
    const plain = () => workspace.render(40).map((line) => stripVTControlCharacters(line).replace(/^│|│$/g, "").trim());
    const first = plain();
    const selected = first.find((line) => line.startsWith("› Model"))!;
    expect(selected).toContain("…");
    const hint = first.find((line) => line.startsWith("PgUp/PgDn"))!;
    const pages = Number(hint.match(/1\/(\d+)$/)?.[1]);
    expect(pages).toBeGreaterThan(1);
    let id = "";
    for (let i = 1; i <= pages; i++) {
      const lines = plain();
      const lastSetting = Math.max(...lines.map((line, index) => /(?:Model:|Thinking:|Optimization prompt)/.test(line) ? index : -1));
      const page = lines.findIndex((line) => line.startsWith("PgUp/PgDn"));
      expect(lines).toContain(selected);
      expect(lines[page]).toContain(`${i}/${pages}`);
      id += lines.slice(lastSetting + 1, page).join("");
      workspace.handleInput("\x1b[6~");
    }
    expect(id).toBe(model + "Confirm in the selector to save.");
    workspace.handleInput("\x1b[5~");
    expect(plain().join(" ")).toContain(`${pages - 1}/${pages}`);
    workspace.handleInput("\x1b[B");
    expect(plain().join(" ")).not.toContain("PgUp/PgDn");
    expect(actions.chooseModel).not.toHaveBeenCalled();
    expect(actions.saveContext).not.toHaveBeenCalled();
  });

  it("stages and saves the draft limit under Context when Optimizer is absent", async () => {
    const { workspace, actions } = create(16, "light");
    workspace.openSettings(undefined, 6);
    workspace.handleInput("\x1b[A");
    workspace.handleInput("\x1b[A");
    expect(stripVTControlCharacters(textOf(workspace.render(40)))).toContain("› Draft: 16,000 characters");
    workspace.handleInput("\r");
    expect(stripVTControlCharacters(textOf(workspace.render(40)))).toMatch(/(?:Enter|↵) Stage/);
    workspace.handleInput("\x15"); workspace.handleInput("42000"); workspace.handleInput("\r");
    expect(actions.saveContext).not.toHaveBeenCalled();
    workspace.handleInput("\x13");
    expect(actions.saveContext).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ maxDraftChars: 42000 }));
    await vi.waitFor(() => expect(textOf(workspace.render(80))).toContain("Context saved"));
    expect(actions.submit).not.toHaveBeenCalled();
  });

  it.each(["dark", "light"])("keeps the Settings hint stable across groups and widths in %s", (name) => {
    const { workspace, theme } = create(40, name, true);
    workspace.openSettings();
    const timing = theme.fg("muted", "Context changes take effect next round");
    for (const width of [20, 40, 100]) {
      for (const context of [false, true]) {
        workspace.handleInput("\t");
        const lines = workspace.render(width);
        expect(textOf(lines)).not.toMatch(/Ctrl\+S to save|Changes save on confirmation/);
        if (width === 100) {
          expect(frameHeader(lines).join("\n").includes(timing)).toBe(context);
          expect(textOf(lines)).toContain(formatKeyHint(["Ctrl+S", "Save"], theme));
        }
      }
    }
    workspace.handleInput(" ");
    for (let i = 0; i < 3; i++) {
      workspace.handleInput("\t");
      const lines = workspace.render(100);
      expect(frameHeader(lines).join("\n")).toContain(theme.fg("warning", "Unsaved settings changes"));
      expect(textOf(lines)).not.toContain(timing);
      expect(stripVTControlCharacters(textOf(lines))).toContain("Esc Discard");
    }
  });

  it.each([0, 3])("aligns Settings action and navigation rows at cursor %i", (cursor) => {
    const { workspace } = create(40, "dark", true);
    workspace.openSettings(undefined, cursor);
    const hints = footer(workspace.render(100)).map((line) => stripVTControlCharacters(line).replace(/^│|│$/g, "").trim());
    expect(hints).toEqual([`Ctrl+S Save · Enter ${cursor === 3 ? "Choose" : "Change"} · Tab Group · ↑↓ Move · ←→ Tabs · Esc Close`]);
  });

  it.each(["dark", "light"])("aligns Settings hints across groups, dirty/disabled states and resize in %s", (name) => {
    for (const optimizer of [false, true]) {
      const { workspace, actions, theme } = create(40, name, optimizer);
      if (optimizer) actions.optimizer = () => ({ model: "Not configured", thinking: "Unavailable", thinkingEnabled: false });
      for (const dirty of [false, true]) for (const cursor of optimizer ? [0, 3, 4, 5] : [0, 1, 2]) {
        workspace.openSettings({ ...actions.context(), tree: !dirty }, cursor);
        for (const width of [34, 40, 60, 80, 100, 160]) {
          const lines = workspace.render(width);
          const footerRows = footer(lines);
          const hints = footerRows.map(stripVTControlCharacters).join("\n");
          const action = cursor === 3 ? "Choose" : cursor === 4 ? undefined : cursor === 5 ? "Edit" : cursor === 0 ? "Change" : "Toggle";
          const back = dirty ? "Discard" : "Close";
          expect(hints).not.toContain("\t");
          if (width >= 100) expect(hints).toContain("←→ Tabs");
          if (width >= 100) expect(hints).toContain("Tab Group");
          expect(hints).toMatch(/(?:Ctrl\+S|\^S) Save/);
          expect(hints).toMatch(new RegExp(`Esc:? ${back}`));
          if (width >= 80) expect(footerRows).toHaveLength(1);
          else expect(footerRows.length).toBeLessThanOrEqual(2);
          expect(lines).toHaveLength(panelLayout(width, 40).height);
          for (const line of lines) expect(visibleWidth(line)).toBeLessThanOrEqual(width);
          if (width >= 80) {
            expect(hints).toContain(`Esc ${back}`);
            expect(hints).toContain("↑↓ Move");
            if (action) expect(hints).toContain(`Enter ${action}`);
            if (!action) expect(hints).not.toContain("Enter");
            expect(footerRows[0]).toContain(formatKeyHint(["Ctrl+S", dirty ? "Save changes" : "Save"], theme));
            expect(footerRows[0]).toContain(formatKeyHint(["Esc", dirty ? "Discard…" : "Close"], theme));
          }
          // Cache hits must retain the packed frame unchanged.
          expect(workspace.render(width)).toEqual(lines);
        }
      }
      expect(actions.saveContext).not.toHaveBeenCalled();
      expect(actions.submit).not.toHaveBeenCalled();
    }
  });

  it("preserves compact and single-line Settings hint fallbacks", () => {
    const { workspace, terminal } = create(40, "dark", true);
    for (const cursor of [0, 3]) {
      workspace.openSettings(undefined, cursor);
      for (const width of [12, 20, 24, 30]) {
        const footerRows = footer(workspace.render(width)).map(stripVTControlCharacters);
        expect(footerRows[0]).toMatch(width < 24 ? /Esc/ : /Esc Close/);
        expect(footerRows.join("\n")).toMatch(width === 12 ? /\^S/ : /\^S Save/);
        for (const line of footerRows) expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      }
      workspace.openSettings({ instructions: "always", tree: false, skills: false }, cursor);
      expect(footer(workspace.render(24)).map(stripVTControlCharacters).join("\n")).toMatch(/Esc:? Discard/);
    }
    terminal.rows = 5;
    expect(stripVTControlCharacters(footer(workspace.render(40)).at(-1)!).trim()).toBe("^S Save · ↵ Choose · Esc Discard");
    workspace.openSettings();
    expect(stripVTControlCharacters(footer(workspace.render(40)).at(-1)!).trim()).toBe("^S Save · ↵ Choose · ↑↓ · Esc Close");
    expect(stripVTControlCharacters(footer(workspace.render(12)).at(-1)!).trim()).toBe("^S Save  Esc");
  });

  it("keeps the inactive context notice visible and omits unavailable groups", () => {
    const { workspace, actions } = create();
    actions.contextEnabled = () => false;
    workspace.openSettings();
    const before = workspace.render(100);
    expect(textOf(before)).toContain("Project context is off");
    expect(textOf(before)).not.toMatch(/Optimizer|Advanced/);
    expect(textOf(before)).toContain("Draft character limit");
    workspace.handleInput("\t");
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toMatch(/› Workspace size +Max/);
  });

  it("keeps selected settings visible in a tiny viewport and retains their cursor", () => {
    const { workspace } = create(8);
    workspace.handleInput("\x1b[D");
    for (const label of ["Project instructions: Always", "Directory tree: [x] On", "Skill metadata: [ ] Off"]) {
      expect(stripVTControlCharacters(textOf(workspace.render(40)))).toContain(`› ${label}`);
      workspace.handleInput("\x1b[B");
    }
    for (let i = 0; i < 7; i++) workspace.handleInput("\x1b[B");
    workspace.handleInput("\x1b[C");
    workspace.handleInput("\x1b[D");
    expect(stripVTControlCharacters(textOf(workspace.render(40)))).toContain("› Directory tree: [x] On");
  });

  it.each([0, 1, 2, 3, 4, 5])("saves context with the same shortcut at cursor %i", async (cursor) => {
    const { workspace, actions } = create(40, "dark", true);
    workspace.openSettings();
    workspace.handleInput("\r");
    expect(actions.saveContext).not.toHaveBeenCalled();
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toMatch(/› Project instructions +Off/);
    if (cursor >= 3) workspace.handleInput("\t");
    for (let i = 0; i < cursor % 3; i++) workspace.handleInput("\x1b[B");
    expect(textOf(workspace.render(100))).toContain("Ctrl+S");
    workspace.handleInput("\x13");
    expect(actions.saveContext).toHaveBeenCalledExactlyOnceWith({ instructions: "off", tree: true, skills: false });
    expect(actions.chooseModel).not.toHaveBeenCalled();
    expect(actions.cycleThinking).not.toHaveBeenCalled();
    expect(actions.editSystemPrompt).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(textOf(workspace.render(100))).toContain("Context saved"));
  });

  it.each(["\x1b", "q", "\x1c"])("asks before dismissing dirty Settings with %j", (key) => {
    const { workspace, actions } = create(40, "dark", true);
    workspace.openSettings();
    workspace.handleInput("\r");
    expect(workspace.handleInput(key)).toBe(true);
    expect(textOf(workspace.render(100))).toContain("Discard unsaved settings?");
    expect(workspace.handleInput("y")).toBe("close");
    expect(actions.saveContext).not.toHaveBeenCalled();
  });

  it.each([8, 12, 40])("retains context selections and visible save errors for retry at %i rows", async (rows) => {
    const { workspace, actions } = create(rows, "dark", true);
    actions.saveContext.mockRejectedValueOnce(new Error("write failed"));
    workspace.openSettings();
    workspace.handleInput("\r");
    workspace.handleInput("\x13");
    await vi.waitFor(() => expect(textOf(workspace.render(100))).toContain("Could not save settings"));
    for (let i = 0; i < 3; i++) {
      workspace.handleInput("\t");
      const text = textOf(workspace.render(100));
      expect(text).toContain("Could not save settings");
      expect(text).toContain("Unsaved settings changes");
      expect(text).not.toContain("Context changes take effect next round");
    }
    expect(stripVTControlCharacters(textOf(workspace.render(100)))).toMatch(/› Project instructions +Off/);
    workspace.handleInput("\x13");
    await vi.waitFor(() => expect(actions.saveContext).toHaveBeenCalledTimes(2));
    expect(actions.saveContext).toHaveBeenLastCalledWith({ instructions: "off", tree: true, skills: false });
  });

  it("keeps the Settings frame before showing progress for a slow Shift+Tab save", async () => {
    const { workspace, actions } = create(40, "dark", true);
    vi.useFakeTimers();
    try {
      let thinking = "high";
      actions.optimizer = () => ({ model: "provider/model", thinking, thinkingEnabled: true });
      let resolve!: (notice: SettingsResult) => void;
      actions.cycleThinking!.mockImplementationOnce(() => {
        thinking = "low";
        return new Promise((done) => { resolve = done; });
      });
      workspace.openSettings();
      workspace.handleInput("\t");
      const before = workspace.render(100);
      workspace.handleInput("\x1b[Z");
      workspace.refreshSettings();
      await vi.advanceTimersByTimeAsync(149);
      expect(workspace.render(100)).toEqual(before);
      workspace.handleInput("\x1b[Z");
      expect(actions.cycleThinking).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(1);
      const saving = workspace.render(100);
      expect(stripVTControlCharacters(textOf(saving))).toMatch(/› Default model[\s\S]*Thinking +high/);
      expect(textOf(saving)).toContain("Saving…");
      expect(footer(saving)).toEqual(footer(before));
      for (const key of ["\x1b[D", "\x1b[C", "\t", "\x13", "\x1b[Z"]) {
        workspace.handleInput(key);
        expect(workspace.render(100)).toEqual(saving);
      }
      resolve({ message: "Thinking level saved", persisted: true });
      await vi.advanceTimersByTimeAsync(0);
      const saved = workspace.render(100);
      expect(saved[2]).toContain("Thinking level saved");
      expect(stripVTControlCharacters(textOf(saved))).toMatch(/Thinking +low/);
      workspace.handleInput("\t");
      workspace.handleInput("\t");
      expect(workspace.render(100)[2]).toBe(saved[2]);
      expect(stripVTControlCharacters(textOf(workspace.render(100)))).toContain("› Project instructions");
      expect(actions.cycleThinking).toHaveBeenCalledOnce();
      expect(actions.saveContext).not.toHaveBeenCalled();
      expect(actions.chooseModel).not.toHaveBeenCalled();
      expect(actions.editSystemPrompt).not.toHaveBeenCalled();
    } finally { workspace.dispose(); vi.useRealTimers(); }
  });

  it.each([false, true])("retains the numeric retry frame before progress (slow save: %s)", async (slow) => {
    const { workspace, actions, theme } = create(40, "dark", true);
    vi.useFakeTimers();
    try {
      let resolve!: (notice: SettingsResult) => void;
      actions.saveContext.mockRejectedValueOnce(new Error("write failed"))
        .mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
      workspace.openSettings(undefined, 12);
      workspace.handleInput("\r");
      workspace.handleInput("\x13");
      await vi.advanceTimersByTimeAsync(0);
      workspace.handleInput("\t");
      const before = workspace.render(100);
      expect(textOf(before)).toContain(theme.fg("warning", "Could not save settings. Retry with Ctrl+S."));
      expect(stripVTControlCharacters(textOf(before))).toContain("› ● 16,000");
      workspace.handleInput("\x13");
      workspace.handleInput("\x13");
      workspace.handleInput("\x1b");
      await vi.advanceTimersByTimeAsync(149);
      expect(workspace.render(100)).toEqual(before);
      expect(actions.saveContext).toHaveBeenCalledTimes(2);
      expect(actions.saveContext).toHaveBeenLastCalledWith(expect.objectContaining({ maxDraftChars: 16000 }));
      if (slow) {
        await vi.advanceTimersByTimeAsync(1);
        const saving = workspace.render(100);
        expect(saving[2]).toContain(theme.fg("muted", "Saving…"));
        expect(saving.slice(3)).toEqual(before.slice(3));
      }
      resolve({ message: "Context saved", persisted: true });
      await vi.advanceTimersByTimeAsync(1);
      expect(textOf(workspace.render(100))).toContain("Context saved");
      expect(textOf(workspace.render(100))).not.toMatch(/Could not save|Saving/);
    } finally { workspace.dispose(); vi.useRealTimers(); }
  });

  it.each([false, true])("keeps the optimization prompt confirmation before progress (slow save: %s)", async (slow) => {
    const { workspace, actions } = create(40, "dark", true);
    vi.useFakeTimers();
    try {
      let resolve!: (notice: SettingsResult) => void;
      const save = vi.fn(() => new Promise<SettingsResult>((done) => { resolve = done; }));
      actions.editSystemPrompt!.mockReturnValue({ text: "Original policy", save });
      workspace.openSettings(undefined, 5);
      workspace.handleInput("\r");
      workspace.handleInput(" updated");
      workspace.handleInput("\x13");
      const before = workspace.render(100);
      expect(textOf(before)).toContain("Save optimization prompt?");
      workspace.handleInput("y");
      workspace.handleInput("y");
      workspace.handleInput("\x1b");
      await vi.advanceTimersByTimeAsync(149);
      expect(workspace.render(100)).toEqual(before);
      expect(save).toHaveBeenCalledExactlyOnceWith("Original policy updated");
      if (slow) {
        await vi.advanceTimersByTimeAsync(1);
        const saving = workspace.render(100);
        const questionRow = before.findIndex((line) => line.includes("Save optimization prompt?"));
        expect(saving[questionRow]).toContain("Saving prompt…");
        expect(saving.filter((_, i) => i !== questionRow)).toEqual(before.filter((_, i) => i !== questionRow));
      }
      resolve({ message: "Optimization prompt saved", persisted: true });
      await vi.advanceTimersByTimeAsync(1);
      expect(textOf(workspace.render(100))).toContain("Optimization prompt saved");
      expect(textOf(workspace.render(100))).not.toContain("Saving prompt…");
    } finally { workspace.dispose(); vi.useRealTimers(); }
  });

  it.each(["dark", "light"])("keeps clean-settings save failures semantic without leaving stale warning styles (%s)", async (name) => {
    const { workspace, actions, theme } = create(40, name, true);
    actions.saveContext.mockRejectedValueOnce(new Error("write failed"));
    workspace.openSettings(); workspace.handleInput("\x13");
    await vi.waitFor(() => expect(textOf(workspace.render(100))).toContain(theme.fg("warning", "Could not save settings. Retry with Ctrl+S.")));
    workspace.handleInput("\r"); workspace.handleInput("\r"); workspace.handleInput("\r");
    expect(textOf(workspace.render(100))).toContain(theme.fg("muted", "Context changes take effect next round"));
    actions.cycleThinking!.mockRejectedValueOnce(new Error("write failed"));
    workspace.openSettings(undefined, 4); workspace.handleInput("\r");
    await vi.waitFor(() => expect(textOf(workspace.render(100))).toContain(theme.fg("warning", "Could not save thinking level.")));
    workspace.handleInput("\r");
    await vi.waitFor(() => expect(textOf(workspace.render(100))).toContain(theme.fg("muted", "Thinking level saved")));
  });

  it.each(["dark", "light"])("warns on applied-but-unpersisted settings and allows retry in %s", async (name) => {
    const { workspace, actions, terminal, theme } = create(40, name, true);
    const failure = { message: "Not persisted · Context applied in this process only", persisted: false };
    actions.saveContext.mockResolvedValueOnce(failure);
    workspace.openSettings(); workspace.handleInput("\r"); workspace.handleInput("\x13");
    await vi.waitFor(() => expect(textOf(workspace.render(100))).toContain(theme.fg("warning", failure.message)
      + theme.fg("muted", " · ") + theme.fg("warning", "Unsaved settings changes")));
    expect(textOf(workspace.render(100))).toContain("Settings");
    expect(textOf(workspace.render(100))).not.toContain("Context saved");
    for (const rows of [8, 12, 40]) {
      terminal.rows = rows;
      for (const width of [24, 100]) expect(textOf(workspace.render(width))).toContain("Not persisted");
      expect(workspace.render(100)).toHaveLength(panelLayout(100, rows).height);
    }
    workspace.handleInput("\x13");
    await vi.waitFor(() => expect(textOf(workspace.render(100))).toContain("Context saved"));
    terminal.rows = 40;
    actions.cycleThinking!.mockResolvedValueOnce({ message: "Not persisted · Thinking applied in this process only", persisted: false });
    workspace.openSettings(undefined, 4); workspace.handleInput("\r");
    await vi.waitFor(() => expect(textOf(workspace.render(100))).toContain(theme.fg("warning", "Not persisted · Thinking applied in this process only")));
    workspace.handleInput("\r");
    await vi.waitFor(() => expect(textOf(workspace.render(100))).toContain(theme.fg("muted", "Thinking level saved")));
  });

  it("keeps thinking save feedback visible above a short viewport", async () => {
    const { workspace } = create(12, "dark", true);
    workspace.openSettings(undefined, 4);
    workspace.handleInput("\r");
    await vi.waitFor(() => expect(textOf(workspace.render(80))).toContain("Thinking level saved"));
  });

  it("renders disabled thinking without offering or executing a change", () => {
    const { workspace, actions, theme } = create(40, "dark", true);
    actions.optimizer = () => ({ model: "Not configured", thinking: "Unavailable — select model first", thinkingEnabled: false });
    workspace.openSettings(undefined, 4);
    const output = textOf(workspace.render(100));
    expect(stripVTControlCharacters(output)).toContain("Unavailable — select model first");
    expect(output).toContain(theme.fg("dim", theme.bold("Thinking")));
    expect(output).toContain(theme.fg("dim", "Unavailable — select model first"));
    expect(output).not.toContain("Enter");
    expect(output).not.toContain("Cycle");
    for (const key of ["\r", " ", "\x1b[Z"]) workspace.handleInput(key);
    expect(actions.cycleThinking).not.toHaveBeenCalled();
    expect(actions.saveContext).not.toHaveBeenCalled();
  });

  it.each(["dark", "light"])("highlights one full-width focus row in %s", (name) => {
    const { workspace, theme } = create(40, name, true);
    workspace.openSettings();
    const bg = vi.spyOn(theme, "bg");
    workspace.render(100);
    const selected = bg.mock.calls.filter(([color]) => color === "selectedBg");
    expect(selected).toHaveLength(2); // Workspace tab and keyboard focus.
    const focus = selected.filter(([, text]) => stripVTControlCharacters(text).startsWith("› "));
    expect(focus).toHaveLength(1);
    expect(visibleWidth(focus[0]![1])).toBe(panelLayout(100, 40).innerWidth);
    bg.mockRestore();
  });

  it("keeps the focused context option and its explanation together on short screens", () => {
    const { workspace } = create(12, "dark", true);
    workspace.openSettings(undefined, 2);
    const output = stripVTControlCharacters(textOf(workspace.render(80)));
    expect(output).toContain("› Skill metadata");
    expect(output).toContain("Includes names and descriptions only; does not run skills.");
  });

  it("ignores late save progress, completion and stale input after disposal", async () => {
    const { workspace, actions } = create();
    vi.useFakeTimers();
    try {
      let resolve!: (notice: SettingsResult) => void;
      actions.saveContext.mockImplementation(() => new Promise((done) => { resolve = done; }));
      workspace.handleInput("\x1b[D");
      workspace.handleInput(" ");
      expect(textOf(workspace.render(80))).toContain("Unsaved settings changes");
      workspace.handleInput("\x13");
      workspace.handleInput("\x13");
      expect(actions.saveContext).toHaveBeenCalledOnce();
      workspace.dispose();
      await vi.advanceTimersByTimeAsync(150);
      const disposed = workspace.render(80);
      expect(textOf(disposed)).not.toContain("Saving…");
      resolve({ message: "Context saved", persisted: true });
      await vi.advanceTimersByTimeAsync(0);
      expect(workspace.render(80)).toEqual(disposed);
      workspace.handleInput("i");
      workspace.handleInput("\r");
      expect(actions.submit).not.toHaveBeenCalled();
    } finally { workspace.dispose(); vi.useRealTimers(); }
  });

  it("defaults Optimization prompt to Built-in, labels Keyboard shortcuts as Configure, and omits trailing › affordances", () => {
    const theme = getThemeByName("dark")!;
    const tui = { terminal: { rows: 40, columns: 100 }, requestRender: vi.fn() } as unknown as TUI;
    const keys = new KeybindingsManager(TUI_KEYBINDINGS);
    const preview = new PreviewPanel(options, theme, () => tui.terminal.rows, () => tui.requestRender());
    const workspace = new RefineWorkspace(preview, tui, theme, keys, {
      context: () => ({ instructions: "always", tree: true, skills: false }), contextEnabled: () => true,
      optimizer: () => ({ model: "provider/model", thinking: "high", thinkingEnabled: true }),
      chooseModel: vi.fn(), editSystemPrompt: vi.fn(), cycleThinking: vi.fn(),
      shortcutSettings: { active: DEFAULT_CONFIG.shortcuts, saved: () => DEFAULT_CONFIG.shortcuts, save: vi.fn() },
      saveContext: async () => ({ message: "Saved", persisted: true }), submit: vi.fn(),
    });
    workspace.focused = true;
    try {
      for (const cursor of [4, 5, 14]) {
        workspace.openSettings(undefined, cursor);
        for (const width of [60, 100]) {
          const rows = workspace.render(width).map((line) => stripVTControlCharacters(line).replace(/^│|│$/g, "").trimEnd());
          const optRow = rows.find((line) => /Optimization prompt|\bPrompt\b/.test(line));
          expect(optRow).toContain("Built-in");
          const shortcuts = rows.find((line) => line.includes("Keyboard shortcuts"));
          expect(shortcuts).toContain("Configure");
          for (const row of rows) expect(row).not.toMatch(/›$/);
        }
      }
      const page = new SettingsPage(theme, keys, {
        context: () => ({ instructions: "always", tree: true, skills: false }), contextEnabled: () => true,
        optimizer: () => ({ model: "provider/model", thinking: "high", thinkingEnabled: true }),
        editSystemPrompt: vi.fn(),
        shortcutSettings: { active: DEFAULT_CONFIG.shortcuts, saved: () => DEFAULT_CONFIG.shortcuts, save: vi.fn() },
        saveContext: async () => ({ message: "Saved", persisted: true }),
      }, vi.fn() as never, (width) => panelLayout(width, 40), tui);
      page.open();
      expect(stripVTControlCharacters(page.render(100).join("\n"))).toContain("Built-in");
      page.dispose();
    } finally { workspace.dispose(); }
  });
});
