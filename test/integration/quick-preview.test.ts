import { stripVTControlCharacters } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { extensionHarnessEnvironment, refinement, shortcut, type Harness } from "../support/extension-harness.js";
import { flushPromises } from "../support/helpers.js";

const { makeHarness } = extensionHarnessEnvironment();
const open = (h: Harness) => shortcut(h, "ctrl+\\")(h.context);
const screen = (h: Harness) => stripVTControlCharacters(h.panelLines(100).join("\n"));

describe("quick preview transactions", () => {
  it.each(["regular", "fullscreen"] as const)("blocks an unreadable confirmation in the native %s overlay", async mode => {
    const h = await makeHarness({ renderer: { mode, theme: "dark" } });
    h.holdPanel();
    const { tui, terminal, input } = h.renderer!;
    const view = open(h);
    await vi.waitFor(() => expect(tui.hasOverlay()).toBe(true));
    await flushPromises();
    tui.renderNow();
    const owner = tui.getFocusedComponent();
    h.setEditorText("Changed draft");
    Object.assign(terminal, { columns: 14, rows: 6 });
    input("a"); tui.renderNow();
    expect(tui.getFocusedComponent()).toBe(owner);
    input("y"); tui.renderNow();
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
    Object.assign(terminal, { columns: 100, rows: 40 });
    tui.renderNow(); input("a"); tui.renderNow();
    expect(screen(h)).toContain("Replace editor?");
    expect(screen(h)).toContain("y Replace");
    input("y"); await view;
    expect(h.editorWrites).toEqual(["Refined prompt"]);
    expect(h.sent).toEqual([]);
  });
  it("keeps the changed editor by default and rechecks it before replacing or clearing", async () => {
    const h = await makeHarness();
    h.holdPanel();
    const view = open(h);
    await flushPromises();
    expect(screen(h)).toContain("Ready");
    h.setEditorText("Uncaptured B");
    h.panelInput("a");
    expect(screen(h)).toContain("Replace editor?");
    h.panelInput("\r");
    expect(h.getEditor()).toBe("Uncaptured B");
    expect(screen(h)).toContain("y Replace");
    h.panelInput("\x1b");
    expect(screen(h)).toContain("a Accept");
    h.panelInput("a");
    h.setEditorText("Newer C");
    h.panelInput("y");
    expect(h.editorWrites).toEqual([]);
    h.panelInput("n"); expect(screen(h)).toContain("unsaved text");
    h.panelInput("\x1b"); expect(h.getEditor()).toBe("Newer C");
    h.panelInput("n"); expect(screen(h)).toContain("unsaved text"); h.panelInput("y"); await view;
    expect(h.getEditor()).toBe("");
    h.setEditorText("Newer C"); const recovered = open(h);
    expect(screen(h)).toContain("Unsent"); expect(screen(h)).toContain("Newer C");
    expect(h.complete).toHaveBeenCalledTimes(1);
    h.panelInput("n"); screen(h); h.panelInput("y"); await recovered;
    expect(h.getEditor()).toBe(""); expect(h.sent).toEqual([]);
  });

  it("accepts the entire multiline result while only its first page is visible", async () => {
    const h = await makeHarness();
    const candidate = Array.from({length: 100}, (_, i) => `Line ${i} 中文 🧑‍💻`).join("\n");
    h.complete.mockResolvedValueOnce(refinement(candidate));
    h.holdPanel();
    const view = open(h);
    await flushPromises();
    expect(screen(h)).toContain("Line 0");
    expect(screen(h)).not.toContain("Line 99");
    h.panelInput("a"); await view;
    expect(h.editorWrites).toEqual([candidate]);
    expect(h.sent).toEqual([]);
  });

  it.each([
    ["legacy CSI", "\x1b[1~", "\x1b[4~"],
    ["cursor CSI", "\x1b[H", "\x1b[F"],
  ])("routes %s Home/End to the compact and expanded reader", async (_encoding, home, end) => {
    const h = await makeHarness();
    const lines = Array.from({ length: 80 }, (_, i) => `Paragraph ${i}.`);
    h.complete.mockResolvedValueOnce(refinement(lines.join("\n")));
    h.holdPanel();
    const view = open(h);
    await flushPromises();
    for (const expanded of [false, true]) {
      if (expanded) h.panelInput("v");
      expect(screen(h)).toContain("Paragraph 0.");
      expect(screen(h)).not.toContain("Paragraph 79.");
      h.panelInput(end);
      expect(screen(h)).toContain("Paragraph 79.");
      h.panelInput(home);
      expect(screen(h)).toContain("Paragraph 0.");
    }
    h.panelInput("\x1c"); await view;
    expect(h.complete).toHaveBeenCalledTimes(1);
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it("retains the replaced text for restore and ignores repeated Enter in Ready", async () => {
    const h = await makeHarness();
    h.holdPanel();
    const view = open(h);
    await flushPromises();
    expect(screen(h)).toContain("Ready");
    h.panelInput("\r"); h.panelInput("\r");
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
    h.setEditorText("Other text");
    h.panelInput("a"); expect(screen(h)).toContain("Replace editor?"); h.panelInput("y"); await view;
    expect(h.getEditor()).toBe("Refined prompt");
    await h.command("restore", h.context);
    expect(h.getEditor()).toBe("Other text"); expect(h.sent).toEqual([]);
  });

  it("keeps uncaptured text when the protected copy exceeds the draft limit", async () => {
    const h = await makeHarness({config:{maxDraftChars:100}});
    h.holdPanel(); const view = open(h); await flushPromises();
    h.setEditorText("B".repeat(101));
    h.panelInput("n"); expect(screen(h)).toContain("unsaved text"); h.panelInput("y");
    expect(h.getEditor()).toBe("B".repeat(101));
    expect(h.notifications.at(-1)).toContain("Could not protect");
    expect(h.complete).toHaveBeenCalledTimes(1);
    h.panelInput("q"); await view;
  });

  it("stops only the selected request and retries its frozen input after the editor changes", async () => {
    const h = await makeHarness();
    h.complete.mockImplementation(() => new Promise(() => {}));
    h.holdPanel(); const a = open(h); await flushPromises();
    h.panelInput("\x1c"); await a;
    h.setEditorText("B"); const b = open(h); await flushPromises();
    const [first, second] = h.complete.mock.calls;
    expect(screen(h)).toContain("Esc Cancel");
    h.panelInput("?"); expect(screen(h)).toContain("Hide · keep running");
    h.panelInput("\x1b");
    expect(second![2].signal.aborted).toBe(false);
    h.panelInput("\x1b"); await b;
    expect(first![2].signal.aborted).toBe(false);
    expect(second![2].signal.aborted).toBe(true);
    const retry = open(h);
    expect(screen(h)).toContain("Cancelled");
    h.setEditorText("C"); h.panelInput("r"); h.panelInput("r"); await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(3);
    expect(h.complete.mock.calls[2]![1]).toEqual({ ...second![1],
      messages: [{ ...second![1].messages[0], timestamp: expect.any(Number) }] });
    expect(screen(h)).toMatch(/Refine · [\u2801-\u28ff] Refining/);
    expect(screen(h)).toContain("Optimizing your prompt…");
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
    h.panelInput("\x1b"); await retry;
  });

  it("opens model selection during a run and starts a separate comparison", async () => {
    const h = await makeHarness();
    const registry = h.context.modelRegistry;
    const firstModel = registry.getAvailable()[0]!;
    const alternate = { ...firstModel, id: "alternate", name: "Alternate model" };
    vi.mocked(registry.getAvailable).mockReturnValue([firstModel, alternate]);
    vi.mocked(registry.find).mockImplementation((provider, id) =>
      [firstModel, alternate].find(model => model.provider === provider && model.id === id));
    h.complete.mockImplementation(() => new Promise(() => {}));
    h.holdPanel();
    const view = open(h);
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledOnce());

    h.panelInput("m");
    expect(screen(h)).toContain("Run original with another model");
    expect(h.complete).toHaveBeenCalledOnce();
    for (const key of "alternate") h.panelInput(key);
    h.panelInput("\r");
    await vi.waitFor(() => expect(screen(h)).toMatch(/Refining.*alternate ·/));
    expect(h.complete).toHaveBeenCalledTimes(2);
    const [first, comparison] = h.complete.mock.calls;
    expect(comparison![0]).toBe(alternate);
    expect(comparison![1].messages[0].content).toEqual(first![1].messages[0].content);
    expect(first![2].signal.aborted).toBe(false);
    h.panelInput("\x1c"); await view;
  });

  it("shows the selected run's thinking level while the same model runs at two levels", async () => {
    const h = await makeHarness({ reasoning: true, thinkingLevel: "low" });
    const finishes: Array<(result: ReturnType<typeof refinement>) => void> = [];
    h.complete.mockImplementation(() => new Promise(resolve => { finishes.push(resolve); }));
    h.holdPanel();
    const view = open(h);
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledTimes(1));
    h.panelInput("w");
    h.panelInput("m");
    await vi.waitFor(() => expect(screen(h)).toContain("Thinking level: low"));
    h.panelInput("\x1b[Z");
    h.panelInput("\x1b[Z");
    expect(screen(h)).toContain("Thinking level: high");
    h.panelInput("\r");
    await vi.waitFor(() => expect(screen(h)).not.toContain("Run original with another model"));
    expect(h.complete).toHaveBeenCalledTimes(2);

    h.context.thinkingLevel = "medium";
    h.panelInput("\x1b");
    expect(screen(h)).toMatch(/Refining · 1\/2 +fake-chat · low · \d+s/);
    h.panelInput("\x1b[C");
    expect(screen(h)).toMatch(/Refining · 2\/2 +fake-chat · high · \d+s/);

    finishes[0]!(refinement("Low result"));
    finishes[1]!(refinement("High result"));
    await vi.waitFor(() => expect(screen(h)).toMatch(/Ready · 2\/2 +fake-chat · high · \d+s/));
    expect(screen(h)).toContain("High result");
    h.panelInput("\x1b[D");
    await vi.waitFor(() => expect(screen(h)).toMatch(/Ready · 1\/2 +fake-chat · low · \d+s/));
    expect(screen(h)).toContain("Low result");
    expect(h.customCalls()).toBe(1);
    h.panelInput("q");
    await view;
  });

  it("does not retry a frozen revision that exceeds the current draft limit", async () => {
    const h = await makeHarness({ config: { maxDraftChars: 100 } });
    h.holdPanel();
    const view = open(h);
    await flushPromises();
    h.complete.mockResolvedValueOnce(refinement(""));
    h.panelInput("f");
    h.panelInput("Revise this prompt to use the shorter version.");
    h.panelInput("\x13");
    await flushPromises();
    expect(screen(h)).toContain("Failed");
    expect(h.complete).toHaveBeenCalledTimes(2);

    h.panelInput("w");
    h.panelInput("\x1b[D");
    h.panelInput("\x1b[A");
    h.panelInput("\x1b[A");
    h.panelInput("\r");
    expect(screen(h)).toContain("Draft character limit");
    h.panelInput("\x15");
    h.panelInput("16");
    h.panelInput("\x13");
    await vi.waitFor(() => expect(screen(h)).toContain("Settings saved"));
    h.panelInput("\x1b");

    h.panelInput("r");
    await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(2);
    expect(h.notifications.at(-1)).toContain("too-long");
    expect(screen(h)).toContain("Failed");
    expect(h.getEditor()).toBe("Draft A");
    expect(h.sent).toEqual([]);
    h.panelInput("\x1b");
    await view;
  });

  it("keeps revision text through Preferences but discards unsubmitted edits on Esc", async () => {
    const h = await makeHarness(); h.holdPanel();
    let view = open(h);
    await flushPromises();
    h.panelInput("v"); expect(screen(h)).toContain("v Back");
    h.panelInput("f");
    h.panelInput("afmvw"); h.panelInput("\r"); h.panelInput("second");
    h.panelInput("\x1bp"); await flushPromises(); expect(screen(h)).toContain("Preferences");
    h.panelInput("\x1b"); expect(screen(h)).toContain("afmvw");
    h.panelInput("\x1b"); expect(screen(h)).toContain("v Back");
    h.panelInput("f");
    expect(screen(h)).not.toContain("second");
    h.panelInput("A fresh revision");
    h.complete.mockResolvedValueOnce(refinement("Revised candidate"));
    h.panelInput("\x13"); h.panelInput("\x13"); await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(2);
    expect(screen(h)).toContain("Revised candidate");
    expect(screen(h)).toContain("2/2");
    h.panelInput("\x1b[D"); expect(screen(h)).toContain("Refined prompt");
    h.panelInput("w"); expect(screen(h)).toContain("Usage");
    h.panelInput("\x1b"); expect(screen(h)).toContain("v Back");
    h.panelInput("a"); await view;
    expect(h.getEditor()).toBe("Refined prompt"); expect(h.sent).toEqual([]);
    view = open(h); expect(screen(h)).toContain("1/2"); h.panelInput("q"); await view;
  });

  it.each([false, true])("keeps a pending revision read-only in the same reader (expanded=%s)", async expanded => {
    const h = await makeHarness();
    h.complete.mockResolvedValueOnce(refinement("Previous first\nPrevious second\nPrevious third"));
    h.holdPanel();
    const view = open(h);
    await flushPromises();
    if (expanded) h.panelInput("v");
    const height = h.panelLines(100).length;
    let finish!: (result: ReturnType<typeof refinement>) => void;
    h.complete.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    h.panelInput("f");
    h.panelInput("Another pass");
    h.panelInput("\x13");
    await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(2);
    h.setEditorText("New editor text");
    const pending = screen(h);
    expect(pending).toMatch(/Refine · [\u2801-\u28ff] Revising · 2\/2/);
    expect(pending).toContain("Editor changed");
    expect(pending).toContain("Previous third");
    expect(pending).toContain("Esc Cancel revision");
    expect(pending).not.toMatch(/a Accept|f Revise/);
    expect(h.panelLines(100)).toHaveLength(height);
    h.panelInput("?"); expect(screen(h)).toContain("m Model");
    h.panelInput("\x1b");
    h.panelInput("m"); expect(screen(h)).toContain("Run original with another model");
    h.panelInput("\x1b");
    await vi.waitFor(() => expect(screen(h)).toContain("Esc Cancel revision"));
    expect(h.complete.mock.calls[1]![2].signal.aborted).toBe(false);
    h.panelInput("a"); h.panelInput("y"); h.panelInput("f");
    expect(screen(h)).toMatch(/Refine · [\u2801-\u28ff] Revising · 2\/2/);
    expect(h.getEditor()).toBe("New editor text");
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);

    h.panelInput("\x1b[D");
    expect(screen(h)).toContain("Refine · Ready · 1/2");
    h.panelInput("\x1b[C");
    expect(screen(h)).toMatch(/Refine · [\u2801-\u28ff] Revising · 2\/2/);
    finish(refinement("Revised candidate"));
    await flushPromises();
    const ready = screen(h);
    expect(ready).toContain("Refine · Ready · 2/2");
    expect(ready).toContain("Revised candidate");
    expect(ready).not.toContain("Previous third");
    expect(ready).toContain(expanded ? "v Back" : "v Expand");
    expect(h.panelLines(100)).toHaveLength(height);
    if (expanded) { h.panelInput("\x1b"); expect(screen(h)).toContain("v Expand"); }
    h.panelInput("\x1b"); await view;
    expect(h.complete).toHaveBeenCalledTimes(2);
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it.each([false, true])("cancels only the revision and returns to its source (expanded=%s)", async expanded => {
    const h = await makeHarness();
    h.holdPanel();
    const view = open(h);
    await flushPromises();
    if (expanded) h.panelInput("v");
    let finish!: (result: ReturnType<typeof refinement>) => void;
    h.complete.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    h.panelInput("f"); h.panelInput("Another pass"); h.panelInput("\x13");
    await flushPromises();
    const signal = h.complete.mock.calls[1]![2].signal;
    expect(screen(h)).toContain("Esc Cancel revision");
    h.panelInput("\x1b");
    expect(signal.aborted).toBe(true);
    expect(screen(h)).toContain("Refine · Ready");
    expect(screen(h)).toContain(expanded ? "v Back" : "v Expand");
    expect(screen(h)).toContain("Refined prompt");
    finish(refinement("Late revision"));
    await flushPromises();
    expect(screen(h)).not.toContain("Late revision");
    h.panelInput("a"); await view;
    expect(h.editorWrites).toEqual(["Refined prompt"]);
    expect(h.sent).toEqual([]);
  });

  it("drops an open confirmation at the committed round boundary and recaptures the exact same draft", async () => {
    const h = await makeHarness(); h.holdPanel();
    let view = open(h); await flushPromises(); expect(screen(h)).toContain("Ready");
    h.setEditorText("B"); h.panelInput("a");
    expect(screen(h)).toContain("Replace editor?");
    h.handlers.get("message_start")?.[0]?.({message: {role:"user",content:"A"}}, h.context);
    h.panelInput("y"); await view; expect(h.editorWrites).toEqual([]);
    h.setEditorText("Draft A"); view = open(h); await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(2);
    expect(screen(h)).toContain("Ready");
    h.panelInput("a"); await view;
  });

  it("keeps unrelated results unread and never reopens for late output", async () => {
    const h = await makeHarness();
    let finish!: (v: ReturnType<typeof refinement>) => void;
    h.complete.mockImplementationOnce(() => new Promise(resolve => {finish = resolve;}));
    h.holdPanel(); const a = open(h);
    await flushPromises(); h.panelInput("\x1c"); await a;
    h.setEditorText("New B"); const b = open(h); await flushPromises();
    expect(screen(h)).toContain("Ready");
    finish(refinement("Late A")); await flushPromises();
    expect(screen(h)).not.toContain("Late A");
    h.panelInput("q"); await b;
    expect(h.widgetLines().join("")).toContain("1 new");
    expect(h.editorWrites).toEqual([]);
    expect(h.customCalls()).toBe(2);
  });

  it.each(["session_before_tree","session_before_fork","session_before_switch","session_shutdown"])(
    "disposes the focused quick view on %s", async event => {
      const h = await makeHarness(); h.holdPanel();
      let finish!: (v: ReturnType<typeof refinement>) => void;
      h.complete.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
      const view = open(h); await flushPromises();
      await h.handlers.get(event)?.[0]?.({}, h.context);
      await view; finish(refinement("Old session")); await flushPromises();
      expect(h.editorWrites).toEqual([]); expect(h.widgetLines()).toEqual([]);
      expect(h.customCalls()).toBe(1); expect(h.sent).toEqual([]);
    });
});
