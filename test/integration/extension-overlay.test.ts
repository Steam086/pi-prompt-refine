import { Text, visibleWidth } from "@earendil-works/pi-tui";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { RefineHistory } from "../../src/history.js";
import { workspaceHeight } from "../../src/workspace-overlay.js";
import { extensionHarnessEnvironment, refinement, trigger } from "../support/extension-harness.js";
import { flushPromises } from "../support/helpers.js";
import { getThemeByName } from "../support/pi-theme.js";

const { makeHarness } = extensionHarnessEnvironment();

describe("native overlay workspace", () => {
  it("uses the same overlay shell for Refine and model selection without stacking", async () => {
    const h = await makeHarness(); h.holdPanel();
    const view = h.command("view", h.context);
    const expected = { overlay: true, overlayOptions: { anchor: "center", width: "96%", maxHeight: "75%", margin: 0 } };
    expect(h.customOptions).toEqual([expected]);
    const initial = h.panelLines();
    h.panelInput("m");
    expect(h.panelLines().join("\n")).toContain("Optimizer model");
    expect(h.customCalls()).toBe(1);
    expect(h.panelLines()).toHaveLength(initial.length);
    expect(h.panelLines()[0]).toBe(initial[0]);
    h.panelInput("\x1b");
    await vi.waitFor(() => expect(h.panelLines().join("\n")).not.toContain("Optimizer model"));
    expect(h.customOptions).toEqual([expected]);
    h.panelInput("q"); await view;
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it("browses pages with left and right without cloning the session journal", async () => {
    const h = await makeHarness();
    await trigger(h);
    h.holdPanel();
    const view = h.command("view", h.context);
    const list = vi.spyOn(RefineHistory.prototype, "list");
    for (const arrow of ["\x1b[C", "\x1b[D"]) {
      for (let step = 0; step < 4; step++) {
        h.panelInput(arrow);
        expect(h.panelLines(100).length).toBeGreaterThan(0);
      }
    }
    expect(list).not.toHaveBeenCalled();
    h.panelInput("q");
    await view;
  });

  it.each([["regular", "dark"], ["fullscreen", "light"]] as const)("closes top-level tabs but returns from subpages (%s, %s)", async (mode, theme) => {
    const h = await makeHarness({ renderer: { mode, theme } });
    await trigger(h);
    h.holdPanel();
    const { tui, input } = h.renderer!;
    const text = () => stripVTControlCharacters(h.panelLines(100).join("\n"));

    for (const page of ["History", "Settings", "Prompts"] as const) {
      const view = h.command(page === "History" ? "usage" : "", h.context);
      try {
        await vi.waitFor(() => expect(tui.hasOverlay()).toBe(true));
        if (page === "History") {
          expect(text()).toMatch(/^│ +Refine +Prompts +Settings +│$/m);
          for (const [key, title] of [["\r", "Prompt details"], ["u", "Usage"], ["b", "History storage"], ["?", "Available actions"]] as const) {
            input(key);
            expect(text()).toContain(title);
            input("\x1b");
            expect(tui.hasOverlay()).toBe(true);
            expect(text()).toMatch(/^│ +Refine +Prompts +Settings +│$/m);
          }
        } else if (page === "Settings") {
          input("\x1b[D");
          input("\x1b[A"); // Project context master switch.
          for (let i = 0; i < 5; i++) input("\x1b[B"); // History messages.
          input("\r");
          expect(text()).toContain("Esc Cancel");
          input("\x1b");
          expect(tui.hasOverlay()).toBe(true);
          expect(text()).toContain("Ctrl+S Save");
        } else {
          expect(text()).toContain("Refine");
        }
        expect(text()).toContain("Esc Close");
        input("\x1b");
        expect(tui.hasOverlay()).toBe(false);
      } finally {
        if (tui.hasOverlay()) await h.handlers.get("session_shutdown")?.[0]?.({ type: "session_shutdown" }, h.context);
        await view;
      }
    }
    expect(h.complete).toHaveBeenCalledOnce();
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it("returns from a new draft to empty Prompts before Esc closes the workspace", async () => {
    const h = await makeHarness({ renderer: { mode: "regular", theme: "dark" } });
    const { tui, input } = h.renderer!;
    h.holdPanel();
    const view = h.command("", h.context);
    await vi.waitFor(() => expect(tui.hasOverlay()).toBe(true));
    const before = h.panelLines();
    expect(before.join("\n")).toContain("No current prompts.");
    input("n");
    expect(h.panelLines().join("\n")).toContain("Edit original prompt");
    input("\x1b");
    expect(tui.hasOverlay()).toBe(true);
    expect(h.panelLines()).toEqual(before);
    input("\x1b");
    expect(tui.hasOverlay()).toBe(false);
    await view;
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it("restores the selected prompt and scrolled list after cancelling a new draft", async () => {
    const h = await makeHarness();
    h.resize(16); h.holdPanel();
    const view = h.command("", h.context);
    const list = () => stripVTControlCharacters(h.panelLines(80).join("\n"));
    for (let i = 1; i <= 12; i++) {
      const draft = i === 4 ? `Draft 4\n${Array.from({ length: 20 }, (_, n) => `Line ${n + 1}`).join("\n")}` : `Draft ${i}`;
      h.panelInput("n"); h.panelInput(`\x1b[200~${draft}\x1b[201~`); h.panelInput("\x13");
    }
    expect(list()).toContain("Draft 12");
    for (let i = 0; i < 8; i++) { h.panelInput("\x1b[B"); list(); }
    const before = list();
    expect(before).toMatch(/› ○ Unsent · Draft 4\b/);
    expect(before).not.toContain("Draft 12");
    h.panelInput("n"); h.panelInput("\x1b");
    expect(list()).toBe(before);

    h.panelInput("o");
    const summary = () => stripVTControlCharacters(h.panelLines(60).join("\n"));
    const firstPage = summary();
    h.panelInput("\x1b[6~");
    const scrolled = summary();
    expect(scrolled).not.toBe(firstPage);
    h.panelInput("n"); h.panelInput("\x1b");
    expect(summary()).toBe(scrolled);
    h.panelInput("\x1b"); await view;
    expect(h.complete).not.toHaveBeenCalled();
  });

  it.each(["max", "compact"] as const)("keeps the reading width and position in the native copy view (%s)", async (workspaceSize) => {
    const h = await makeHarness({ config: { workspaceSize }, renderer: { mode: "regular", theme: "dark" } });
    await trigger(h);
    const lines = Array.from({ length: 70 }, (_, i) => `Candidate B line ${i} 中文😀`);
    h.complete.mockResolvedValueOnce(refinement(lines.join("\n")));
    h.holdPanel();
    const view = h.command("view", h.context);
    const { tui, input } = h.renderer!;
    const readScreen = () => {
      if (tui.mode !== "regular") throw new Error("Expected the regular renderer");
      tui.renderNow();
      const { previousLines, previousViewportTop, previousHeight } = tui.captureRenderState();
      return previousLines.slice(previousViewportTop, previousViewportTop + previousHeight).map(stripVTControlCharacters);
    };
    try {
      await vi.waitFor(() => expect(tui.hasOverlay()).toBe(true));
      input("g");
      await vi.waitFor(() => expect(readScreen().join("\n")).toContain("2 runs"));
      input("\x1b[A"); input("\r");
      await vi.waitFor(() => expect(readScreen().join("\n")).toContain(lines[0]));
      input("c");
      expect(readScreen().join("\n")).toContain("Compare results");
      expect(readScreen().join("\n")).toContain("a/s #2 to editor");
      input("\x1b[6~");
      const compared = readScreen().filter(line => /Candidate B line \d/.test(line));
      expect(compared.length).toBeGreaterThan(2);
      input("v");
      const copied = readScreen();
      const expectedWidth = workspaceSize === "compact" ? 80 : 96;
      expect(copied.some(line => line.includes(`╭${"─".repeat(expectedWidth - 2)}╮`))).toBe(true);
      const single = copied.filter(line => /Candidate B line \d/.test(line));
      expect(single.map(line => line.trim())).toEqual(compared.map(line => /Candidate B line \d+ 中文😀/.exec(line)?.[0]));
      expect(single.every(line => /^\s*Candidate B line \d+ 中文😀\s*$/.test(line))).toBe(true);
      input("\x1b");
      expect(readScreen().filter(line => /Candidate B line \d/.test(line))).toEqual(compared);
      input("\x1b");
      expect(readScreen().join("\n")).toContain("Prompt details");
      expect(h.editorWrites).toEqual([]);
      expect(h.sent).toEqual([]);
    } finally {
      await h.handlers.get("session_shutdown")?.[0]?.({ type: "session_shutdown" }, h.context);
      await view;
    }
  });

  it.each(["regular", "fullscreen"] as const)("leaves the host footer in the background (%s)", async (mode) => {
    const h = await makeHarness({ renderer: { mode, theme: "dark" } });
    const { tui, terminal, input } = h.renderer!;
    const footer = ["Pi working directory", "Pi model and usage", "Pi extension status"];
    tui.addChild(new Text("Pi conversation\n".repeat(48), 0, 0));
    tui.addChild(new Text(footer.join("\n"), 0, 0));
    function screen() {
      tui.renderNow();
      if (tui.mode === "fullscreen") return tui.getScreenLines().map(stripVTControlCharacters);
      const { previousLines, previousViewportTop, previousHeight } = tui.captureRenderState();
      return previousLines.slice(previousViewportTop, previousViewportTop + previousHeight).map(stripVTControlCharacters);
    }
    Object.assign(terminal, { columns: 80, rows: 24 });
    expect(screen().slice(-3).map((line) => line.trimEnd())).toEqual(footer);
    h.holdPanel();
    const view = h.command("view", h.context);
    try {
      await vi.waitFor(() => expect(tui.hasOverlay()).toBe(true));
      expect(screen().slice(-3).map((line) => line.trimEnd())).toEqual(footer);
      Object.assign(terminal, { columns: 40, rows: 12 });
      const compact = screen();
      expect(compact.slice(-2).map((line) => line.trimEnd())).toEqual(footer.slice(1));
      expect(compact.join("\n")).not.toContain(footer[0]); // The centered overlay, not setFooter, covers this line.
      expect(h.context.ui.setFooter).not.toHaveBeenCalled();
      input("q");
      expect(tui.hasOverlay()).toBe(false);
      await view;
      expect(screen().slice(-3).map((line) => line.trimEnd())).toEqual(footer);
      expect(h.context.ui.setFooter).not.toHaveBeenCalled();
    } finally {
      await h.handlers.get("session_shutdown")?.[0]?.({ type: "session_shutdown" }, h.context);
      await view;
    }
  });

  describe.each(["regular", "fullscreen"] as const)("model transitions with the native %s renderer", (mode) => {
    it.each(["dark", "light"] as const)("keeps one overlay across open, cancel, resize and confirm (%s)", async (themeName) => {
      for (const origin of ["main", "settings", "original", "usage"] as const) {
        const h = await makeHarness({ renderer: { mode, theme: themeName }, reasoning: true,
          configureModel: origin === "original" || origin === "usage" });
        const original = h.context.modelRegistry.getAvailable()[0]!;
        const others = Array.from({ length: 24 }, (_, index) => ({ ...original,
          id: `other-model-${index}`, name: `Other ${index} 中文😀\x1b[31m` }));
        const models = [original, ...others];
        vi.mocked(h.context.modelRegistry.getAvailable).mockReturnValue(models);
        vi.mocked(h.context.modelRegistry.find).mockImplementation((provider, id) =>
          models.find((model) => model.provider === provider && model.id === id));
        if (origin === "original" || origin === "usage") await trigger(h);
        h.holdPanel();
        const view = h.command(origin === "usage" ? "history" : origin === "original" ? "" : "view", h.context);
        const r = h.renderer!;
        // Use an I/O turn, not just Promise microtasks: Pi redraws on nextTick
        // before an awaited custom() can mount a replacement overlay.
        const input = async (...keys: string[]) => {
          await new Promise<void>((resolve) => setImmediate(() => { keys.forEach(r.input); resolve(); }));
          await new Promise<void>((resolve) => setImmediate(resolve));
          r.tui.renderNow();
        };
        try {
          await vi.waitFor(() => expect(r.tui.hasOverlay()).toBe(true));
          if (origin === "settings") { await input("\x1b[D", " ", "\t"); }
          const before = await readFile(join(h.agentDir, "prompt-refine.json"), "utf8");
          const requests = h.complete.mock.calls.length;
          const focusOwner = r.tui.getFocusedComponent();
          r.tui.overlayFrames.length = 0;
          const open = origin === "settings" ? "\r" : "m";
          await input(open);
          const title = origin === "original" || origin === "usage" ? "Run original with another model" : "Optimizer model";
          const theme = getThemeByName(themeName)!;
          expect(h.panelLines(98).join("\n")).toContain(theme.fg("text", theme.bold(title)));
          expect(h.customCalls()).toBe(1);
          expect(r.tui.getFocusedComponent()).toBe(focusOwner);
          await input(...Array.from({ length: 12 }, () => "\x1b[B"));
          expect(h.panelLines(98).join("\n")).toContain("13/25");
          await input("\x1b[Z", "q"); // Thinking/search must not reach the retained workspace.
          expect(h.panelLines(98).join("\n")).toContain("No matching models");
          for (const [columns, rows] of [[28, 12], [160, 60], [100, 40]] as const) {
            Object.assign(r.terminal, { columns, rows });
            r.tui.renderNow();
            const width = Math.floor(columns * 0.96);
            const lines = h.panelLines(width);
            expect(lines).toHaveLength(workspaceHeight(rows));
            expect(lines.every((line) => visibleWidth(line) <= width)).toBe(true);
            expect(lines.join("\n")).not.toContain("\x1b[31m");
          }
          const redraws = r.tui.fullRedraws;
          r.writes.length = 0;
          await input("\x1b");
          expect(h.panelLines(98).join("\n")).not.toContain(title);
          expect(h.complete).toHaveBeenCalledTimes(requests);
          expect(await readFile(join(h.agentDir, "prompt-refine.json"), "utf8")).toBe(before);
          if (origin === "settings") expect(h.panelLines(98).join("\n")).toContain("Unsaved settings changes");
          if (origin === "usage") expect(h.panelLines(98).join("\n")).toContain(theme.fg("text", theme.bold("Refine")));
          await input(open);
          expect(h.panelLines(98).join("\n")).toContain(title);
          await input("\r", "\r"); // Confirm once; consume input while persistence is pending.
          await vi.waitFor(() => expect(h.panelLines(98).join("\n")).not.toContain(title));
          r.tui.renderNow();
          expect(h.customCalls()).toBe(1);
          expect(r.tui.overlayFrames.length).toBeGreaterThan(0);
          expect(r.tui.overlayFrames.every(Boolean)).toBe(true);
          expect(r.tui.getFocusedComponent()).toBe(focusOwner);
          expect(r.tui.fullRedraws).toBe(redraws);
          expect(r.writes.join("")).not.toMatch(/\x1b\[(?:2J|3J)/);
          expect(h.complete).toHaveBeenCalledTimes(requests + (origin === "original" || origin === "usage" ? 1 : 0));
          expect(h.editorWrites).toEqual([]);
          expect(h.sent).toEqual([]);
          if (origin === "settings") {
            expect(h.panelLines(98).join("\n")).toContain("Unsaved settings changes");
            const saved = JSON.parse(await readFile(join(h.agentDir, "prompt-refine.json"), "utf8"));
            expect(saved.projectContext.instructionsEnabled).toBe(false);
          }
        } finally {
          await h.handlers.get("session_shutdown")?.[0]?.({ type: "session_shutdown" }, h.context);
          await view;
          r.tui.stop();
        }
      }
    });
  });

  it.each(["session_before_tree", "session_before_switch", "session_before_fork", "session_shutdown"])(
    "closes an embedded picker on %s without applying local edits or reopening", async (event) => {
      const h = await makeHarness({ configureModel: false, reasoning: true }); h.holdPanel();
      const before = await readFile(join(h.agentDir, "prompt-refine.json"), "utf8");
      const view = h.command("view", h.context);
      h.panelInput("m"); h.panelInput("\x1b[Z");
      expect(h.panelLines().join("\n")).toContain("Optimizer model");
      await h.handlers.get(event)?.[0]?.({ type: event }, h.context);
      await view;
      h.panelInput("\r"); h.panelInput("m");
      await flushPromises();
      expect(h.customCalls()).toBe(1);
      expect(await readFile(join(h.agentDir, "prompt-refine.json"), "utf8")).toBe(before);
      expect(h.complete).not.toHaveBeenCalled();
      expect(h.editorWrites).toEqual([]);
    });

  it("keeps Settings and its unsaved context when no models are available", async () => {
    const h = await makeHarness({ noAvailableModels: true }); h.holdPanel();
    const view = h.command("view", h.context);
    h.panelInput("\x1b[D"); h.panelInput(" "); h.panelInput("\t"); h.panelInput("\r");
    await flushPromises();
    expect(h.panelLines().join("\n")).toContain("Unsaved settings changes");
    expect(h.notifications.at(-1)).toContain("No authorized text-generation models");
    expect(h.customCalls()).toBe(1);
    h.panelInput("\x1b"); h.panelInput("y"); await view;
    expect(h.complete).not.toHaveBeenCalled();
  });

  it("restores an unsubmitted revision after leaving for the main session", async () => {
    const h = await makeHarness(); await trigger(h); h.holdPanel();
    const view = h.command("view", h.context);
    h.panelInput("f"); h.panelInput("Keep 中文😀 commands");
    h.panelInput("\x1b"); h.panelInput("q"); await view;
    const reopened = h.command("view", h.context); h.panelInput("f");
    expect(h.panelLines().join("\n")).toContain("Keep 中文😀 commands");
    expect(h.complete).toHaveBeenCalledOnce();
    h.panelInput("\x1b"); h.panelInput("q"); await reopened;
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });
});
