import { CURSOR_MARKER, Editor, stripTerminalSequences, Text } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { PreferenceStore } from "../../src/preference-store.js";
import { extensionHarnessEnvironment, openQuickRun, refinement, shortcut } from "../support/extension-harness.js";
import { deferred, flushPromises } from "../support/helpers.js";
import { getThemeByName } from "../support/pi-theme.js";

const { makeHarness } = extensionHarnessEnvironment();

describe.each(["regular", "fullscreen"] as const)("quick widget (%s)", mode => {
  it.each(["dark", "light"] as const)("mutes only the inactive editor and restores its cursor (%s)", async name => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: name } });
    const { tui, input } = h.renderer!;
    const theme = getThemeByName(name)!;
    const editor = tui.getFocusedComponent() as Editor;
    const draft = "Draft 中文 👩‍💻é";
    h.setEditorText(draft);
    input("\x1b[D");
    tui.renderNow();
    const originalRender = editor.render;
    const original = editor.render(100);
    expect(original[0]).toContain(theme.getFgAnsi("borderAccent"));
    expect(original[1]).toContain(CURSOR_MARKER);
    const screen = () => tui.mode === "fullscreen" ? tui.getScreenLines() : tui.captureRenderState().previousLines;
    const draftLine = () => screen().find(line => line.includes("Draft 中文"));
    expect(draftLine()).toContain("\x1b[7m");

    const view = openQuickRun(h);
    await flushPromises(); tui.renderNow();
    const widget = tui.getFocusedComponent();
    expect(widget).not.toBe(editor);
    expect(h.widgetLines(100)[0]).toContain(theme.getFgAnsi("borderAccent"));
    const dimmed = editor.render(100);
    expect(dimmed[0]).toContain(theme.getFgAnsi("borderMuted"));
    expect(dimmed[0]).toContain("Esc to return");
    expect(dimmed.slice(1).map(stripTerminalSequences)).toEqual(original.slice(1).map(stripTerminalSequences));
    expect(screen().some(line => stripTerminalSequences(line).includes("Underlying Pi conversation"))).toBe(true);
    expect(draftLine()).toContain(theme.getFgAnsi("muted") + draft);
    expect(draftLine()).not.toContain("\x1b[7m");

    const overlay = tui.showOverlay(new Text("Host overlay", 0, 0));
    tui.renderNow();
    expect(h.widgetLines(100)[0]).toContain(theme.getFgAnsi("borderMuted"));
    expect(editor.render(100)[0]).not.toContain("Esc to return");
    overlay.hide(); tui.renderNow();
    expect(tui.getFocusedComponent()).toBe(widget);
    expect(h.widgetLines(100)[0]).toContain(theme.getFgAnsi("borderAccent"));

    input("f"); tui.renderNow();
    expect(h.widgetLines(100).join("\n")).toContain(CURSOR_MARKER);
    expect(editor.render(100)[0]).not.toContain("Esc to return");
    expect(editor.render(100)[1]).toBe(dimmed[1]);
    input("\x1b"); tui.renderNow();
    input("\x1b"); await view; tui.renderNow();
    expect(tui.getFocusedComponent()).toBe(editor);
    expect(editor.render).toBe(originalRender);
    expect(editor.render(100)).toEqual(original);
    expect(draftLine()).toContain("\x1b[7m");
    input("x");
    expect(h.getEditor()).toBe("Draft 中文 👩‍💻xé");
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it.each(["", "  \t"])("docks Quick Empty above a blank editor (%j) and opens Workspace with w", async draft => {
    const h = await makeHarness({ configureModel: false, widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, input } = h.renderer!;
    h.setEditorText(draft);
    const original = h.getEditor();
    const editor = tui.getFocusedComponent();
    const view = openQuickRun(h);
    await flushPromises(); tui.renderNow();
    const screen = () => (tui.mode === "fullscreen" ? tui.getScreenLines() : tui.captureRenderState().previousLines)
      .map(stripTerminalSequences).join("\n");
    expect(tui.getFocusedComponent()).not.toBe(editor);
    expect(h.customOptions).toEqual([]);
    expect(h.widgetLines(100).map(stripTerminalSequences).join("\n")).toContain("No prompt to refine yet.");
    expect(screen()).toContain("Esc Editor");
    expect(screen()).not.toMatch(/Enter Refine|No current prompts\./);
    const { terminal } = h.renderer!;
    const { columns, rows } = terminal;
    Object.assign(terminal, { columns: 48, rows: 18 });
    tui.renderNow();
    expect(screen()).toContain("w Workspace · ? Help");
    expect(screen()).toContain("Esc Editor");
    Object.assign(terminal, { columns, rows });
    tui.renderNow();
    input("\r"); tui.renderNow();
    expect(screen()).toContain("No prompt to refine yet.");
    input("w"); tui.renderNow();
    expect(screen()).toContain("No current prompts.");
    input("\x1b[C"); tui.renderNow();
    expect(screen()).toContain("Settings");
    input("\x1b"); tui.renderNow();
    expect(screen()).toContain("No prompt to refine yet.");
    input("\x1b"); await view; tui.renderNow();
    expect(tui.getFocusedComponent()).toBe(editor);
    expect(tui.hasOverlay()).toBe(false);
    expect(h.getEditor()).toBe(original);
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it.each(["draft", "next run"] as const)("keeps quick %s requirements steady while filtering and reading", async kind => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const long = "Long instruction line.\n".repeat(50) + "End of custom instructions.";
    await store.save("global", { name: "Dock choice A", body: long });
    await store.save("global", { name: "Dock choice B", body: "Short instruction." });
    for (let i = 0; i < 14; i++) await store.save("global", { name: `Other preference ${i}`, body: `Extra instruction ${i}.` });

    const { input, terminal, tui } = h.renderer!;
    const lines = () => h.widgetLines(terminal.columns).map(stripTerminalSequences);
    const screen = () => lines().join("\n");
    if (kind === "draft") {
      h.setEditorText("");
      for (const key of "Original draft") input(key);
      expect(h.getEditor()).toBe("Original draft");
      expect(lines()).toEqual([]);
      expect(h.editorHintLines()).toEqual([]);
      expect(h.notifications).toHaveLength(1);
      expect(h.complete).not.toHaveBeenCalled();
    }
    const view = kind === "draft" ? shortcut(h, "ctrl+\\")(h.context) : openQuickRun(h);
    if (kind === "next run") await vi.waitFor(() => expect(screen()).toContain("Refined prompt"));
    else expect(screen()).toContain("Result notes");
    input(kind === "draft" ? "r" : "p");
    await vi.waitFor(() => expect(screen()).toContain("Dock choice A"));
    expect(lines()).toHaveLength(16);

    input("\x1b[H");
    input("\x1b[F");
    expect(lines()).toHaveLength(16);
    expect(screen()).toContain("›");

    Object.assign(terminal, { rows: 28 });
    tui.renderNow();
    expect(lines()).toHaveLength(12);
    Object.assign(terminal, { rows: 40 });
    tui.renderNow();
    input("/");
    for (const key of "Dock choice") input(key);
    input("\r");
    const compact = lines().length;
    expect(compact).toBe(16);
    expect(screen()).toContain("Dock choice A");
    expect(screen()).toContain("Dock choice B");
    expect(screen()).not.toContain("End of custom instructions.");
    if (kind === "next run") {
      input("\x1b[C");
      expect(screen()).toContain("Inherit");
      expect(lines()).toHaveLength(compact);
      input("\x1b[D");
      expect(lines()).toHaveLength(compact);
    }
    expect(screen()).toContain("Search: Dock choice");
    input("\x1b[H");
    input(" ");
    expect(screen()).toContain("[x] Dock choice A");
    expect(lines()).toHaveLength(compact);
    input("\x1b[B");
    expect(lines()).toHaveLength(compact);
    if (kind === "draft") {
      input("\x1b"); input("v");
      expect(lines()).toHaveLength(compact);
      expect(screen()).toContain("Full requirements");
      input("\x1b[F");
      expect(screen()).toContain("End of custom instructions.");
      input("\x1b"); input("r");
      expect(screen()).toContain("Search: Dock choice");
    }

    input("\x1b[H");
    input(kind === "draft" ? "o" : "\r");
    expect(lines()).toHaveLength(16);
    input("\x1b[F");
    expect(screen()).toContain("End of custom instructions.");
    input("\x1b");
    expect(lines()).toHaveLength(compact);

    Object.assign(terminal, { columns: 45, rows: 12 });
    tui.renderNow();
    expect(lines().length).toBeLessThanOrEqual(5);
    input("\x1b");
    if (kind === "draft") expect(screen()).toContain("Enter Refine");
    else expect(screen()).toContain("Refine");
    input("\x1b");
    await view;
    expect(h.complete).toHaveBeenCalledTimes(kind === "draft" ? 0 : 1);
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it("keeps the draft frame through the first run", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { input, terminal, tui } = h.renderer!;
    const result = deferred<ReturnType<typeof refinement>>();
    h.complete.mockReturnValueOnce(result.promise);
    const lines = () => h.widgetLines(terminal.columns).map(stripTerminalSequences);
    const view = shortcut(h, "ctrl+\\")(h.context);
    await vi.waitFor(() => expect(lines().join("\n")).toContain("Domain Terminology"));
    const draftHeight = lines().length;
    expect(draftHeight).toBeLessThan(16);
    input("\r");
    await vi.waitFor(() => expect(lines().join("\n")).toContain("Refining"));
    expect(lines()).toHaveLength(draftHeight);
    result.resolve(refinement("First result"));
    await vi.waitFor(() => expect(lines().join("\n")).toContain("First result"));
    expect(lines()).toHaveLength(16);
    Object.assign(terminal, { rows: 28 });
    tui.renderNow();
    expect(lines()).toHaveLength(12);
    input("\x1b"); await view;
    expect(h.complete).toHaveBeenCalledOnce();
    expect(h.editorWrites).toEqual([]);
  });

  it("keeps Compact and the editor steady as comparison runs finish, switch, and reopen", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { input, tui } = h.renderer!;
    const registry = h.context.modelRegistry;
    const first = registry.getAvailable()[0]!;
    const alternate = { ...first, id: "alternate", name: "Alternate optimizer" };
    vi.mocked(registry.getAvailable).mockReturnValue([first, alternate]);
    vi.mocked(registry.find).mockImplementation((provider, id) =>
      [first, alternate].find(model => model.provider === provider && model.id === id));
    const result = deferred<ReturnType<typeof refinement>>();
    h.complete.mockResolvedValueOnce(refinement("Short result")).mockReturnValueOnce(result.promise);
    const open = () => openQuickRun(h);
    const lines = () => h.widgetLines(100).map(stripTerminalSequences);
    const screen = () => lines().join("\n");
    const editorRow = () => {
      tui.renderNow();
      const rendered = tui.mode === "fullscreen" ? tui.getScreenLines() : tui.captureRenderState().previousLines;
      return rendered.findIndex(line => line.includes("Draft A"));
    };
    let view = open();
    await vi.waitFor(() => expect(screen()).toContain("Short result"));
    const height = lines().length;
    expect(height).toBe(16);
    const row = editorRow();
    expect(row).toBeGreaterThan(0);

    input("m");
    for (const key of "alternate") input(key);
    input("\r");
    await vi.waitFor(() => expect(screen()).toMatch(/Alternate optimizer.*\n.*\n.*Refining/));
    expect(lines()).toHaveLength(height);
    expect(editorRow()).toBe(row);
    const longerResult = ["Long result", ...Array.from({ length: 14 }, (_, i) => `Result line ${i + 2}`), "End of longer result"];
    result.resolve(refinement(longerResult.join("\n")));
    await vi.waitFor(() => expect(screen()).toContain("Long result"));
    expect(screen()).not.toContain("End of longer result");
    expect(lines()).toHaveLength(height);
    expect(editorRow()).toBe(row);
    input("v");
    expect(lines()).toHaveLength(24);
    expect(screen()).toContain("End of longer result");
    input("v");
    expect(lines()).toHaveLength(height);
    input("\x1b[D");
    expect(screen()).toContain("Short result");
    expect(lines()).toHaveLength(height);
    input("\x1b"); await view;

    view = open();
    await vi.waitFor(() => expect(screen()).toContain("Short result"));
    expect(lines()).toHaveLength(height);
    expect(editorRow()).toBe(row);
    input("\x1b[C");
    expect(screen()).toContain("Long result");
    expect(screen()).not.toContain("End of longer result");
    input("\x1b[F");
    expect(screen()).toContain("End of longer result");
    expect(lines()).toHaveLength(height);
    expect(editorRow()).toBe(row);
    input("\x1b[D");
    expect(screen()).toContain("Short result");
    input("\x1b[C");
    expect(screen()).toContain("End of longer result");
    expect(lines()).toHaveLength(height);
    expect(editorRow()).toBe(row);
    input("\x1b"); await view;
    expect(h.complete).toHaveBeenCalledTimes(2);
    expect(h.editorWrites).toEqual([]);
  });

  it("keeps quick actions above the editor, centers only the workspace, and restores focus", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, terminal, input } = h.renderer!;
    const editor = tui.getFocusedComponent();
    const view = openQuickRun(h);
    await flushPromises(); tui.renderNow();
    expect(tui.hasOverlay()).toBe(true);
    const widget = tui.getFocusedComponent();
    expect(widget).not.toBe(editor);
    expect(h.widgetLines(100).join("\n")).toContain("Refined prompt");
    expect(h.context.ui.setWidget).toHaveBeenCalledWith(expect.any(String), expect.any(Function), { placement: "aboveEditor" });
    input("v"); tui.renderNow();
    expect(tui.getFocusedComponent()).toBe(widget);
    expect(h.widgetLines(100)).toHaveLength(24);
    expect(h.widgetLines(100).map(stripTerminalSequences).join("\n")).toContain("Esc Collapse");
    Object.assign(terminal, { columns: 40, rows: 12 });
    tui.renderNow();
    expect(h.widgetLines(40)).toHaveLength(5);
    expect(stripTerminalSequences(h.widgetLines(40).at(-1)!)).toContain("Esc Collapse");
    Object.assign(terminal, { columns: 100, rows: 40 });
    tui.renderNow();
    input("f"); tui.renderNow();
    expect(tui.getFocusedComponent()).toBe(widget);
    expect(h.widgetLines(100).join("\n")).toContain("Additional requirements");
    input("\x1b"); tui.renderNow();
    expect(h.widgetLines(100)).toHaveLength(24);
    input("w"); tui.renderNow();
    expect(tui.getFocusedComponent()).not.toBe(widget);
    expect(h.widgetLines(100)).toEqual([]);
    input("\x1b"); tui.renderNow();
    expect(tui.getFocusedComponent()).toBe(widget);
    expect(h.widgetLines(100)).toHaveLength(24);
    input("a");
    expect(h.editorWrites).toEqual(["Refined prompt"]);
    await view;
    expect(tui.getFocusedComponent()).toBe(editor);
    expect(tui.hasOverlay()).toBe(false);
    expect(h.notifications.at(-1)).toContain("Result in editor, not sent.");
    input("\x1b[45;5u"); // Pi's default ctrl+- binding, encoded with CSI u.
    expect(h.getEditor()).toBe("Draft A");
    expect(h.sent).toEqual([]);
  });

  it("opens the running request in Workspace and keeps it visible until the user returns", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" }, config: { quickPreviewNotes: "expanded" } });
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const pref = await store.save("global", { name: "Captured wording", body: "Keep the submitted wording direct." });
    const { input, tui } = h.renderer!;
    const completion = deferred<ReturnType<typeof refinement>>();
    h.complete.mockReturnValueOnce(completion.promise);
    const editor = tui.getFocusedComponent();
    const view = shortcut(h, "ctrl+\\")(h.context);
    const lines = () => h.widgetLines(100).map(stripTerminalSequences);
    const screen = () => {
      tui.renderNow();
      return (tui.mode === "fullscreen" ? tui.getScreenLines() : tui.captureRenderState().previousLines).map(stripTerminalSequences).join("\n");
    };
    input("r");
    await vi.waitFor(() => expect(lines().join("\n")).toContain("Captured wording"));
    input("/"); input("Captured wording"); input("\r"); input(" "); input("\x1b");
    expect(lines().join("\n")).toMatch(/Requirements +1 saved/);
    const height = lines().length;
    input("\r");
    await vi.waitFor(() => expect(lines().join("\n")).toContain("Preferences: Captured wording"));
    await store.save("global", { name: "Renamed wording", body: "A later version." }, pref);
    expect(lines().join("\n")).toContain("w Workspace");
    expect(lines()).toHaveLength(height);
    const anchor = tui.getFocusedComponent();
    input("w");
    expect(screen()).toMatch(/Prompts +Settings/);
    expect(screen()).toContain("Refining");
    expect(lines()).toEqual([]);
    input("u"); input("p");
    expect(screen()).toContain("Captured wording");
    input("\x1b"); input("\x1b"); input("\x1b");
    expect(tui.getFocusedComponent()).toBe(anchor);
    expect(lines().join("\n")).toContain("Preferences: Captured wording");
    expect(lines()).toHaveLength(height);
    expect(h.complete.mock.calls[0]?.[2].signal?.aborted).toBe(false);

    input("w");
    completion.resolve(refinement("Completed in Workspace"));
    await vi.waitFor(() => expect(screen()).toContain("Completed in Workspace"));
    expect(screen()).toMatch(/Prompts +Settings/);
    expect(lines()).toEqual([]);
    input("\x1b");
    expect(tui.getFocusedComponent()).toBe(anchor);
    expect(lines().join("\n")).toContain("Completed in Workspace");
    expect(lines()).toHaveLength(24);
    input("v"); input("\x1b"); await view;
    expect(tui.getFocusedComponent()).toBe(editor);
    expect(h.complete).toHaveBeenCalledOnce();
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it("keeps Preferences, model selection, and the new draft confirmation in the widget", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, input } = h.renderer!;
    const view = openQuickRun(h);
    await flushPromises(); tui.renderNow();
    for (const [key, label] of [["p", "Preferences"], ["m", "Run original with another model"], ["n", "Start a new draft?"]]) {
      input(key!); tui.renderNow();
      expect(h.widgetLines(100).join("\n")).toContain(label);
      expect(h.widgetLines(100)[0]).toContain(getThemeByName("dark")!.getFgAnsi("borderAccent"));
      expect(h.widgetLines(100).length).toBeLessThanOrEqual(24);
      input("\x1b"); await flushPromises(); tui.renderNow();
      expect(h.widgetLines(100).join("\n")).toContain("a Accept");
      expect(h.editorWrites).toEqual([]);
    }
    input("n"); tui.renderNow();
    input("y"); await view;
    expect(h.editorWrites).toEqual([""]);
    expect(h.sent).toEqual([]);
  });

  it("dims the editor for the standalone model picker and restores focus on Esc", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, input } = h.renderer!;
    const theme = getThemeByName("dark")!;
    const editor = tui.getFocusedComponent()!;
    h.holdPanel();
    const choosing = h.command("model", h.context);
    await flushPromises(); tui.renderNow();
    expect(tui.getFocusedComponent()).not.toBe(editor);
    expect(h.panelLines(100)[0]).toContain(theme.getFgAnsi("borderAccent"));
    expect(editor.render(100)[0]).toContain(theme.getFgAnsi("borderMuted"));
    expect(editor.render(100).join("\n")).not.toContain(CURSOR_MARKER);
    input("\x1b"); await choosing; tui.renderNow();
    expect(tui.getFocusedComponent()).toBe(editor);
    expect(editor.render(100).join("\n")).toContain(CURSOR_MARKER);
    expect(h.editorWrites).toEqual([]);
    expect(h.complete).not.toHaveBeenCalled();
  });

  it.each(["n", "w"])("preserves another overlay through shutdown (quick action %s)", async key => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, input } = h.renderer!;
    const editor = tui.getFocusedComponent()!;
    const renderEditor = editor.render;
    const view = openQuickRun(h);
    await flushPromises(); tui.renderNow();
    expect(editor.render).not.toBe(renderEditor);
    input(key); tui.renderNow();
    const other = Object.assign(new Text("other", 0, 0), { focused: false, handleInput() {} });
    const overlay = tui.showOverlay(other);
    await h.handlers.get("session_shutdown")?.[0]?.({}, h.context);
    await view;
    expect(tui.getFocusedComponent()).toBe(other);
    expect(editor.render).toBe(renderEditor);
    overlay.hide();
    expect(tui.getFocusedComponent()).toBe(editor);
    expect(h.sent).toEqual([]);
  });

  it("shows a multiline candidate with the full question before accepting", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const candidate = Array.from({ length: 100 }, (_, i) => `Result paragraph ${i}`).join("\n");
    h.complete.mockResolvedValueOnce(refinement(candidate));
    const { tui, terminal, input } = h.renderer!;
    const view = openQuickRun(h);
    await flushPromises(); tui.renderNow();
    h.setEditorText("Draft changed elsewhere");
    input("a"); tui.renderNow();
    expect(h.widgetLines(100)).toHaveLength(16);
    const displayed = h.widgetLines(100).join("\n");
    expect(displayed).toContain("Result paragraph 0");
    expect(displayed).toContain("Replace editor?");
    expect(stripTerminalSequences(displayed)).toContain("y Replace");
    Object.assign(terminal, { columns: 14, rows: 6 });
    input("y");
    expect(h.editorWrites).toEqual([]);
    Object.assign(terminal, { columns: 100, rows: 40 });
    tui.renderNow();
    input("a"); tui.renderNow();
    input("y"); await view;
    expect(h.editorWrites).toEqual([candidate]);
    expect(h.sent).toEqual([]);
  });

  it("shows both the excerpt and the replacement question at 80×14", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, terminal, input } = h.renderer!;
    Object.assign(terminal, { columns: 80, rows: 14 });
    const view = openQuickRun(h);
    await flushPromises();
    h.setEditorText("An unrelated draft");
    tui.renderNow();
    input("a"); tui.renderNow();
    const lines = h.widgetLines(80).map(stripTerminalSequences);
    expect(lines).toHaveLength(6);
    for (const text of ["Refined prompt", "Replace editor?", "y Replace"]) expect(lines.join("\n")).toContain(text);
    expect(h.editorWrites).toEqual([]);
    input("y"); await view;
    expect(h.editorWrites).toEqual(["Refined prompt"]);
    expect(h.sent).toEqual([]);
  });

  it("blocks Accept if other host content pushes the preview off screen", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, input } = h.renderer!;
    const view = openQuickRun(h);
    await flushPromises(); tui.renderNow();
    const screen = () => {
      if (tui.mode === "fullscreen") return tui.getScreenLines().join("\n");
      const { previousLines, previousViewportTop } = tui.captureRenderState();
      return previousLines.slice(previousViewportTop, previousViewportTop + 40).join("\n");
    };
    const extra = { render: () => Array<string>(37).fill("Host content"), invalidate() {} };
    tui.addChild(extra);
    tui.renderNow();
    expect(h.widgetLines(100).join("\n")).toContain("a Accept");
    expect(screen()).not.toContain("Refined prompt");
    input("a"); tui.renderNow();
    expect(h.editorWrites).toEqual([]);
    tui.removeChild(extra);
    tui.requestRender(true);
    tui.renderNow();
    expect(screen()).toContain("Refined prompt");
    input("a");
    expect(h.editorWrites).toEqual(["Refined prompt"]);
    await view;
    expect(h.editorWrites).toEqual(["Refined prompt"]);
  });

  it("blocks replacement unless the full confirmation frame is visible, even if its hints remain on screen", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, input } = h.renderer!;
    const view = openQuickRun(h);
    await flushPromises(); tui.renderNow();
    h.setEditorText("Draft changed elsewhere");
    input("a"); tui.renderNow();
    const screen = () => {
      if (tui.mode === "fullscreen") return stripTerminalSequences(tui.getScreenLines().join("\n"));
      const { previousLines, previousViewportTop } = tui.captureRenderState();
      return stripTerminalSequences(previousLines.slice(previousViewportTop, previousViewportTop + 40).join("\n"));
    };
    expect(screen()).toContain("Refine · Editor changed");
    expect(screen()).toContain("Replace editor?");
    const extra = { render: () => Array<string>(26).fill("Host content"), invalidate() {} };
    tui.addChild(extra); tui.renderNow();
    expect(screen()).not.toContain("Refine · Editor changed");
    expect(screen()).toContain("Replace editor?");
    expect(screen()).toContain("y Replace");
    input("y"); tui.renderNow();
    expect(h.editorWrites).toEqual([]);
    expect(h.getEditor()).toBe("Draft changed elsewhere");
    tui.removeChild(extra); tui.requestRender(true); tui.renderNow();
    input("a"); tui.renderNow();
    expect(screen()).toContain("Refine · Editor changed");
    input("y"); await view;
    expect(h.editorWrites).toEqual(["Refined prompt"]);
    expect(h.sent).toEqual([]);
  });

  it("does not confirm when clipped and cleans up on session shutdown", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, terminal, input } = h.renderer!;
    const editor = tui.getFocusedComponent();
    const view = openQuickRun(h);
    await flushPromises(); tui.renderNow();
    Object.assign(terminal, { columns: 14, rows: 6 });
    input("n"); tui.renderNow(); input("y");
    expect(h.editorWrites).toEqual([]);
    await h.handlers.get("session_shutdown")?.[0]?.({}, h.context);
    await view;
    expect(tui.getFocusedComponent()).toBe(editor);
    expect(tui.hasOverlay()).toBe(false);
    expect(h.sent).toEqual([]);
  });
});
