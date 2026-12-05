import os from "node:os";
import { getKeybindings, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SHORTCUTS } from "../../src/config.js";
import { PreferenceStore } from "../../src/preference-store.js";
import { preferenceKey, type PreferenceLibrary } from "../../src/revision-preferences.js";
import { quickPanelHeight } from "../../src/workspace-overlay.js";
import { extensionHarnessEnvironment, refinement, shortcut } from "../support/extension-harness.js";
import { deferred } from "../support/helpers.js";
import { getThemeByName } from "../support/pi-theme.js";

const { makeHarness } = extensionHarnessEnvironment();
const esc = "\x1b", enter = "\r", left = "\x1b[D", right = "\x1b[C", tab = "\t", backTab = "\x1b[Z";
const down = "\x1b[B", up = "\x1b[A";
const draft = "  Review this scheduling plan.\n  Keep 中文 intact.\n";
const request = (call: unknown[]) => JSON.parse((call[1] as { messages: [{ content: [{ text: string }] }] }).messages[0].content[0].text);

describe("Preferences for the editor's current draft", () => {
  it("confirms a fresh draft once and reopens the same result without another call", async () => {
    const h = await makeHarness({ useDefaultShortcuts: true });
    h.setEditorText(draft); h.holdPanel();
    const direct = shortcut(h, "ctrl+\\");
    expect(h.editorHintLines()).toEqual([]);
    expect(h.complete).not.toHaveBeenCalled();
    const view = direct(h.context);
    const summary = h.panelLines().join("\n");
    expect(summary).toContain("Fake Chat · off");
    expect(summary).toContain("❯ Refine draft");
    expect(summary).toMatch(/Preferences +p/);
    expect(summary).toMatch(/Change model +m/);
    expect(summary).toContain("↑↓ Move · Enter Select · Esc Cancel · w Workspace");
    expect(h.panelLines()).toHaveLength(9);
    expect(summary).not.toMatch(/Defaults|\[ \]|\[x\]|Space Toggle/);
    expect(h.complete).not.toHaveBeenCalled();
    h.panelInput(enter); h.panelInput(enter);
    await vi.waitFor(() => expect(h.panelLines().join("\n")).toContain("Refined prompt"));
    expect(h.editorHintLines()).toEqual([]);
    expect(h.complete).toHaveBeenCalledTimes(1);
    expect(request(h.complete.mock.calls[0]!)).toMatchObject({ draft });
    h.panelInput(esc); await view;
    const reopened = direct(h.context);
    expect(h.panelLines().join("\n")).toContain("Refined prompt");
    h.panelInput(esc); await reopened;
    expect(h.complete).toHaveBeenCalledTimes(1);
    expect(h.getEditor()).toBe(draft);
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it.each(["dark", "light"] as const)("keeps temporary instructions scoped to the first request with result notes (%s)", async (theme) => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode: "regular", theme } });
    h.setEditorText(draft); h.holdPanel();
    const view = shortcut(h, "ctrl+\\")(h.context);
    const screen = () => h.widgetLines(48).map(stripTerminalSequences).join("\n");
    const press = (...keys: string[]) => keys.forEach(h.renderer!.input);
    press("p", "/", "substantive changes", enter);
    await vi.waitFor(() => expect(screen()).toContain("[ ] What Changed"));
    press(" ", "t", "Tighten the wording.", enter, "Keep the tone.", "\x13");
    press("t", "Cancel this text", esc, "v");
    expect(screen()).toContain("Full requirements");
    expect(screen()).toContain("Tighten the wording.");
    expect(screen()).toContain("Keep the tone.");
    expect(screen()).not.toContain("Cancel this text");
    expect(h.complete).not.toHaveBeenCalled();
    press(esc, esc);
    expect(screen()).toMatch(/temporary edit|selected \+ edit/);
    press(enter);
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledTimes(1));
    const packet = request(h.complete.mock.calls[0]!);
    expect(packet).toMatchObject({ draft, editing_instruction: "Tighten the wording.\nKeep the tone.",
      result_note_requests: [{ id: "r1", instruction: expect.stringContaining("substantive changes") }] });
    expect(h.getEditor()).toBe(draft);
    expect(h.sent).toEqual([]);
    press(esc); await view;
  });

  it.each(["overlay", "regular", "fullscreen"] as const)("applies a temporary preference only when Enter starts the rewrite (%s)", async (host) => {
    const h = await makeHarness(host === "overlay" ? {} : { widgetHost: true, renderer: { mode: host, theme: "dark" } });
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const base = await store.save("global", { name: "Baseline", body: "Use a neutral tone." });
    await store.setGlobalDefault(base, true);
    await store.save("project", { name: "One-time wording", body: "Keep the scheduling terms." });
    await h.reload();
    h.setEditorText(draft); h.holdPanel();
    const editor = h.renderer?.tui.getFocusedComponent();
    const input = h.renderer?.input ?? h.panelInput;
    const screen = () => (h.renderer ? h.widgetLines(88) : h.panelLines(88)).map(stripTerminalSequences).join("\n");
    const view = shortcut(h, "ctrl+\\")(h.context);
    expect(screen()).toContain("Preferences · Baseline");
    expect(screen()).not.toContain("One-time wording");
    input(" ");
    expect(screen()).toContain("Preferences · Baseline");
    input(down);
    expect(screen()).toContain("❯ Preferences · Baseline");
    expect(screen()).toMatch(/❯ Preferences · Baseline +p/);
    expect(screen()).not.toContain("[x]");
    input(enter);
    await vi.waitFor(() => {
      expect(screen()).toContain("This draft");
      expect(screen()).toContain("[x] Baseline");
      expect(screen()).toContain("[ ] One-time wording");
      expect(screen()).toContain("Enter Refine");
    });
    const focus = h.renderer?.tui.getFocusedComponent();
    if (editor) expect(focus).not.toBe(editor);
    expect(h.editorHintLines()).toEqual([]);
    expect(h.complete).not.toHaveBeenCalled();

    input("/"); input("One-time wording"); input(enter);
    input(" "); expect(screen()).toContain("[x] One-time wording");
    input("o"); expect(screen()).toContain("Keep the scheduling terms.");
    input(enter); expect(h.complete).not.toHaveBeenCalled();
    input(esc);
    input(esc);
    expect(screen()).toContain("❯ Preferences · Baseline, One-time wording");
    expect(screen()).not.toContain("[x]");
    input("p");
    expect(screen()).toContain("Search: One-time wording");
    expect(screen()).toContain("› [x] One-time wording");
    input(esc);
    input(up);
    expect(screen()).toContain("❯ Refine draft");
    input(enter);
    await vi.waitFor(() => expect(screen()).toContain("Refined prompt"));
    if (editor) expect(h.renderer!.tui.getFocusedComponent()).toBe(focus);
    expect(h.customCalls()).toBe(host === "overlay" ? 1 : 0);
    expect(h.complete).toHaveBeenCalledTimes(1);
    const first = request(h.complete.mock.calls[0]!);
    expect(first.draft).toBe(draft);
    expect(first.editing_instruction).toContain("Use a neutral tone.");
    expect(first.editing_instruction).toContain("Keep the scheduling terms.");
    input(esc); await view;
    if (editor) expect(h.renderer!.tui.getFocusedComponent()).toBe(editor);
    expect(h.getEditor()).toBe(draft);

    const followup = "A different draft";
    h.setEditorText(followup);
    const next = shortcut(h, "ctrl+\\")(h.context);
    input(enter);
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(screen()).toContain("Refined prompt"));
    const second = request(h.complete.mock.calls[1]!);
    expect(second.draft).toBe(followup);
    expect(second.editing_instruction).toContain("Use a neutral tone.");
    expect(second.editing_instruction).not.toContain("Keep the scheduling terms.");
    input(esc); await next;
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it.each([["regular", "dark"], ["fullscreen", "light"]] as const)("keeps the dock frame across selection, reading, Defaults, and resize (%s, %s)", async (mode, theme) => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme } });
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const name = "Clarify Prompt Intent 中文";
    const body = Array.from({ length: 40 }, (_, i) => `Instruction ${i}: State the main intent. 中文😀`).join("\n");
    await store.save("global", { name, body, metadata: { kind: "rewrite", activation: "manual", description: "Bring the goal into focus." } });
    await h.reload();
    h.setEditorText("Original draft");
    const { tui, terminal, input } = h.renderer!;
    const screen = () => {
      tui.renderNow();
      return (tui.mode === "fullscreen" ? tui.getScreenLines() : tui.captureRenderState().previousLines).map(stripTerminalSequences);
    };
    const view = shortcut(h, "ctrl+\\")(h.context);
    try {
      const palette = getThemeByName(theme)!;
      for (const [columns, rows] of [[80, 24], [100, 30], [120, 36], [160, 45], [200, 50], [64, 24]]) {
        Object.assign(terminal, { columns, rows });
        const summary = screen();
        const summaryTop = summary.findIndex(line => line.startsWith("╭"));
        const summaryBottom = summary.findIndex(line => line.startsWith("╰"));
        expect(summaryBottom - summaryTop + 1).toBe(9);
        expect(summary.join("\n")).toContain("Preferences");
        expect(summary.join("\n")).not.toMatch(/\[ \]|Defaults/);
        const styled = h.widgetLines(columns).join("\n");
        const gap = " ".repeat(Math.min(columns!, 76) - 4 - visibleWidth("❯ Refine draftEnter"));
        expect(styled).toContain(palette.bg("customMessageBg", palette.fg("accent", palette.bold("❯ Refine draft")) +
          gap + palette.fg("accent", "Enter")));
        expect(styled).toContain(palette.fg("text", "  Preferences"));
        input(down);
        expect(h.widgetLines(columns).join("\n")).toContain(palette.getBgAnsi("customMessageBg") + palette.fg("accent", palette.bold("❯ Preferences")));
        input("p");
        await vi.waitFor(() => expect(screen().some(line => line.includes(name))).toBe(true));
        input("/"); input("\x15"); input(name); input(enter);
        const lines = screen();
        const top = lines.findIndex(line => line.startsWith("╭"));
        const bottom = lines.findIndex(line => line.startsWith("╰"));
        const editor = lines.findIndex(line => line.trim() === "Original draft");
        const row = lines.find(line => line.includes(`[ ] ${name}`));
        const frame = lines.slice(top, bottom + 1);
        const preview = frame.join("\n");
        const capture = mode === "regular" && columns === 100;
        expect(lines[top]).toBe(summary[summaryTop]);
        expect(lines[bottom]).toBe(summary[summaryBottom]);
        expect(frame).toHaveLength(quickPanelHeight(rows!));
        expect(summary[summaryTop]).toBe(`╭${"─".repeat(Math.min(columns!, 76) - 2)}╮`);
        expect(summary[summaryBottom]).toBe(`╰${"─".repeat(Math.min(columns!, 76) - 2)}╯`);
        expect(editor).toBeGreaterThan(bottom);
        expect(row).toBeDefined();
        expect(row).not.toContain("Global");
        expect(preview).not.toMatch(/Bring the goal into focus\.|Instruction 0/);
        expect(frame.at(-2)).toContain(columns! >= 80 ? "o Read" : " · o");
        input("o"); input("\x1b[H");
        let read = screen();
        expect(read.join("\n")).toContain("Read preference");
        expect(read.join("\n")).toContain("Bring the goal into focus.");
        expect(read.join("\n")).toContain("Instructions");
        expect(read[top]).toBe(lines[top]); expect(read[bottom]).toBe(lines[bottom]);
        const reader = read.slice(top, bottom + 1).join("\n");
        input("\x1b[F"); read = screen();
        expect(read.join("\n")).toContain("Instruction 39:");
        expect(read.join("\n")).not.toContain("Instruction 0:");
        input(enter); expect(h.complete).not.toHaveBeenCalled();
        input(esc);
        input(right);
        const defaults = screen();
        expect(defaults[top]).toBe(lines[top]); expect(defaults[bottom]).toBe(lines[bottom]);
        expect(defaults[editor]).toBe(lines[editor]);
        expect(defaults.join("\n")).toContain("Inherit");
        if (capture) expect([summary.slice(summaryTop, summaryBottom + 1).join("\n"), preview, reader, defaults.slice(top, bottom + 1).join("\n")].join("\n\n")).toMatchSnapshot("Draft summary and Preferences at 100×30");
        input(esc);
        input(esc);
        input(up);
      }
    } finally {
      for (let layer = 0; layer < 4; layer++) input(esc);
      await view;
    }
  });

  it("keeps the navigation and toggle bindings in the 44-column draft chooser", async () => {
    const h = await makeHarness();
    h.holdPanel(); h.setEditorText(draft);
    const open = shortcut(h, "ctrl+\\")(h.context);
    expect(h.panelLines(44).at(-2)).toContain("↑↓ · Enter · Esc · w Workspace");
    h.resize(10);
    h.panelInput(down);
    const tiny = h.panelLines(44).join("\n");
    expect(tiny).toContain("❯ Preferences");
    expect(tiny).toContain("↑↓ · Enter · Esc · w Workspace");
    expect(tiny).not.toContain("❯ Refine draft");
    h.resize(30);
    h.panelInput(enter);
    await vi.waitFor(() => expect(h.panelLines(44).join("\n")).toContain("[ ]"));
    expect(h.panelLines(44).at(-2)).toMatch(/↵ Refine.*Esc.*Space.*m Model/);
    h.panelInput(esc);
    h.panelInput(esc); await open;
    expect(h.complete).not.toHaveBeenCalled();
  });

  it.each(["dark", "light"] as const)("keeps all menu columns fixed across focus and resize (%s)", async themeName => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode: "fullscreen", theme: themeName }, reasoning: true });
    const registry = h.context.modelRegistry;
    const model = { ...registry.getAvailable()[0]!, name: "模型 👩‍💻 é " + "名称".repeat(9) + "\x1b[2J" };
    vi.mocked(registry.getAvailable).mockReturnValue([model]);
    vi.mocked(registry.find).mockReturnValue(model);
    const { tui, terminal, input } = h.renderer!;
    const theme = getThemeByName(themeName)!;
    const editor = tui.getFocusedComponent();
    h.setEditorText(draft);
    const view = shortcut(h, "ctrl+\\")(h.context);
    const labels = ["Refine draft", "Preferences", "Change model"];
    for (const width of [200, 76, 75, 48, 47, 36, 24, 20]) {
      Object.assign(terminal, { columns: width });
      const original = h.widgetLines(width).map(stripTerminalSequences);
      const labelRows = labels.map(label => original.findIndex(line => line.includes(label)));
      expect(labelRows.every(row => row >= 0)).toBe(true);
      expect(h.widgetLines(width).join("\n")).not.toContain("\x1b[2J");
      const header = original.find(line => line.includes("● Refine"))!;
      expect(header).toMatch(width >= 75 ? /模型 .* · medium/ : /模型 .*…/);
      const keys = labelRows.map((row, index) => {
        const text = original[row]!.replace(/│$/, "").trimEnd();
        expect(text).toMatch([/Enter$/, / p$/, / m$/][index]!);
        return visibleWidth(text);
      });
      expect(new Set(keys).size).toBe(1);
      for (const focusedRow of labelRows) {
        const styled = h.widgetLines(width);
        const plain = styled.map(stripTerminalSequences);
        expect(plain.map(line => line.replace("❯", " "))).toEqual(original.map(line => line.replace("❯", " ")));
        expect(styled.every(line => visibleWidth(line) === Math.min(width, 76))).toBe(true);
        expect(styled.filter(line => line.includes(theme.getBgAnsi("customMessageBg")))).toEqual([styled[focusedRow]]);
        expect(plain[focusedRow]).toContain("❯");
        input(down);
      }
      input(up); input(up);
    }
    expect(h.getEditor()).toBe(draft);
    input(esc); await view;
    expect(tui.getFocusedComponent()).toBe(editor);
    expect(h.complete).not.toHaveBeenCalled();
  });

  it("restores the selected draft action after either way of opening a child", async () => {
    const h = await makeHarness();
    const result = deferred<ReturnType<typeof refinement>>();
    h.complete.mockReturnValueOnce(result.promise);
    h.setEditorText(draft); h.holdPanel();
    const view = shortcut(h, "ctrl+\\")(h.context);
    const screen = () => h.panelLines(100).map(stripTerminalSequences).join("\n");
    const press = (...keys: string[]) => keys.forEach(h.panelInput);
    const initial = screen();
    press("p");
    await vi.waitFor(() => expect(screen()).toContain("[ ] Minimal Changes"));
    press(esc);
    expect(screen()).toBe(initial);
    press(down, down);
    expect(screen()).toContain("❯ Change model");
    const modelAction = screen();
    press(enter);
    expect(screen()).toContain("Optimizer model · This draft");
    press(esc);
    await vi.waitFor(() => expect(screen()).toBe(modelAction));
    press("m", enter);
    await vi.waitFor(() => expect(screen()).toBe(modelAction));
    expect(h.complete).not.toHaveBeenCalled();
    press(up, up, enter);
    await vi.waitFor(() => expect(screen()).toContain("Refining"));
    result.resolve(refinement("Updated instructions"));
    await vi.waitFor(() => expect(screen()).toContain("Updated instructions"));
    press(esc); await view;
    expect(h.complete).toHaveBeenCalledTimes(1);
    expect(h.getEditor()).toBe(draft);
  });

  it.each([false, true])("Esc leaves no draft or choice behind before direct Refine (toggled: %s)", async (toggle) => {
    const h = await makeHarness();
    h.setEditorText(draft); h.holdPanel();
    const open = shortcut(h, "ctrl+\\")(h.context);
    const screen = () => h.panelLines(88).join("\n");
    if (toggle) {
      h.panelInput("p");
      await vi.waitFor(() => expect(screen()).toContain("[ ] Domain Terminology"));
      h.panelInput("/"); h.panelInput("Domain Terminology"); h.panelInput(enter); h.panelInput(" ");
      expect(screen()).toContain("[x] Domain Terminology");
      h.panelInput(esc);
    }
    h.panelInput(esc); await open;
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.getEditor()).toBe(draft);
    expect(h.editorHintLines()).toEqual([]);

    const view = shortcut(h, "ctrl+\\")(h.context);
    h.panelInput(enter);
    await vi.waitFor(() => expect(screen()).toContain("Refined prompt"));
    expect(h.complete).toHaveBeenCalledTimes(1);
    expect(request(h.complete.mock.calls[0]!)).toMatchObject({ draft });
    expect(request(h.complete.mock.calls[0]!)).not.toHaveProperty("result_note_requests");
    h.panelInput(esc); await view;
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it.each(["linux", "darwin"] as const)("skips an explicitly configured Pi-bound alternate on %s", async (platform) => {
    vi.spyOn(os, "platform").mockReturnValue(platform);
    vi.spyOn(getKeybindings(), "getResolvedBindings").mockReturnValue({ "tui.editor.cursorUp": "alt+p" });
    const h = await makeHarness({ useDefaultShortcuts: true, config: { preferencesKey: "alt+p" } });
    expect([...h.shortcuts.keys()]).toEqual(["ctrl+\\"]);
    expect(h.editorHintLines()).toEqual([]);
    expect(h.notifications).toContainEqual(expect.stringContaining("Also bound to Pi: tui.editor.cursorUp."));
    expect(h.notifications.at(-1)).toBe("Ctrl+\\  Refine");
  });

  it("opens the one-time picker on macOS without requiring Option or changing the draft", async () => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    const h = await makeHarness({ useDefaultShortcuts: true });
    expect([...h.shortcuts.keys()]).toEqual(["ctrl+\\"]);
    expect(h.notifications.at(-1)).toBe("Ctrl+\\  Refine");
    expect(h.notifications.at(-1)).not.toContain("Alt+P");
    await h.reload();
    h.setEditorText(draft + "π"); h.holdPanel();
    const view = shortcut(h, "ctrl+\\")(h.context);
    await vi.waitFor(() => expect(h.panelLines(88).join("\n")).toContain("❯ Refine draft"));
    h.panelInput(esc); await view;
    expect(h.getEditor()).toBe(draft + "π");
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it.each([["regular", "dark"], ["fullscreen", "light"]] as const)("starts from the effective session selection without displaying its provenance (%s, %s)", async (mode, themeName) => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    const h = await makeHarness({ useDefaultShortcuts: true, widgetHost: true, renderer: { mode, theme: themeName } });
    const theme = getThemeByName(themeName)!;
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const baseline = await store.save("global", { name: "Baseline", body: "Use a neutral tone." });
    await store.setGlobalDefault(baseline, true);
    await store.save("project", { name: "Session wording", body: "Use project wording." });
    await h.reload();
    h.holdPanel();
    const press = (...keys: string[]) => keys.forEach(h.renderer!.input);
    const findPreference = (name: string) => press("/", "\x15", name, enter);
    const workspaceScreen = () => h.panelLines(100).map(stripTerminalSequences).join("\n");
    const draftScreen = () => h.widgetLines(100).map(stripTerminalSequences).join("\n");
    const draftRow = (name: string) => h.widgetLines(100).find((line) => stripTerminalSequences(line).match(/\[[x ]\] /) &&
      stripTerminalSequences(line).split(" │ ")[0]?.includes(name));

    const workspace = h.command("", h.context);
    await vi.waitFor(() => expect(workspaceScreen()).toMatch(/Prompts +Settings/));
    press("p");
    await vi.waitFor(() => expect(workspaceScreen()).toMatch(/\[x\] Baseline +Global/));
    expect(workspaceScreen()).toContain("Space Toggle");
    expect(workspaceScreen()).toContain("selected · This session");
    expect(workspaceScreen()).not.toContain("r Reset override");
    findPreference("Baseline"); press(" ");
    expect(workspaceScreen()).toMatch(/\[ \] Baseline +S +Global/);
    findPreference("Session wording"); press(" ");
    expect(workspaceScreen()).toMatch(/\[x\] Session wording +S +Project/);
    press(esc, "q"); await workspace;

    h.setEditorText(draft);
    const view = shortcut(h, "ctrl+\\")(h.context);
    expect(draftScreen()).toContain("Preferences · Session wording");
    expect(draftScreen()).not.toContain("Baseline");
    press("p");
    await vi.waitFor(() => expect(draftScreen()).toContain("[ ] Baseline"));
    expect(draftScreen()).toContain("[x] Session wording");
    expect(draftScreen()).toContain("Space Toggle");
    expect(draftScreen()).not.toContain("r Reset override");
    expect(draftRow("Baseline")).not.toMatch(/\bS\b|Global/);
    expect(draftRow("Session wording")).toContain(theme.fg("accent", "[x]"));
    expect(draftRow("Session wording")).not.toContain("Project");
    findPreference("Baseline"); press(" ");
    expect(draftScreen()).toContain("[x] Baseline");
    expect(draftRow("Baseline")).toContain(theme.fg("accent", "[x]"));
    press(esc, esc); await view;

    const reopened = h.command("", h.context);
    await vi.waitFor(() => expect(workspaceScreen()).toMatch(/Prompts +Settings/));
    press("p");
    await vi.waitFor(() => expect(workspaceScreen()).toMatch(/\[ \] Baseline +S +Global/));
    press(esc, "q"); await reopened;
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.getEditor()).toBe(draft);
  });

  it("saves Defaults from This draft without changing the open draft's choices", async () => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    const h = await makeHarness({ useDefaultShortcuts: true });
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const entry = await store.save("global", { name: "Baseline", body: "Keep the existing tone." });
    await h.reload();
    const open = () => { h.holdPanel(); return shortcut(h, "ctrl+\\")(h.context); };
    const screen = (width = 100) => h.panelLines(width).join("\n");
    const press = (...keys: string[]) => keys.forEach(h.panelInput);
    h.setEditorText(draft);

    const view = open();
    press("p");
    await vi.waitFor(() => expect(screen()).toContain("[ ] Baseline"));
    press("/", "dG", left, "g", right); expect(screen()).toContain("Search: dgG");
    press("\x15", "Baseline", enter, "o", right, "G", "g");
    expect(screen()).toContain(entry.body);
    press(esc, "d", "g", "G", left);
    expect(screen()).toContain("[ ] Baseline");
    expect(await store.load()).not.toHaveProperty("globalDefaults");
    expect(await store.load()).not.toHaveProperty("projectOverrides");
    const height = h.panelLines(100).length;
    expect(stripTerminalSequences(screen()).split("\n").find((line) => line.includes("[ ] Baseline"))).toMatch(/Baseline +│/);
    expect(screen(80)).toContain("Defaults");

    press(right, tab, " ");
    await vi.waitFor(() => expect(screen()).toContain("Global default saved: On"));
    expect(h.panelLines(100)).toHaveLength(height);
    expect(screen()).toMatch(/Baseline +Inherit +›On/);
    expect(screen()).not.toContain("[ ]");
    press(backTab, " ");
    await vi.waitFor(() => expect(screen()).toContain("Project default saved: On"));
    expect((await store.load()).projectOverrides).toEqual([{ key: preferenceKey(entry), enabled: true }]);
    press(enter);
    await vi.waitFor(() => expect(screen()).toContain("Project default saved: Off"));
    expect((await store.load()).projectOverrides).toEqual([{ key: preferenceKey(entry), enabled: false }]);
    press(enter);
    await vi.waitFor(() => expect(screen()).toContain("Project default saved: Inherit"));
    expect((await store.load()).projectOverrides ?? []).toEqual([]);
    press(esc);
    expect(h.panelLines(100)).toHaveLength(height);
    expect(screen()).toContain("Search: Baseline");
    expect(screen()).toContain("[ ] Baseline");
    press(esc, esc); await view;
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.getEditor()).toBe(draft);
    expect((await store.load()).globalDefaults).toEqual([preferenceKey(entry)]);

    const next = open();
    expect(screen()).toContain("Preferences · Baseline");
    press("p");
    await vi.waitFor(() => {
      expect(screen()).toContain("[x] Baseline"); expect(screen()).not.toContain("Loading…");
    });
    press("/", "Baseline", enter, right, tab, " ");
    await vi.waitFor(() => expect(screen()).toContain("Global default saved: Off"));
    press(left); expect(screen()).toContain("[x] Baseline");
    press(enter);
    await vi.waitFor(() => expect(screen()).toContain("Refined prompt"));
    expect(request(h.complete.mock.calls[0]!)).toMatchObject({ draft, editing_instruction: expect.stringContaining(entry.body) });
    press(esc); await next;

    h.setEditorText("A different draft");
    const later = open();
    expect(screen()).toContain("Preferences");
    press(esc); await later;
    expect((await store.load()).globalDefaults ?? []).toEqual([]);
    expect(h.complete).toHaveBeenCalledOnce();
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it.each(["dock", "overlay"] as const)("clicks tabs and checkboxes and changes only the clicked default (%s)", async (placement) => {
    const h = await makeHarness({ widgetHost: placement === "dock", renderer: { mode: "fullscreen", theme: "dark" } });
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const entry = await store.save("global", { name: "Mouse preference 中文", body: "Keep the first paragraph." });
    await h.reload();
    h.setEditorText(draft);
    const { tui, input } = h.renderer!;
    const lines = () => {
      tui.renderNow();
      return (tui.mode === "fullscreen" ? tui.getScreenLines() : tui.captureRenderState().previousLines).map(stripTerminalSequences);
    };
    const click = (label: string, within = label, drag = false) => {
      const screen = lines();
      const y = screen.findIndex((line) => line.includes(within));
      expect(y).toBeGreaterThanOrEqual(0);
      const row = screen[y]!;
      const match = row.indexOf(label);
      expect(match).toBeGreaterThanOrEqual(0);
      const x = visibleWidth(row.slice(0, match)) + 1;
      input(`\x1b[<0;${x};${y + 1}M`);
      if (drag) input(`\x1b[<32;${x + 2};${y + 1}M`);
      input(`\x1b[<0;${drag ? x + 2 : x};${y + 1}m`);
    };
    const view = shortcut(h, "ctrl+\\")(h.context);
    try {
      await vi.waitFor(() => expect(lines().join("\n")).toContain("❯ Refine draft"));
      click("Preferences");
      await vi.waitFor(() => expect(lines().join("\n")).toContain(`[ ] ${entry.name}`));
      click("[ ]", entry.name, true);
      expect(lines().join("\n")).toContain(`[ ] ${entry.name}`);
      click("[ ]", entry.name);
      expect(lines().join("\n")).toContain(`[x] ${entry.name}`);
      const frame = lines().findIndex((line) => line.trimStart().startsWith("╰"));
      click("Defaults", "This draft");
      expect(lines().findIndex((line) => line.trimStart().startsWith("╰"))).toBe(frame);
      click("Off", entry.name);
      await vi.waitFor(() => expect(lines().join("\n")).toContain("Global default saved: On"));
      click("This draft");
      expect(lines().join("\n")).toContain(`[x] ${entry.name}`);
      click("[x]", `[x] ${entry.name}`);
      expect(lines().join("\n")).toContain(`[ ] ${entry.name}`);
      const library = await store.load();
      expect(library.globalDefaults).toEqual([preferenceKey(entry)]);
      expect(library.projectOverrides).toBeUndefined();
    } finally {
      for (let layer = 0; layer < 3 && lines().some(line => line.includes("● Refine")); layer++) input(esc);
      await view;
    }
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.getEditor()).toBe(draft);
  });

  it("reports a failed default write and blocks repeat writes and submission while it is pending", async () => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    const h = await makeHarness({ useDefaultShortcuts: true });
    const pending = deferred<PreferenceLibrary>();
    const save = vi.spyOn(PreferenceStore.prototype, "setGlobalDefault").mockReturnValueOnce(pending.promise);
    h.setEditorText(draft); h.holdPanel();
    const view = shortcut(h, "ctrl+\\")(h.context);
    const screen = (width = 100) => h.panelLines(width).join("\n");
    const press = (...keys: string[]) => keys.forEach(h.panelInput);
    press("p");
    await vi.waitFor(() => expect(screen()).toContain("[ ] Domain Terminology"));
    press("/", "Domain Terminology", enter, right, tab, " ");
    press(" ", enter, left, esc);
    await vi.waitFor(() => expect(screen()).toContain("Saving default…"));
    expect(save).toHaveBeenCalledOnce();
    expect(h.complete).not.toHaveBeenCalled();
    pending.reject(new Error("Disk unavailable\x1b[999C"));
    await vi.waitFor(() => expect(screen()).toContain("Global default not saved: Disk unavailable"));
    expect(screen(40)).toContain("Global default not saved");
    expect(screen()).not.toContain("\x1b[999C");
    expect(screen()).toMatch(/Domain Terminology +Inherit +›Off/);
    press(" ");
    await vi.waitFor(() => expect(screen()).toMatch(/Domain Terminology +Inherit +›On/));
    press(esc, esc, esc); await view;
    expect(save).toHaveBeenCalledTimes(2);
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.getEditor()).toBe(draft);
    expect(h.editorWrites).toEqual([]);
  });

  it.each(["Pi", "Refine"])("does not claim or advertise Ctrl+Q when %s already uses it", async (owner) => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    if (owner === "Pi") vi.spyOn(getKeybindings(), "getResolvedBindings").mockReturnValue({ "app.message.followUp": "ctrl+q" });
    const h = await makeHarness(owner === "Refine" ? { config: { shortcuts: { ...DEFAULT_SHORTCUTS, view: "ctrl+q" } } } : {});
    expect(h.shortcuts.has("alt+p")).toBe(false);
    expect(h.shortcuts.has("ctrl+q")).toBe(owner === "Refine");
    expect(h.notifications.at(-1)).not.toContain("Ctrl+Q");
  });

  it.each([undefined, "ctrl+q"] as const)("opens Revise Preferences with Ctrl+Q only when configured (%s)", async (preferencesKey) => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    vi.spyOn(getKeybindings(), "getResolvedBindings").mockReturnValue({});
    const h = await makeHarness({ useDefaultShortcuts: true, config: { preferencesKey } });
    h.setEditorText(draft); h.holdPanel();
    const view = shortcut(h, "ctrl+\\")(h.context);
    const screen = () => h.panelLines(100).map(stripTerminalSequences).join("\n");
    h.panelInput(enter);
    await vi.waitFor(() => expect(screen()).toContain("Ready"));
    h.panelInput("f");
    expect(screen().includes("Ctrl+Q Preferences")).toBe(!!preferencesKey);
    expect(h.shortcuts.has("ctrl+q")).toBe(!!preferencesKey);
    h.panelInput("\x11");
    if (!preferencesKey) {
      expect(screen()).toContain("Additional requirements");
      expect(screen()).not.toContain("Alt+P");
      h.panelInput(tab); h.panelInput(enter);
    }
    await vi.waitFor(() => expect(screen()).toContain("[ ] Minimal Changes"));
    expect(h.complete).toHaveBeenCalledOnce();
    h.panelInput(esc); h.panelInput(esc); h.panelInput(esc); await view;
  });

  it.each([null, "alt+j", "alt+p"] as const)("preserves an explicit macOS preferencesKey of %s", async (preferencesKey) => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    const h = await makeHarness({ config: { preferencesKey } });
    expect(h.shortcuts.has("ctrl+q")).toBe(false);
    expect(h.shortcuts.has("alt+p")).toBe(preferencesKey === "alt+p");
    if (preferencesKey) expect(h.shortcuts.has(preferencesKey)).toBe(true);
  });

  it("keeps the picker open when the optimizer is unavailable, without leaving an Unsent source", async () => {
    const h = await makeHarness({ noAvailableModels: true });
    h.setEditorText(draft); h.holdPanel();
    const view = shortcut(h, "ctrl+\\")(h.context);
    h.panelInput(enter);
    const screen = h.panelLines(100).join("\n");
    expect(screen).toContain("❯ Refine draft");
    expect(screen).toContain("Optimizer model is missing or unavailable");
    expect(h.complete).not.toHaveBeenCalled();
    h.panelInput(esc); await view;
    h.setEditorText("");
    const empty = shortcut(h, "ctrl+\\")(h.context);
    expect(h.panelLines().join("\n")).toContain("No current prompts.");
    h.panelInput(esc); await empty;
  });

  it("keeps empty-editor session selection separate and rejects a changed editor draft", async () => {
    const h = await makeHarness();
    const choose = shortcut(h, "ctrl+\\");
    h.setEditorText(" \t"); h.holdPanel();
    expect(h.editorHintLines()).toEqual([]);
    const workspace = choose(h.context);
    expect(h.panelLines().join("\n")).toContain("No current prompts.");
    h.panelInput(esc); await workspace;
    h.setEditorText(draft);
    const view = choose(h.context);
    h.setEditorText("Different text");
    h.panelInput(enter);
    expect(h.panelLines().join("\n")).toContain("The draft or conversation changed");
    expect(h.complete).not.toHaveBeenCalled();
    h.panelInput(esc); await view;
    expect(h.getEditor()).toBe("Different text");
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });
});
