import { CURSOR_MARKER, KeybindingsManager, TUI_KEYBINDINGS, visibleWidth, type TUI } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { formatKeyHint } from "../../src/key-hints.js";
import { PreviewPanel } from "../../src/preview.js";
import { formatCount } from "../../src/presentation.js";
import { NUMBER_SETTINGS, Row, outputFeedback, defaultNumberSettingValue, type ContextSettings } from "../../src/settings.js";
import type { SettingsOptimizer } from "../../src/ui/settings-page.js";
import { workspaceHeight } from "../../src/workspace-overlay.js";
import { RefineWorkspace } from "../../src/workspace.js";
import { getThemeByName } from "../support/pi-theme.js";

function fixture(name = "dark") {
  const terminal = { rows: 40, columns: 100 };
  const tui = { terminal, requestRender: vi.fn() } as unknown as TUI;
  const theme = getThemeByName(name)!;
  const saved: ContextSettings = { instructions: "off", tree: false, skills: false, enabled: true,
    referencedDirectories: true, historyEnabled: true, maxMessages: 12, historyMaxChars: 16000, maxOutputTokens: 8192, timeoutMs: 60000, maxDraftChars: 16000 };
  const actions = {
    context: () => ({ ...saved }), contextEnabled: () => saved.enabled!,
    optimizer: (): SettingsOptimizer => ({ model: "provider/中文😀\x1b[31m", thinking: "high", thinkingEnabled: true }),
    chooseModel: vi.fn(), editSystemPrompt: vi.fn(), cycleThinking: vi.fn(), submit: vi.fn(),
    saveContext: vi.fn(async (selected: ContextSettings) => { Object.assign(saved, selected); return { message: "Settings saved", persisted: true }; }),
  };
  const panel = new PreviewPanel({ state: { phase: "idle", requestId: 0 },
    contextLabel: "Draft only", elapsedSeconds: 0, openHint: "ctrl+\\", canRestore: false }, theme, () => terminal.rows, () => tui.requestRender());
  const workspace = new RefineWorkspace(panel, tui, theme, new KeybindingsManager(TUI_KEYBINDINGS), actions);
  workspace.focused = true;
  const text = (width = 100) => stripVTControlCharacters(workspace.render(width).join("\n"));
  const value = (text: string) => { workspace.handleInput("\x15"); workspace.handleInput(text); }; // Ctrl+U replaces the current value.
  return { workspace, terminal, theme, actions, saved, text, value };
}

const presetLabel = (value: number) => value.toLocaleString("en-US");

