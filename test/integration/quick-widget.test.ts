import { Text } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { extensionHarnessEnvironment, refinement, shortcut } from "../support/extension-harness.js";
import { flushPromises } from "../support/helpers.js";

const { makeHarness } = extensionHarnessEnvironment();

describe.each(["regular", "fullscreen"] as const)("quick widget (%s)", mode => {
  it("keeps both reader sizes above the editor, centers child pages and confirmations, and restores focus", async () => {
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
    expect(tui.getFocusedComponent()).not.toBe(widget);
    expect(h.widgetLines(100)).toEqual([]);
    input("\x1b"); tui.renderNow();
    expect(tui.getFocusedComponent()).toBe(widget);
    expect(h.widgetLines(100)).toHaveLength(24);
    input("w"); tui.renderNow();
    expect(tui.getFocusedComponent()).not.toBe(widget);
    expect(h.widgetLines(100)).toEqual([]);
    input("\x1b"); tui.renderNow();
    expect(tui.getFocusedComponent()).toBe(widget);
    expect(h.widgetLines(100)).toHaveLength(24);
    input("a"); tui.renderNow();
    expect(tui.getFocusedComponent()).not.toBe(widget);
    expect(h.widgetLines(100)).toEqual([]);
    expect(h.editorWrites).toEqual([]);
    input("y"); await view;
    expect(h.editorWrites).toEqual(["Refined prompt"]);
    expect(tui.getFocusedComponent()).toBe(editor);
    expect(tui.hasOverlay()).toBe(false);
    expect(h.sent).toEqual([]);
  });

  it.each([false, true])("preserves another overlay through shutdown (modal=%s)", async modal => {
    const h = await makeHarness({ widgetHost: true, renderer: { mode, theme: "dark" } });
    const { tui, input } = h.renderer!;
    const editor = tui.getFocusedComponent();
    const view = shortcut(h, "ctrl+\\")(h.context);
    await flushPromises(); tui.renderNow();
    if (modal) { input("a"); tui.renderNow(); }
    const other = Object.assign(new Text("other", 0, 0), { focused: false, handleInput() {} });
    const overlay = tui.showOverlay(other);
    await h.handlers.get("session_shutdown")?.[0]?.({}, h.context);
    await view;
    expect(tui.getFocusedComponent()).toBe(other);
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
    const displayed = tui.getFocusedComponent()!.render(96).join("\n");
    expect(displayed).toContain("Result paragraph 0");
    expect(displayed).toContain("Accept this result into the editor?");
    expect(displayed).toContain("Confirm");
    input("y"); await view;
    expect(h.editorWrites).toEqual([candidate]);
    expect(h.sent).toEqual([]);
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
