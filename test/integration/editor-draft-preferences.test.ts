import os from "node:os";
import { getKeybindings, stripTerminalSequences } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SHORTCUTS } from "../../src/config.js";
import { PreferenceStore } from "../../src/preference-store.js";
import { preferenceKey, type PreferenceLibrary } from "../../src/revision-preferences.js";
import { extensionHarnessEnvironment, shortcut } from "../support/extension-harness.js";
import { deferred } from "../support/helpers.js";
import { getThemeByName } from "../support/pi-theme.js";

const { makeHarness } = extensionHarnessEnvironment();
const esc = "\x1b", enter = "\r";
const draft = "  Review this scheduling plan.\n  Keep 中文 intact.\n";
const request = (call: unknown[]) => JSON.parse((call[1] as { messages: [{ content: [{ text: string }] }] }).messages[0].content[0].text);

describe("Preferences for the editor's current draft", () => {
  it("keeps direct Refine one key and reopens the same result without another call", async () => {
    const h = await makeHarness({ useDefaultShortcuts: true });
    h.setEditorText(draft); h.holdPanel();
    const direct = shortcut(h, "ctrl+\\");
    expect(h.editorHintLines()).toEqual([]);
    expect(h.complete).not.toHaveBeenCalled();
    const view = direct(h.context);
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
    const view = shortcut(h, "alt+p")(h.context);
    await vi.waitFor(() => {
      expect(screen()).toContain("Preferences · This draft");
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
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(screen()).toContain("Refined prompt"));
    const second = request(h.complete.mock.calls[1]!);
    expect(second.draft).toBe(followup);
    expect(second.editing_instruction).toContain("Use a neutral tone.");
    expect(second.editing_instruction).not.toContain("Keep the scheduling terms.");
    input(esc); await next;
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it.each([["regular", "dark"], ["fullscreen", "light"]] as const)("keeps sources near names without narrowing the dock (%s, %s)", async (mode, theme) => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme } });
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const name = "Clarify Prompt Intent 中文";
    await store.save("global", { name, body: "State the main intent." });
    await h.reload();
    h.setEditorText("Original draft");
    const { tui, terminal, input } = h.renderer!;
    const screen = () => {
      tui.renderNow();
      return (tui.mode === "fullscreen" ? tui.getScreenLines() : tui.captureRenderState().previousLines).map(stripTerminalSequences);
    };
    const view = shortcut(h, "alt+p")(h.context);
    try {
      await vi.waitFor(() => expect(screen().some(line => line.includes(name))).toBe(true));
      for (const [columns, gap] of [[64, 20], [168, 42], [240, 42]] as const) {
        Object.assign(terminal, { columns });
        const lines = screen();
        const top = lines.findIndex(line => line.startsWith("╭"));
        const bottom = lines.findIndex(line => line.startsWith("╰"));
        const editor = lines.findIndex(line => line.trim() === "Original draft");
        const row = lines.find(line => line.includes(name));
        expect(lines[top]).toBe(`╭${"─".repeat(columns - 2)}╮`);
        expect(bottom).toBeGreaterThan(top);
        expect(editor).toBeGreaterThan(bottom);
        expect(row?.split(name)[1]?.match(/^( +)Global/u)?.[1]?.length).toBe(gap);
      }
    } finally {
      input(esc);
      await view;
    }
  });

  it.each([false, true])("Esc leaves no draft or choice behind before direct Refine (toggled: %s)", async (toggle) => {
    const h = await makeHarness();
    h.setEditorText(draft); h.holdPanel();
    const open = shortcut(h, "alt+p")(h.context);
    const screen = () => h.panelLines(88).join("\n");
    await vi.waitFor(() => expect(screen()).toContain("[ ] In Your Own Words"));
    if (toggle) {
      h.panelInput("/"); h.panelInput("In Your Own Words"); h.panelInput(enter); h.panelInput(" ");
      expect(screen()).toContain("[x] In Your Own Words");
    }
    h.panelInput(esc); await open;
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.getEditor()).toBe(draft);
    expect(h.editorHintLines()).toEqual([]);

    const view = shortcut(h, "ctrl+\\")(h.context);
    await vi.waitFor(() => expect(screen()).toContain("Refined prompt"));
    expect(h.complete).toHaveBeenCalledTimes(1);
    expect(request(h.complete.mock.calls[0]!)).toMatchObject({ draft });
    expect(request(h.complete.mock.calls[0]!)).not.toHaveProperty("result_note_requests");
    h.panelInput(esc); await view;
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it.each(["linux", "darwin"] as const)("skips a Pi-bound Preferences key on %s", async (platform) => {
    vi.spyOn(os, "platform").mockReturnValue(platform);
    vi.spyOn(getKeybindings(), "getResolvedBindings").mockReturnValue({ "tui.editor.cursorUp": "alt+p" });
    const h = await makeHarness({ useDefaultShortcuts: true });
    expect(h.shortcuts.has("alt+p")).toBe(false);
    expect(h.shortcuts.has("ctrl+q")).toBe(platform === "darwin");
    expect(h.shortcuts.has("ctrl+\\")).toBe(true);
    expect(h.editorHintLines()).toEqual([]);
    if (platform === "linux") expect(h.notifications).toContainEqual(expect.stringContaining("Also bound to Pi: tui.editor.cursorUp."));
    expect(h.notifications.at(-1)).toBe(platform === "darwin" ? "Ctrl+\\  Refine\nCtrl+Q  Refine with preferences" : "Ctrl+\\  Refine");
  });

  it("opens the one-time picker on macOS without requiring Option or changing the draft", async () => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    const h = await makeHarness({ useDefaultShortcuts: true });
    expect(h.shortcuts.has("ctrl+q")).toBe(true);
    expect(h.shortcuts.has("alt+p")).toBe(false);
    expect(h.notifications.at(-1)).toContain("Ctrl+Q  Refine with preferences");
    expect(h.notifications.at(-1)).not.toContain("Alt+P");
    await h.reload();
    h.setEditorText(draft + "π"); h.holdPanel();
    const view = shortcut(h, "ctrl+q")(h.context);
    await vi.waitFor(() => expect(h.panelLines(88).join("\n")).toContain("Preferences · This draft"));
    h.panelInput(esc); await view;
    expect(h.getEditor()).toBe(draft + "π");
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it.each([["regular", "dark"], ["fullscreen", "light"]] as const)("shows session overrides from Workspace p in Ctrl+Q while staging draft choices separately (%s, %s)", async (mode, themeName) => {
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
    const draftRow = (name: string) => h.widgetLines(100).find((line) => line.includes(name) && /\[[x ]\]/.test(line));

    const workspace = h.command("", h.context);
    await vi.waitFor(() => expect(workspaceScreen()).toContain("Prompt refine · Tasks"));
    press("p");
    await vi.waitFor(() => expect(workspaceScreen()).toMatch(/\[x\] Baseline +G\+ +Global/));
    expect(workspaceScreen()).toContain("Space Session");
    expect(workspaceScreen()).toContain("r Reset override");
    findPreference("Baseline"); press(" ");
    expect(workspaceScreen()).toMatch(/\[ \] Baseline +S G\+ +Global/);
    findPreference("Session wording"); press(" ");
    expect(workspaceScreen()).toMatch(/\[x\] Session wording +S +Project/);
    press(esc, "q"); await workspace;

    h.setEditorText(draft);
    const view = shortcut(h, "ctrl+q")(h.context);
    await vi.waitFor(() => expect(draftScreen()).toMatch(/\[ \] Baseline +S G\+ +Global/));
    expect(draftScreen()).toMatch(/\[x\] Session wording +S +Project/);
    expect(draftScreen()).toContain("Space Draft");
    expect(draftScreen()).not.toContain("r Reset override");
    expect(draftRow("Baseline")).toContain(theme.fg("accent", "S"));
    expect(draftRow("Session wording")).toContain(theme.fg("accent", "[x]"));
    findPreference("Baseline"); press(" ");
    expect(draftScreen()).toMatch(/\[x\] Baseline +S G\+ +Global/);
    expect(draftRow("Baseline")).toContain(theme.fg("text", "[x]"));
    press(esc); await view;

    const reopened = h.command("", h.context);
    await vi.waitFor(() => expect(workspaceScreen()).toContain("Prompt refine · Tasks"));
    press("p");
    await vi.waitFor(() => expect(workspaceScreen()).toMatch(/\[ \] Baseline +S G\+ +Global/));
    press(esc, "q"); await reopened;
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.getEditor()).toBe(draft);
  });

  it("saves project and global defaults from Ctrl+Q without changing the open draft's choices", async () => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    const h = await makeHarness({ useDefaultShortcuts: true });
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const entry = await store.save("global", { name: "Baseline", body: "Use a neutral tone." });
    await store.save("project", { name: "Project note", body: "Use project wording." });
    await h.reload();
    h.setEditorText(draft); h.holdPanel();
    const open = () => shortcut(h, "ctrl+q")(h.context);
    const press = (...keys: string[]) => keys.forEach(h.panelInput);
    const screen = (width = 100) => h.panelLines(width).join("\n");
    const view = open();
    await vi.waitFor(() => expect(screen()).toContain("[ ] Baseline"));
    press("/", "g", "G"); expect(screen()).toContain("Search: gG");
    press("\x15", "Project note", enter);
    expect(screen()).toContain("g Project default");
    expect(screen()).not.toContain("g/G");
    press("G"); expect(screen()).toContain("Global defaults apply only to built-in and global entries.");
    press("/", "\x15", "Baseline", enter);
    expect(screen()).toContain("g/G Project/global defaults");
    expect(screen(38)).toContain("g/G Defaults");
    press("o", "g", "G", esc, "\x1b[103;2:3u");
    expect(await store.load()).not.toHaveProperty("globalDefaults");
    expect(await store.load()).not.toHaveProperty("projectOverrides");

    press("G");
    await vi.waitFor(() => expect(screen()).toContain("Global default enabled; current selection unchanged."));
    expect(screen()).toMatch(/\[ \] Baseline\s+G\+\s+Global/);
    press("g");
    await vi.waitFor(() => expect(screen()).toMatch(/\[ \] Baseline\s+g− G\+\s+Global/));
    expect((await store.load()).projectOverrides).toEqual([{ key: preferenceKey(entry), enabled: false }]);
    press("g");
    await vi.waitFor(() => expect(screen()).toContain("Project default enabled; current selection unchanged."));
    expect((await store.load()).projectOverrides ?? []).toEqual([]);
    press(esc); await view;
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.getEditor()).toBe(draft);
    expect((await store.load()).globalDefaults).toEqual([preferenceKey(entry)]);

    const next = open();
    await vi.waitFor(() => expect(screen()).toMatch(/\[x\] Baseline\s+G\+\s+Global/));
    press("/", "Baseline", enter, "\x1b[103:71;2u");
    await vi.waitFor(() => expect(screen()).toContain("Global default disabled; current selection unchanged."));
    expect(screen()).toMatch(/\[x\] Baseline\s+Global/);
    press(enter);
    await vi.waitFor(() => expect(screen()).toContain("Refined prompt"));
    expect(request(h.complete.mock.calls[0]!)).toMatchObject({ draft, editing_instruction: expect.stringContaining(entry.body) });
    press(esc); await next;

    h.setEditorText("A different draft");
    const later = open();
    await vi.waitFor(() => expect(screen()).toMatch(/\[ \] Baseline\s+Global/));
    press(esc); await later;
    expect((await store.load()).globalDefaults ?? []).toEqual([]);
    expect(h.complete).toHaveBeenCalledOnce();
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it("reports a failed default write and blocks repeat writes and submission while it is pending", async () => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    const h = await makeHarness({ useDefaultShortcuts: true });
    const pending = deferred<PreferenceLibrary>();
    const save = vi.spyOn(PreferenceStore.prototype, "setGlobalDefault").mockReturnValueOnce(pending.promise);
    h.setEditorText(draft); h.holdPanel();
    const view = shortcut(h, "ctrl+q")(h.context);
    const screen = (width = 100) => h.panelLines(width).join("\n");
    const press = (...keys: string[]) => keys.forEach(h.panelInput);
    await vi.waitFor(() => expect(screen()).toContain("[ ] In Your Own Words"));
    press("/", "In Your Own Words", enter, "G");
    press("G", "g", enter, esc);
    await vi.waitFor(() => expect(screen()).toContain("Saving default…"));
    expect(save).toHaveBeenCalledOnce();
    expect(h.complete).not.toHaveBeenCalled();
    pending.reject(new Error("Disk unavailable\x1b[999C"));
    await vi.waitFor(() => expect(screen()).toContain("Global default not saved: Disk unavailable"));
    expect(screen(40)).toContain("Global default not saved");
    expect(screen()).not.toContain("\x1b[999C");
    expect(screen()).not.toMatch(/In Your Own Words\s+G\+\s+Built-in/);
    press("G");
    await vi.waitFor(() => expect(screen()).toMatch(/\[ \] In Your Own Words\s+G\+\s+Built-in/));
    press(esc); await view;
    expect(save).toHaveBeenCalledTimes(2);
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.getEditor()).toBe(draft);
    expect(h.editorWrites).toEqual([]);
  });

  it.each(["Pi", "Refine"])("does not claim or advertise Ctrl+Q when %s already uses it", async (owner) => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    if (owner === "Pi") vi.spyOn(getKeybindings(), "getResolvedBindings").mockReturnValue({ "app.message.followUp": "ctrl+q" });
    const h = await makeHarness(owner === "Refine" ? { config: { shortcuts: { ...DEFAULT_SHORTCUTS, view: "ctrl+q" } } } : {});
    expect(h.shortcuts.has("alt+p")).toBe(true);
    expect(h.shortcuts.has("ctrl+q")).toBe(owner === "Refine");
    expect(h.shortcuts.get("ctrl+q")).not.toBe(h.shortcuts.get("alt+p"));
    expect(h.notifications.at(-1)).not.toContain("Ctrl+Q");
  });

  it("leaves Preferences unbound when both macOS default candidates are taken", async () => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    vi.spyOn(getKeybindings(), "getResolvedBindings").mockReturnValue({ "app.message.followUp": "ctrl+q", "tui.editor.cursorUp": "alt+p" });
    const h = await makeHarness({ useDefaultShortcuts: true });
    expect([...h.shortcuts.keys()]).toEqual(["ctrl+\\"]);
    expect(h.notifications).toContainEqual(expect.stringContaining("Refine with preferences shortcut disabled"));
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
    const view = shortcut(h, "alt+p")(h.context);
    await vi.waitFor(() => expect(h.panelLines(45).join("\n")).toContain("[ ] In Your Own Words"));
    h.panelInput(enter);
    const screen = h.panelLines(100).join("\n");
    expect(screen).toContain("Preferences · This draft");
    expect(screen).toContain("Optimizer model is missing or unavailable");
    expect(h.complete).not.toHaveBeenCalled();
    h.panelInput(esc); await view;
    h.setEditorText("");
    const empty = shortcut(h, "ctrl+\\")(h.context);
    expect(h.panelLines().join("\n")).toContain("No drafts to refine.");
    h.panelInput(esc); await empty;
  });

  it("keeps empty-editor session selection separate and rejects a changed editor draft", async () => {
    const h = await makeHarness();
    const choose = shortcut(h, "alt+p");
    h.setEditorText(" \t"); h.holdPanel();
    expect(h.editorHintLines()).toEqual([]);
    await choose(h.context);
    expect(h.customCalls()).toBe(0);
    expect(h.notifications.at(-1)).toContain("Type a draft first");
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
