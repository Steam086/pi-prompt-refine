import { stripVTControlCharacters } from "node:util";
import { CURSOR_MARKER, Editor, stripTerminalSequences, Text } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { extensionHarnessEnvironment, refinement, shortcut } from "../support/extension-harness.js";
import { flushPromises } from "../support/helpers.js";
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

    const view = shortcut(h, "ctrl+\\")(h.context);
    await flushPromises(); tui.renderNow();
    const widget = tui.getFocusedComponent();
    expect(widget).not.toBe(editor);
    expect(h.widgetLines(100)[0]).toContain(theme.getFgAnsi("borderAccent"));
    const muted = original.map(line => theme.fg("muted", stripTerminalSequences(line)));
    expect(editor.render(100)).toEqual(muted);
    expect(draftLine()).toContain(theme.getFgAnsi("muted") + draft);
    expect(draftLine()).not.toContain("\x1b[7m");

    const overlay = tui.showOverlay(new Text("Host overlay", 0, 0));
    tui.renderNow();
    expect(h.widgetLines(100)[0]).toContain(theme.getFgAnsi("borderMuted"));
    expect(editor.render(100)).toEqual(muted);
    overlay.hide(); tui.renderNow();
    expect(tui.getFocusedComponent()).toBe(widget);
    expect(h.widgetLines(100)[0]).toContain(theme.getFgAnsi("borderAccent"));

    input("f"); tui.renderNow();
    expect(h.widgetLines(100).join("\n")).toContain(CURSOR_MARKER);
    expect(editor.render(100)).toEqual(muted);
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

  it("keeps quick actions above the editor, centers only the workspace, and restores focus", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, terminal, input } = h.renderer!;
    const editor = tui.getFocusedComponent();
    const view = shortcut(h, "ctrl+\\")(h.context);
    await flushPromises(); tui.renderNow();
    expect(tui.hasOverlay()).toBe(true);
    const widget = tui.getFocusedComponent();
    expect(widget).not.toBe(editor);
    expect(h.widgetLines(100).join("\n")).toContain("Refined prompt");
    expect(h.context.ui.setWidget).toHaveBeenCalledWith(expect.any(String), expect.any(Function), { placement: "aboveEditor" });
    input("v"); tui.renderNow();
    expect(tui.getFocusedComponent()).toBe(widget);
    expect(h.widgetLines(100)).toHaveLength(24);
    expect(h.widgetLines(100).join("\n")).toContain("v Back");
    Object.assign(terminal, { columns: 40, rows: 12 });
    tui.renderNow();
    expect(h.widgetLines(40)).toHaveLength(5);
    expect(h.widgetLines(40).at(-1)).toContain("Esc Back");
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
    input("a"); tui.renderNow();
    expect(tui.getFocusedComponent()).toBe(widget);
    const confirmation = stripVTControlCharacters(h.widgetLines(100).join("\n"));
    expect(confirmation).toContain("Accept this result into the editor?");
    expect(confirmation).toContain("y Confirm");
    expect(h.widgetLines(100)).toHaveLength(24);
    input("\x1b"); tui.renderNow();
    expect(h.editorWrites).toEqual([]);
    expect(h.widgetLines(100).join("\n")).toContain("v Back");
    input("a"); tui.renderNow();
    input("y"); await view;
    expect(h.editorWrites).toEqual(["Refined prompt"]);
    expect(tui.getFocusedComponent()).toBe(editor);
    expect(tui.hasOverlay()).toBe(false);
    expect(h.sent).toEqual([]);
  });

  it("keeps Preferences, model selection, and the new draft confirmation in the widget", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, input } = h.renderer!;
    const view = shortcut(h, "ctrl+\\")(h.context);
    await flushPromises(); tui.renderNow();
    for (const [key, label] of [["p", "Preferences"], ["m", "Run original with another model"], ["n", "Start a new draft?"]]) {
      input(key!); tui.renderNow();
      expect(h.widgetLines(100).join("\n")).toContain(label);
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

  it.each(["a", "w"])("preserves another overlay through shutdown (quick action %s)", async key => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, input } = h.renderer!;
    const editor = tui.getFocusedComponent()!;
    const renderEditor = editor.render;
    const view = shortcut(h, "ctrl+\\")(h.context);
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
    const view = shortcut(h, "ctrl+\\")(h.context);
    await flushPromises(); tui.renderNow();
    Object.assign(terminal, { columns: 14, rows: 6 });
    input("a"); tui.renderNow(); input("y");
    expect(h.editorWrites).toEqual([]);
    Object.assign(terminal, { columns: 100, rows: 40 });
    input("a"); tui.renderNow();
    const displayed = h.widgetLines(100).join("\n");
    expect(displayed).toContain("Result paragraph 0");
    expect(displayed).toContain("Accept this result into the editor?");
    expect(displayed).toContain("Confirm");
    input("y"); await view;
    expect(h.editorWrites).toEqual([candidate]);
    expect(h.sent).toEqual([]);
  });

  it("blocks a rendered confirmation if other host content pushes its excerpt off screen", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, input } = h.renderer!;
    const view = shortcut(h, "ctrl+\\")(h.context);
    await flushPromises(); tui.renderNow();
    const screen = () => (tui.mode === "fullscreen" ? tui.getScreenLines() : tui.captureRenderState().previousLines.slice(-40)).join("\n");
    const extra = { render: () => Array<string>(37).fill("Host content"), invalidate() {} };
    tui.addChild(extra);
    input("a"); tui.renderNow();
    expect(h.widgetLines(100).join("\n")).toContain("Accept this result into the editor?");
    expect(screen()).not.toContain("Refined prompt");
    input("y"); tui.renderNow();
    expect(h.editorWrites).toEqual([]);
    tui.removeChild(extra);
    input("a"); tui.renderNow();
    expect(screen()).toContain("Refined prompt");
    input("y"); await view;
    expect(h.editorWrites).toEqual(["Refined prompt"]);
  });

  it("does not confirm when clipped and cleans up on session shutdown", async () => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, terminal, input } = h.renderer!;
    const editor = tui.getFocusedComponent();
    const view = shortcut(h, "ctrl+\\")(h.context);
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
