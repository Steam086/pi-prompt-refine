import os from "node:os";
import { getKeybindings, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SHORTCUTS } from "../../src/config.js";
import { BUILTIN_PREFERENCES, PreferenceStore } from "../../src/preference-store.js";
import { preferenceKey, type PreferenceLibrary } from "../../src/revision-preferences.js";
import { quickPanelHeight } from "../../src/workspace-overlay.js";
import { extensionHarnessEnvironment, refinement, shortcut } from "../support/extension-harness.js";
import { deferred } from "../support/helpers.js";
import { getThemeByName } from "../support/pi-theme.js";

const { makeHarness } = extensionHarnessEnvironment();
const esc = "\x1b", enter = "\r", left = "\x1b[D", right = "\x1b[C", tab = "\t";
const down = "\x1b[B";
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
    const screen = () => h.panelLines().map(stripTerminalSequences).join("\n");
    await vi.waitFor(() => expect(screen()).toContain("› [ ] Domain Terminology"));
    expect(screen()).toMatch(/▪ Refine +Fake Chat · off · m Model/);
    expect(screen()).toMatch(/Skill +None +s Select +│/);
    expect(screen()).toMatch(/Requirements +None +t Edit · r Saved +│/);
    expect(screen()).toContain("Enter Refine · Space Toggle · ↑↓ Move");
    expect(screen()).toContain("w Workspace · Esc Editor · ? Help");
    expect(screen()).not.toMatch(/Enter Select|Refine draft|Defaults|\[x\]/);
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
    press("/", "substantive changes", enter);
    await vi.waitFor(() => expect(screen()).toContain("[ ] What Changed"));
    press(" ", "t", "Tighten the wording.", enter, "Keep the tone.", "\x13");
    press("t", "Cancel this text", esc, "v");
    expect(screen()).toContain("Full requirements");
    expect(screen()).toContain("Tighten the wording.");
    expect(screen()).toContain("Keep the tone.");
    expect(screen()).not.toContain("Cancel this text");
    expect(h.complete).not.toHaveBeenCalled();
    press(esc);
    expect(screen()).toMatch(/Requirements +Tighten.*… +t · r +│/);
    expect(screen()).toContain("› [x] What Changed");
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
    expect(screen()).toMatch(/Requirements +1 saved/);
    expect(screen()).not.toContain("One-time wording");
    input("r");
    await vi.waitFor(() => {
      expect(screen()).toContain("Saved requirements");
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
    expect(screen()).toMatch(/Requirements +2 saved/);
    input("r");
    expect(screen()).toContain("Search: One-time wording");
    expect(screen()).toContain("› [x] One-time wording");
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

  it.each([["regular", "dark"], ["fullscreen", "light"]] as const)("scrolls the notes and preserves focus through resize (%s, %s)", async (mode, theme) => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme } });
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    for (let i = 1; i <= 12; i++) {
      await store.save("project", { name: `Note ${i} 中文`, body: `Instruction ${i}. ` + "Long detail. ".repeat(140),
        metadata: { kind: "result", activation: "manual", description: "Read this note." } });
    }
    h.setEditorText("Original draft");
    const { tui, terminal, input } = h.renderer!;
    const panel = () => h.widgetLines(terminal.columns);
    const plain = () => panel().map(stripTerminalSequences).join("\n");
    const view = shortcut(h, "ctrl+\\")(h.context);
    try {
      await vi.waitFor(() => expect(plain()).toContain("› [ ] Note 1 中文"));
      input(" "); input("\x1b[F");
      for (const [columns, rows] of [[100, 30], [48, 18], [44, 10], [120, 36]] as const) {
        Object.assign(terminal, { columns, rows });
        tui.renderNow();
        const lines = panel();
        const palette = getThemeByName(theme)!;
        expect(lines.every(line => visibleWidth(line) <= columns)).toBe(true);
        expect(lines.length).toBeLessThanOrEqual(quickPanelHeight(rows));
        expect(lines.find(line => line.includes("›") && line.includes("What Changed"))).toContain(palette.getBgAnsi("selectedBg"));
        expect(lines.find(line => line.includes("Enter Refine"))).toContain(palette.getFgAnsi("accent"));
        const inside = rows === 10 ? lines : lines.slice(1, -1);
        const body = inside.map(line => stripTerminalSequences(line).replace(/^│|│$/gu, "").trim());
        const dividers = inside.filter((_, i) => /^─+$/u.test(body[i]!));
        if (rows >= 30) {
          const notes = body.findIndex(line => line.startsWith("Result notes"));
          expect(body.slice(notes - 2, notes)).toEqual([expect.stringMatching(/^Requirements .*t Edit · r Saved$/), ""]);
          expect(dividers).toEqual([inside[1], inside.at(-3)]);
          expect(dividers[1]).toBe(dividers[0]);
        } else expect(dividers).toHaveLength(0);
        if (rows === 10) expect(body.at(-1)).toBe("Enter Refine · Space Toggle · Esc Editor");
        else expect(body.slice(-2)).toEqual(["Enter Refine · Space Toggle · ↑↓ Move", "w Workspace · Esc Editor · ? Help"]);
        expect(h.getEditor()).toBe("Original draft");
      }
      input("\x1b[H");
      expect(plain()).toContain("› [x] Note 1 中文");
      input("o"); input("\x1b[F");
      expect(plain()).toContain("Read result note");
      expect(plain()).toContain("Long detail.");
      input(enter);
      expect(h.complete).not.toHaveBeenCalled();
      input(esc);
      expect(plain()).toContain("› [x] Note 1 中文");
      if (theme === "dark") expect(plain()).toMatchSnapshot("Quick notes at 120×36");
    } finally {
      input(esc); input(esc); await view;
    }
  });

  it("submits with no available notes or list focus", async () => {
    const h = await makeHarness();
    vi.spyOn(PreferenceStore.prototype, "load").mockResolvedValueOnce({ entries: [], errors: {} });
    h.holdPanel(); h.setEditorText(draft);
    const view = shortcut(h, "ctrl+\\")(h.context);
    const screen = () => h.panelLines(44).join("\n");
    await vi.waitFor(() => expect(screen()).toContain("No result notes available."));
    expect(screen()).not.toMatch(/›|\[[x ]\]/);
    expect(screen()).toContain("Enter Refine · Space Toggle");
    h.panelInput(" "); h.panelInput(down); h.panelInput(enter);
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledOnce());
    expect(request(h.complete.mock.calls[0]!)).not.toHaveProperty("result_note_requests");
    h.panelInput(esc); await view;
  });

  it("applies a Space and Enter typed while the initial note ranking loads", async () => {
    const h = await makeHarness();
    const pending = deferred<PreferenceLibrary>();
    vi.spyOn(PreferenceStore.prototype, "load").mockReturnValueOnce(pending.promise);
    h.holdPanel(); h.setEditorText(draft);
    const view = shortcut(h, "ctrl+\\")(h.context);
    h.panelInput(" "); h.panelInput(enter);
    expect(h.complete).not.toHaveBeenCalled();
    pending.resolve({ entries: [...BUILTIN_PREFERENCES], errors: {}, usage: { "builtin:review-points": 5 } });
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledOnce());
    expect(request(h.complete.mock.calls[0]!).result_note_requests).toEqual([
      { id: "r1", instruction: expect.stringContaining("unresolved choices") },
    ]);
    await vi.waitFor(() => expect(h.panelLines().join("\n")).toContain("Refined prompt"));
    h.panelInput(esc); await view;
  });

  it.each(["dark", "light"] as const)("clips long one-line summaries by display cells (%s)", async theme => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode: "fullscreen", theme }, reasoning: true });
    const registry = h.context.modelRegistry;
    const model = { ...registry.getAvailable()[0]!, name: "模型 👩‍💻 é " + "名称".repeat(24) + "\x1b[2J" };
    vi.mocked(registry.getAvailable).mockReturnValue([model]);
    vi.mocked(registry.find).mockReturnValue(model);
    const { terminal, input } = h.renderer!;
    h.setEditorText(draft);
    const view = shortcut(h, "ctrl+\\")(h.context);
    input("t"); input("保留 é 👩‍💻 " + "要求".repeat(40)); input("\x13");
    for (const width of [200, 76, 75, 48, 47, 36, 24, 20]) {
      Object.assign(terminal, { columns: width });
      const styled = h.widgetLines(width);
      const plain = styled.map(stripTerminalSequences);
      expect(styled.every(line => visibleWidth(line) === width)).toBe(true);
      expect(styled.join("\n")).not.toContain("\x1b[2J");
      const requirements = plain.find(line => line.includes("Requirements"));
      const header = plain.find(line => line.includes("▪ Refine"));
      expect(requirements).toMatch(width >= 36 ? /Requirements +保留.*… +t/ : /Requirements .*… +t/);
      if (width <= 76) expect(header).toContain("…");
      if (width >= 47) {
        expect(requirements).toMatch(width === 48 ? /t · r\s*(?:│)?$/u : /t Edit · r Saved\s*(?:│)?$/u);
        if (width >= 75) expect(header).toMatch(width === 200 ? /模型 .* · medium · m Model/ : /模型 .*… · medium · m Model/);
        else expect(header).toMatch(/ · m(?: Model)?\s*(?:│)?$/u);
      } else if (width === 36) {
        expect(requirements).toMatch(/t · r\s*(?:│)?$/u);
        expect(header).toMatch(/ · m\s*$/u);
      } else {
        expect(requirements).toMatch(/t\s*$/u);
        expect(header).not.toContain(" · m");
        expect(plain.slice(-2).map(line => line.trim())).toEqual([
          expect.stringMatching(/^(?:Enter|↵) Refine {2}Space(?: {2}↑↓)?$/u), expect.stringMatching(/^Esc Editor\b/u),
        ]);
      }
    }
    input(esc); await view;
    expect(h.getEditor()).toBe(draft);
    expect(h.complete).not.toHaveBeenCalled();
  });

  it("starts on the highest-ranked note and freezes the order until the next Quick draft", async () => {
    const h = await makeHarness();
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const review = { scope: "builtin" as const, id: "review-points" };
    await store.recordSelection({ ...review, version: 1, name: "Review Points", body: "" });
    h.setEditorText(draft); h.holdPanel();
    const open = () => shortcut(h, "ctrl+\\")(h.context);
    const screen = () => h.panelLines(100).map(stripTerminalSequences).join("\n");
    const press = (...keys: string[]) => keys.forEach(h.panelInput);
    const noteOrder = () => screen().split("\n").flatMap(line => line.match(/(?<=\] )(Review Points|Domain Terminology|What Changed)/)?.[0] ?? []);
    const view = open();
    await vi.waitFor(() => expect(screen()).toContain("› [ ] Review Points"));
    const order = noteOrder();
    press(" ");
    expect(screen()).toContain("› [x] Review Points");
    press(down, " ", " ", " ", " ", " ");
    expect(screen()).toContain("› [x] Domain Terminology");
    expect(noteOrder()).toEqual(order);
    const configured = screen();
    press("?");
    expect(screen()).toContain("Help");
    press(esc, "m");
    expect(screen()).toContain("Optimizer model · This draft");
    press(esc);
    await vi.waitFor(() => expect(screen()).toBe(configured));
    press(enter);
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledOnce());
    expect(request(h.complete.mock.calls[0]!).result_note_requests).toHaveLength(2);
    await vi.waitFor(() => expect(screen()).toContain("Refined prompt"));
    press(esc); await view;

    h.setEditorText("A new draft");
    const next = open();
    await vi.waitFor(() => expect(screen()).toContain("› [ ] Domain Terminology"));
    expect(noteOrder()[0]).toBe("Domain Terminology");
    expect(screen()).toContain("Result notes · 0 selected");
    press(esc); await next;
  });

  it.each([false, true])("Esc keeps the draft choices before direct Refine (toggled: %s)", async (toggle) => {
    const h = await makeHarness();
    h.setEditorText(draft); h.holdPanel();
    const open = shortcut(h, "ctrl+\\")(h.context);
    const screen = () => h.panelLines(88).join("\n");
    if (toggle) {
      await vi.waitFor(() => expect(screen()).toContain("[ ] Domain Terminology"));
      h.panelInput("/"); h.panelInput("Domain Terminology"); h.panelInput(enter); h.panelInput(" ");
      expect(screen()).toContain("[x] Domain Terminology");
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
    expect(!!request(h.complete.mock.calls[0]!).result_note_requests).toBe(toggle);
    h.panelInput(esc); await view;
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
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
    await vi.waitFor(() => expect(h.panelLines(88).join("\n")).toContain("Enter Refine"));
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
    expect(draftScreen()).toMatch(/Requirements +1 saved/);
    expect(draftScreen()).not.toContain("Baseline");
    press("r");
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

  it("saves defaults in Workspace without changing the open draft's choices", async () => {
    const h = await makeHarness();
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const entry = await store.save("global", { name: "Baseline", body: "Keep the existing tone." });
    await h.reload();
    const open = () => { h.holdPanel(); return shortcut(h, "ctrl+\\")(h.context); };
    const screen = () => h.panelLines(100).map(stripTerminalSequences).join("\n");
    const press = (...keys: string[]) => keys.forEach(h.panelInput);
    h.setEditorText(draft);

    const view = open();
    await vi.waitFor(() => expect(screen()).toContain("› [ ] Domain Terminology"));
    press(down, " ", "w", "P");
    await vi.waitFor(() => expect(screen()).toContain("[ ] Baseline"));
    press("/", "Baseline", enter, right, tab, " ");
    await vi.waitFor(() => expect(screen()).toContain("Global default saved: On"));
    expect((await store.load()).globalDefaults).toEqual([preferenceKey(entry)]);
    press(esc, esc, esc);
    expect(screen()).toContain("› [x] Review Points");
    expect(screen()).toMatch(/Requirements +None/);
    press(esc); await view;

    h.setEditorText(draft + " (new)");
    const next = open();
    expect(screen()).toMatch(/Requirements +1 saved/);
    press("r");
    await vi.waitFor(() => expect(screen()).toContain("[x] Baseline"));
    press(esc, enter);
    await vi.waitFor(() => expect(screen()).toContain("Refined prompt"));
    expect(request(h.complete.mock.calls[0]!)).toMatchObject({ draft: draft + " (new)", editing_instruction: expect.stringContaining(entry.body) });
    press(esc); await next;
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it.each(["dock", "overlay"] as const)("clicks a note immediately while retaining mouse drag behavior (%s)", async (placement) => {
    const h = await makeHarness({ widgetHost: placement === "dock", renderer: { mode: "fullscreen", theme: "dark" } });
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const entry = await store.save("global", { name: "Mouse note 中文", body: "Keep the first paragraph.",
      metadata: { kind: "result", activation: "manual", description: "Note fixture." } });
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
      await vi.waitFor(() => expect(lines().join("\n")).toContain(`[ ] ${entry.name}`));
      click("[ ]", entry.name, true);
      expect(lines().join("\n")).toContain(`[ ] ${entry.name}`);
      click("[ ]", entry.name);
      expect(lines().join("\n")).toContain(`[x] ${entry.name}`);
      click("[x]", `[x] ${entry.name}`);
      expect(lines().join("\n")).toContain(`[ ] ${entry.name}`);
      const library = await store.load();
      expect(library.globalDefaults).toBeUndefined();
      expect(library.projectOverrides).toBeUndefined();
    } finally {
      for (let layer = 0; layer < 3 && lines().some(line => line.includes("▪ Refine")); layer++) input(esc);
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
    press("w", "P");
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
    expect(screen()).toMatch(/Domain Terminology +Inherit +› Off/);
    press(" ");
    await vi.waitFor(() => expect(screen()).toMatch(/Domain Terminology +Inherit +› On/));
    press(esc, esc, esc, esc); await view;
    expect(save).toHaveBeenCalledTimes(2);
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.getEditor()).toBe(draft);
    expect(h.editorWrites).toEqual([]);
  });

  it.each(["Pi", "Refine"])("leaves Ctrl+Q to the existing %s binding", async (owner) => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    if (owner === "Pi") vi.spyOn(getKeybindings(), "getResolvedBindings").mockReturnValue({ "app.message.followUp": "ctrl+q" });
    const h = await makeHarness(owner === "Refine" ? { config: { shortcuts: { ...DEFAULT_SHORTCUTS, view: "ctrl+q" } } } : {});
    expect(h.shortcuts.has("alt+p")).toBe(false);
    expect(h.shortcuts.has("ctrl+q")).toBe(owner === "Refine");
    expect(h.notifications.at(-1)).not.toContain("Ctrl+Q");
  });

  it.each(["ctrl+q", "alt+p"] as const)("uses Tab and Enter in Revise even with the old Preferences key %s in config", async (preferencesKey) => {
    const config = { version: 1 as const, preferencesKey };
    const h = await makeHarness({ useDefaultShortcuts: true, config });
    h.setEditorText(draft); h.holdPanel();
    const view = shortcut(h, "ctrl+\\")(h.context);
    const screen = () => h.panelLines(100).map(stripTerminalSequences).join("\n");
    h.panelInput(enter);
    await vi.waitFor(() => expect(screen()).toContain("Ready"));
    h.panelInput("f");
    expect(screen()).not.toMatch(/(?:Ctrl\+Q|Alt\+P) Preferences/);
    expect([...h.shortcuts.keys()]).toEqual(["ctrl+\\"]);
    h.panelInput(preferencesKey === "ctrl+q" ? "\x11" : "\x1bp");
    expect(screen()).toContain("Additional requirements");
    h.panelInput(tab); h.panelInput(enter);
    await vi.waitFor(() => expect(screen()).toContain("[ ] Domain Terminology"));
    expect(h.complete).toHaveBeenCalledOnce();
    h.panelInput(esc); h.panelInput(esc); h.panelInput(esc); await view;
  });

  it("keeps the picker open when the optimizer is unavailable, without leaving an Unsent source", async () => {
    const h = await makeHarness({ noAvailableModels: true });
    h.setEditorText(draft); h.holdPanel();
    const view = shortcut(h, "ctrl+\\")(h.context);
    h.panelInput(enter);
    const screen = h.panelLines(100).join("\n");
    expect(screen).toContain("Enter Refine");
    expect(screen).toContain("Optimizer model is missing or unavailable");
    expect(h.complete).not.toHaveBeenCalled();
    h.panelInput(esc); await view;
    h.setEditorText("");
    const empty = shortcut(h, "ctrl+\\")(h.context);
    expect(h.panelLines().join("\n")).toContain("No prompt to refine yet.");
    h.panelInput(esc); await empty;
  });

  it("keeps empty-editor session selection separate and rejects a changed editor draft", async () => {
    const h = await makeHarness();
    const choose = shortcut(h, "ctrl+\\");
    h.setEditorText(" \t"); h.holdPanel();
    expect(h.editorHintLines()).toEqual([]);
    const empty = choose(h.context);
    expect(h.panelLines().join("\n")).toContain("No prompt to refine yet.");
    h.panelInput(esc); await empty;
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