describe("Settings budgets and limits", () => {
  it.each(["dark", "light"])("keeps history limits editable while off and warns when that enables the tree (%s)", name => {
    const f = fixture(name);
    f.saved.tree = true;
    f.workspace.openSettings(undefined, Row.historyEnabled);
    f.workspace.handleInput(" ");
    expect(f.text()).toContain("*› Conversation history");
    expect(f.text()).toMatch(/History messages +12 messages · inactive/);
    expect(f.text()).toMatch(/History characters +16,000 characters · inactive/);
    expect(f.text()).toContain("Directory tree can send names on every request");
    expect(f.text()).toContain("Eligible on every request");
    f.workspace.handleInput(" ");
    expect(f.text()).not.toContain("Unsaved settings changes");
    expect(f.text()).not.toContain("Eligible on every request");
    f.saved.enabled = false;
    f.workspace.openSettings(undefined, Row.historyEnabled);
    f.workspace.handleInput(" ");
    expect(f.text()).not.toContain("Directory tree can send");
    f.workspace.handleInput("\x1b[B");
    expect(f.text()).toContain("Editing this limit will not turn it on");
    f.workspace.handleInput("\r"); f.value("4"); f.workspace.handleInput("\r");
    f.workspace.handleInput("\x13");
    expect(f.actions.saveContext).toHaveBeenCalledWith(expect.objectContaining({ historyEnabled: false, maxMessages: 4 }));
    expect(f.actions.submit).not.toHaveBeenCalled();
  });

  it("warns about budgets too small for even one role label and a character", () => {
    const f = fixture();
    f.workspace.openSettings(undefined, Row.historyMaxChars);
    f.workspace.handleInput("\r"); f.value("7");
    expect(f.text()).toContain("No message fits");
    f.value("8");
    expect(f.text()).not.toContain("No message fits");
    f.value("0"); f.workspace.handleInput("\x13");
    expect(f.text()).toContain("Enter 1–100,000");
    expect(f.actions.saveContext).not.toHaveBeenCalled();
  });

  it("accepts millisecond timeouts without floating-point rejection", () => {
    const f = fixture();
    f.workspace.openSettings(undefined, Row.timeoutMs);
    f.workspace.handleInput("\r"); f.value("1.001"); f.workspace.handleInput("\x13");
    expect(f.actions.saveContext).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 1001 }));
  });

  it.each(["dark", "light"])("keeps conflicts and the input visible across resize (%s)", name => {
    const f = fixture(name);
    f.actions.optimizer = () => ({ model: "vendor/中文", thinking: "high", thinkingEnabled: true,
      capacity: { maxTokens: 8192, contextWindow: 128000, minimumInputTokens: 2000, thinkingLevel: "high", canDisableThinking: true } });
    f.workspace.openSettings(undefined, Row.maxOutputTokens);
    f.workspace.handleInput("\r"); f.value("1024");
    for (const [width, rows] of [[100, 40], [40, 20], [24, 8], [60, 24]] as const) {
      f.terminal.rows = rows;
      const lines = f.workspace.render(width);
      expect(lines.every(line => visibleWidth(line) <= width)).toBe(true);
      expect(lines.join("")).toContain(CURSOR_MARKER);
      expect(lines.join("")).toContain(f.theme.getFgAnsi("warning"));
      if (rows >= 20) expect(stripVTControlCharacters(lines.join("\n"))).toContain("2,048");
    }
    expect(f.actions.saveContext).not.toHaveBeenCalled();
  });

  it("distinguishes model limits from editable limits and respects fixed thinking", () => {
    const model = { contextWindow: 128000, minimumInputTokens: 2000, maxTokens: 1024, thinkingLevel: "high", canDisableThinking: false } as const;
    const conflict = outputFeedback(model, 8192);
    expect(conflict?.warning).toBe(true);
    expect(conflict?.text).toContain("Model cap is 1,024");
    expect(conflict?.text).not.toMatch(/Raise|turn Thinking off/);
    expect(outputFeedback({ ...model, thinkingLevel: "off" }, 8192)?.warning).toBe(false);
    expect(outputFeedback({ ...model, contextWindow: 0 }, 8192)?.text).toContain("Missing model limits");
    expect(outputFeedback({ ...model, maxTokens: 8192, contextWindow: 4096 }, 8192)?.text).toContain("No room for input");
  });

  it.each(["dark", "light"])("renders context and budget settings with neutral headings and stable bounds (%s)", (name) => {
    const f = fixture(name);
    for (const [cursor, label] of [[18, "Conversation history"], [6, "Project context"], [7, "Directory references"], [8, "History messages"],
      [9, "History characters"], [10, "Output token limit"], [11, "Request timeout"], [12, "Draft character limit"]] as const) {
      f.workspace.openSettings(undefined, cursor);
      const wide = f.workspace.render(100).join("\n");
      expect(wide).toContain(f.theme.fg("text", f.theme.bold(label)));
      expect(wide).toContain(formatKeyHint(["Ctrl+S", "Save"], f.theme));
      for (const rows of [40, 12, 8, 5, 40]) for (const width of [1, 12, 20, 40, 100, 160]) {
        f.terminal.rows = rows;
        const frame = f.workspace.render(width);
        expect(frame).toHaveLength(workspaceHeight(rows));
        expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
        if (width >= 40 && rows >= 8) {
          const short = NUMBER_SETTINGS[cursor]?.shortLabel;
          expect(stripVTControlCharacters(frame.join("\n"))).toMatch(new RegExp(`› (?:${label}${short ? `|${short}` : ""})`));
        }
        expect(frame.join("\n")).not.toContain("\x1b[31m");
      }
    }
    expect(f.actions.submit).not.toHaveBeenCalled();
  });

  it.each(["dark", "light"])("leads with the editable value and shows units, range, default and presets (%s)", (name) => {
    const f = fixture(name);
    for (const [cursor, spec] of Object.entries(NUMBER_SETTINGS)) {
      f.workspace.openSettings(undefined, Number(cursor));
      f.workspace.handleInput("\r");
      const value = String(f.saved[spec.field]! / spec.scale);
      for (const [width, rows] of [[160, 40], [60, 20], [32, 9], [160, 40]] as const) {
        f.terminal.rows = rows;
        const frame = f.workspace.render(width);
        const field = frame.findIndex((line) => line.includes(CURSOR_MARKER));
        const divider = frame.findIndex((line) => /^[│ ]*─+[│ ]*$/u.test(stripVTControlCharacters(line)));
        expect(field).toBeGreaterThan(0);
        expect(frame[field]).toContain(f.theme.getBgAnsi("selectedBg") + f.theme.fg("accent", "› ") + f.theme.fg("text", f.theme.bold("Value: ")) + f.theme.getFgAnsi("text") + value);
        if (divider >= 0) expect(field).toBe(divider + 1);
        const before = frame.slice(0, field).join("\n");
        expect(before).not.toContain("Presets");
        if (width === 160) {
          const presets = frame.slice(field + 1).join("\n");
          const choices = spec.presets.map(n => `${n === Number(value) ? "●" : "○"} ${presetLabel(n)}`);
          const min = spec.min.toLocaleString("en-US");
          const max = spec.max.toLocaleString("en-US");
          const defaultValue = defaultNumberSettingValue(spec.field) / spec.scale;
          expect(before).toContain(f.theme.fg("muted", `${min}–${max} ${spec.unit} · Default ${presetLabel(defaultValue)}`));
          expect(frame[field]).toContain(f.theme.fg("muted", `  ${spec.unit}`));
          expect(presets).toContain(f.theme.fg("text", f.theme.bold("  Presets")));
          expect(stripVTControlCharacters(presets)).toContain(choices.join("    "));
          expect(presets).toContain(f.theme.fg("text", "●"));
        }
      }
      f.workspace.handleInput("\x1b");
    }
    expect(f.actions.saveContext).not.toHaveBeenCalled();
    expect(f.actions.submit).not.toHaveBeenCalled();
  });

  it.each(Object.entries(NUMBER_SETTINGS))("edits %s using presets, custom values and explicit saving", async (cursor, spec) => {
    const f = fixture();
    f.workspace.openSettings(undefined, Number(cursor));
    f.workspace.handleInput("\r");
    expect(f.text()).toContain(spec.label);
    expect(f.text()).toContain("Tab Presets");
    f.workspace.handleInput("\t");
    expect(f.actions.saveContext).not.toHaveBeenCalled();
    f.workspace.handleInput("\x1b[Z");
    f.value(String(spec.min));
    expect(f.saved[spec.field]).not.toBe(spec.min * spec.scale);
    f.workspace.handleInput("\x13");
    expect(f.actions.saveContext).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ [spec.field]: spec.min * spec.scale }));
    await vi.waitFor(() => expect(f.text()).toContain("Settings saved"));
    expect(f.text()).toContain(`› ${spec.label}`);
    expect(f.text()).toContain("Esc Close");
    expect(f.text()).not.toContain("Unsaved settings changes");
    expect(f.saved[spec.field]).toBe(spec.min * spec.scale);
    f.workspace.handleInput("\r");
    f.value(String(spec.max));
    f.workspace.handleInput("\r");
    expect(f.text()).toContain("Unsaved settings changes");
    expect(f.workspace.handleInput("\x1b")).toBe(true);
    expect(f.text()).toContain("Discard unsaved settings?");
    expect(f.workspace.handleInput("y")).toBe("close");
    expect(f.saved[spec.field]).toBe(spec.min * spec.scale);
    f.workspace.openSettings(undefined, Number(cursor));
    expect(f.text()).not.toContain("Unsaved settings changes");
    expect(f.actions.saveContext).toHaveBeenCalledTimes(1);
    expect(f.actions.submit).not.toHaveBeenCalled();
  });

  it.each(Object.entries(NUMBER_SETTINGS))("cycles every preset for %s without persisting or submitting", (cursor, spec) => {
    const f = fixture();
    f.workspace.openSettings(undefined, Number(cursor));
    for (const preset of spec.presets) {
      f.workspace.handleInput("\r");
      f.value("invalid");
      f.workspace.handleInput("\x1b[B");
      expect(f.text()).toContain("Value: invalid");
      for (let i = 0; i < spec.presets.indexOf(preset); i++) f.workspace.handleInput("\x1b[B");
      expect(f.text()).toContain(`› ○ ${presetLabel(preset)}`);
      expect(f.workspace.render(100).join("\n")).not.toContain(CURSOR_MARKER);
      f.workspace.handleInput(" ");
      expect(f.text()).toContain(`› Value: ${preset}`);
      expect(f.text()).toContain(`● ${presetLabel(preset)}`);
      f.workspace.handleInput("\r");
      const row = f.workspace.render(100).map(stripVTControlCharacters).find((line) => line.includes(`› ${spec.label}`));
      expect(row).toContain(`${formatCount(preset)} ${spec.unit}`);
    }
    expect(f.actions.saveContext).not.toHaveBeenCalled();
    expect(f.actions.submit).not.toHaveBeenCalled();
    f.workspace.handleInput("\x13");
    expect(f.actions.saveContext).toHaveBeenCalledWith(expect.objectContaining({ [spec.field]: spec.presets.at(-1)! * spec.scale }));
  });

  it.each(["dark", "light"])("highlights the preset at short heights and retains the numeric edit after a failed save (%s)", async (name) => {
    const f = fixture(name);
    const { workspace, theme, terminal, actions } = f;
    workspace.openSettings(undefined, 8);
    workspace.handleInput("\r");
    f.value("23");
    workspace.handleInput("\t");
    for (const [columns, rows] of [[100, 40], [24, 8], [100, 40]]) {
      Object.assign(terminal, { columns, rows });
      const frame = workspace.render(columns!).join("\n");
      const focused = theme.fg("accent", "› ") + theme.fg("muted", "○") + " " + theme.fg("text", theme.bold("1"));
      expect(frame).toContain(theme.getBgAnsi("selectedBg") + focused);
      if (rows === 8) expect(stripVTControlCharacters(frame)).toContain("1  1/5");
      expect(frame).not.toContain(CURSOR_MARKER);
    }
    workspace.handleInput("\x1b");
    expect(f.text()).toContain("› Value: 23");
    workspace.handleInput("\x1b[B");
    expect(f.text()).toContain("› ○ 1");
    actions.saveContext.mockRejectedValueOnce(new Error("Unavailable"));
    workspace.handleInput("\x13");
    await vi.waitFor(() => expect(f.text()).toContain("Could not save settings"));
    expect(f.text()).toContain("› Value: 23");
    expect(actions.saveContext).toHaveBeenLastCalledWith(expect.objectContaining({ maxMessages: 23 }));
    workspace.handleInput("\x1b");
    expect(f.text()).toContain("Could not save settings");
    expect(f.text()).toContain("Unsaved settings changes");
    workspace.handleInput("\x13");
    await vi.waitFor(() => expect(f.text()).toContain("Settings saved"));
    expect(actions.saveContext).toHaveBeenCalledTimes(2);
    expect(f.saved.maxMessages).toBe(23);
  });

  it("browses presets in either direction without changing the editor until adopted", () => {
    const f = fixture();
    f.workspace.openSettings(undefined, 9);
    f.workspace.handleInput("\r");
    f.workspace.handleInput("\t");
    expect(f.text()).toContain("› ● 16,000");
    f.workspace.handleInput("\x1b[C");
    expect(f.text()).toContain("› ○ 32,000");
    expect(f.text()).toContain("● 16,000");
    expect(f.text()).toContain("Value: 16000");
    for (const width of [40, 24]) {
      const frame = f.workspace.render(width);
      expect(frame.filter(line => stripVTControlCharacters(line).includes("○ ")).length).toBeGreaterThan(1);
      expect(frame.every(line => visibleWidth(line) <= width)).toBe(true);
    }
    f.workspace.handleInput("\x1b[D");
    expect(f.text()).toContain("› ● 16,000");
    f.workspace.handleInput("\x1b[C");
    f.workspace.handleInput("\r");
    expect(f.text()).toContain("› Value: 32000");
    expect(f.text()).not.toContain("Unsaved settings changes");
    f.workspace.handleInput("\x1b");
    expect(f.text()).toContain("16,000 characters");
    expect(f.actions.saveContext).not.toHaveBeenCalled();
    expect(f.actions.submit).not.toHaveBeenCalled();
  });

  it.each(Object.entries(NUMBER_SETTINGS))("validates both boundaries and retains invalid input for %s", (_cursor, spec) => {
    const f = fixture();
    f.workspace.openSettings(undefined, Number(_cursor));
    f.workspace.handleInput("\r");
    for (const invalid of ["", "-1", String(spec.max + 1), "NaN", "1e3", "中文😀", "12\n34", ...(spec.scale === 1 ? ["1.5"] : ["1.0001"])]) {
      f.value(invalid);
      f.workspace.handleInput("\r");
      expect(f.text()).toContain(`Enter ${formatCount(spec.min)}–${formatCount(spec.max)}`);
      expect(f.actions.saveContext).not.toHaveBeenCalled();
      f.workspace.handleInput("\x13");
      expect(f.actions.saveContext).not.toHaveBeenCalled();
      // Ctrl+U clears only the current line; re-open to reset pasted multiline input.
      f.workspace.handleInput("\x1b");
      f.workspace.handleInput("\r");
    }
    f.value(String(spec.max));
    f.workspace.handleInput("\r");
    expect(f.text()).toContain("Unsaved settings changes");
    f.workspace.handleInput("\x13");
    expect(f.actions.saveContext).toHaveBeenCalledWith(expect.objectContaining({ [spec.field]: spec.max * spec.scale }));
  });

  it.each(["dark", "light"])("keeps numeric focus, warnings and Cancel visible after resize (%s)", (name) => {
    const f = fixture(name);
    f.workspace.openSettings(undefined, 10);
    f.workspace.handleInput("\r");
    f.value("中文😀\x1b[31m");
    f.workspace.handleInput("\r");
    for (const rows of [40, 8, 5, 12, 40]) for (const width of [1, 12, 20, 40, 100]) {
      f.terminal.rows = rows;
      f.workspace.invalidate();
      const frame = f.workspace.render(width);
      expect(frame).toHaveLength(workspaceHeight(rows));
      expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
      expect(frame.join("\n")).toContain(CURSOR_MARKER);
      if (width >= 20) {
        expect(frame.join("\n")).toContain(formatKeyHint(["Esc", width < 24 ? "" : "Cancel"], f.theme));
        expect(frame.join("\n")).toContain(f.theme.fg("warning", "").split("\x1b[39m")[0]);
        expect(stripVTControlCharacters(frame.join("\n"))).toContain("Enter 16–65,536");
      }
      expect(frame.join("\n")).not.toContain("\x1b[31m");
    }
    f.workspace.handleInput("q");
    expect(f.text()).toContain("Output token limit"); // Text keys edit the value rather than navigating out.
    expect(f.actions.submit).not.toHaveBeenCalled();
    f.workspace.handleInput("\x1b");
    expect(f.text()).toContain("› Output token limit");
    expect(f.text()).not.toContain("Unsaved settings changes");
  });

  it.each(["dark", "light"])("shows inactive child choices without disabling history or edits (%s)", (name) => {
    const f = fixture(name);
    Object.assign(f.saved, { instructions: "first", tree: true, skills: true, enabled: false });
    f.workspace.openSettings(undefined, 6);
    const rows = f.workspace.render(100);
    const row = (label: string) => rows.find((line) => stripVTControlCharacters(line).includes(label))!;
    expect(rows.indexOf(row("Project context"))).toBeLessThan(rows.indexOf(row("Project instructions")));
    for (const label of ["Project instructions", "Directory tree", "Skill metadata", "Directory references"]) {
      expect(row(label)).toContain(f.theme.fg("text", label));
      expect(stripVTControlCharacters(row(label))).toContain(" · inactive");
    }
    expect(stripVTControlCharacters(row("Directory references"))).toMatch(/\[x\] On · inactive/);
    expect(row("History messages")).toContain(f.theme.fg("text", "History messages"));
    expect(stripVTControlCharacters(row("History messages"))).toContain("12 messages");
    const inactive = "Project context is off. Conversation history is unaffected.";
    expect(rows.join("\n")).toContain(f.theme.fg("muted", inactive));
    expect(rows.join("\n")).not.toContain(f.theme.fg("warning", inactive));
    f.workspace.handleInput(" ");
    expect(f.text()).not.toContain("inactive");
    expect(f.text()).toMatch(/Directory references +\[x\] On/);
    expect(f.actions.saveContext).not.toHaveBeenCalled();
    expect(f.actions.submit).not.toHaveBeenCalled();
  });

  it("identifies AGENTS.md inline and explains first-request rules on narrow and wide screens", () => {
    const f = fixture();
    f.workspace.openSettings({ ...f.saved, instructions: "first" }, 0);
    expect(f.text(80).split("\n").find((line) => line.includes("Project instructions"))).toContain("AGENTS.md");
    expect(f.text(60)).toContain("AGENTS.md");
    expect(f.text()).toContain("first request per task, not Revise");
    expect(f.text(120)).toContain("Main agent unchanged");
    f.workspace.handleInput(" ");
    expect(f.text()).toContain("even in Revise");
    f.workspace.handleInput(" ");
    expect(f.text()).toContain("No Pi-loaded rules (e.g. AGENTS.md) are sent to the optimizer");
    for (const cursor of [8, 9]) {
      f.workspace.openSettings(undefined, cursor);
      expect(f.text(60)).toContain("Turn off Conversation history");
    }
  });

  it("stages switches independently, preserves them across child actions and discards them on Back", () => {
    const f = fixture();
    f.workspace.openSettings(undefined, 6);
    f.workspace.handleInput(" ");
    expect(f.text()).toContain("Project context is off");
    for (let i = 0; i < 4; i++) f.workspace.handleInput("\x1b[B");
    expect(f.text()).toContain("› Directory references");
    f.workspace.handleInput(" ");
    f.workspace.handleInput("\t");
    f.workspace.handleInput("\r");
    expect(f.actions.chooseModel).toHaveBeenCalledWith(expect.objectContaining({ enabled: false, referencedDirectories: false }));
    f.workspace.handleInput("\t");
    f.workspace.handleInput("\r");
    f.value("9999");
    f.workspace.handleInput("\x1b");
    f.workspace.handleInput("\x1b");
    f.workspace.openSettings(undefined, 6);
    expect(f.text()).not.toContain("Unsaved settings changes");
    expect(f.saved).toMatchObject({ enabled: true, referencedDirectories: true, maxDraftChars: 16000 });
    expect(f.actions.saveContext).not.toHaveBeenCalled();
    expect(f.actions.submit).not.toHaveBeenCalled();
  });

  it("retains all staged limits after a save failure and retries from another group", async () => {
    const f = fixture();
    f.actions.saveContext.mockResolvedValueOnce({ message: "Not persisted", persisted: false });
    f.workspace.openSettings(undefined, 10);
    f.workspace.handleInput("\r"); f.value("12345"); f.workspace.handleInput("\r");
    f.workspace.handleInput("\x1b[B"); f.workspace.handleInput("\x1b[B");
    f.workspace.handleInput("\r"); f.value("54321"); f.workspace.handleInput("\r");
    f.workspace.handleInput("\x13");
    await vi.waitFor(() => expect(f.text()).toContain("Not persisted"));
    f.workspace.handleInput("\t");
    f.workspace.handleInput("\x13");
    await vi.waitFor(() => expect(f.text()).toContain("Settings saved"));
    expect(f.actions.saveContext).toHaveBeenCalledTimes(2);
    expect(f.saved).toMatchObject({ maxOutputTokens: 12345, maxDraftChars: 54321 });
  });
});
