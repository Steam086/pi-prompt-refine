import { visibleWidth } from "@earendil-works/pi-tui";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { stripVTControlCharacters as strip } from "node:util";
import { expect, it, vi } from "vitest";
import { extensionHarnessEnvironment, shortcut } from "../support/extension-harness.js";

const { makeHarness } = extensionHarnessEnvironment();
const esc = "\x1b", enter = "\r", tab = "\t", down = "\x1b[B", right = "\x1b[C", save = "\x13";

it.each([["fullscreen", "dark", true], ["regular", "light", true], ["fullscreen", "light", false]] as const)(
  "keeps Compact workspace bounds and Quick routing in %s mode (%s theme, dock: %s)", async (mode, theme, widgetHost) => {
    const h = await makeHarness({ renderer: { mode, theme }, widgetHost });
    const { tui, terminal, input } = h.renderer!;
    const resize = (columns: number, rows: number) => Object.assign(terminal, { columns, rows });
    resize(100, 30);
    const editor = tui.getFocusedComponent();
    const press = (...keys: string[]) => { keys.forEach(input); tui.renderNow(); };
    const screen = () => {
      tui.renderNow();
      if (tui.mode === "fullscreen") return tui.getScreenLines().map(strip);
      const { previousLines, previousViewportTop } = tui.captureRenderState();
      return previousLines.slice(previousViewportTop, previousViewportTop + terminal.rows).map(strip);
    };
    const waitFor = (text: string | RegExp) => vi.waitFor(() => {
      const plain = screen().join("\n");
      if (typeof text === "string") expect(plain).toContain(text);
      else expect(plain).toMatch(text);
    });
    const frame = () => {
      const lines = screen();
      const y = lines.findIndex(line => /╭─+╮/.test(line));
      expect(y, lines.join("\n")).toBeGreaterThanOrEqual(0);
      const edge = /╭─+╮/.exec(lines[y]!)!;
      const width = visibleWidth(edge[0]);
      const x = visibleWidth(lines[y]!.slice(0, edge.index));
      const bottom = lines.findIndex((line, i) => i > y && line.includes(`╰${"─".repeat(width - 2)}╯`));
      expect(bottom, lines.join("\n")).toBeGreaterThan(y);
      return { x, y, width, height: bottom - y + 1 };
    };
    const centered = (width: number, height: number) => ({
      x: Math.floor((terminal.columns - width) / 2), y: Math.floor((terminal.rows - height) / 2), width, height,
    });
    const savedSize = async () => JSON.parse(await readFile(join(h.agentDir, "prompt-refine.json"), "utf8")).workspaceSize;
    const open = () => shortcut(h, "ctrl+\\")(h.context);

    const settings = h.command("settings", h.context);
    await waitFor("Project instructions");
    expect(frame()).toEqual(centered(96, 22));
    press(tab, tab, down, " ");
    await waitFor(/› Workspace size +Compact/);
    expect(await savedSize()).toBe("max");
    press(save);
    await waitFor("Settings saved");
    expect(await savedSize()).toBe("compact");
    expect(frame()).toEqual(centered(96, 22));
    press(esc);
    await settings;

    h.setEditorText(" ");
    const workspace = open();
    await waitFor("No prompt to refine yet.");
    expect(frame()).toMatchObject({ width: widgetHost ? 100 : 96, height: 13 });
    press("w");
    await waitFor("No current prompts.");
    expect(frame()).toEqual(centered(80, 20));
    press(right, tab, enter);
    await waitFor("Saves only optimizer settings");
    expect(frame()).toEqual(centered(80, 20));
    resize(160, 45);
    expect(frame()).toEqual(centered(96, 28));
    press(esc);
    await waitFor(/› Default model/);
    expect(frame()).toEqual(centered(96, 28));
    resize(80, 24);
    expect(frame()).toEqual(centered(72, 16));
    press(esc);
    await waitFor("No prompt to refine yet.");
    press(esc);
    await workspace;
    expect(tui.getFocusedComponent()).toBe(editor);
    expect(h.complete).not.toHaveBeenCalled();

    resize(100, 30);
    const draft = "Check the cache · 检查缓存";
    h.setEditorText(draft);
    const request = open();
    await waitFor("w Workspace");
    const menu = frame();
    expect(menu).toMatchObject({ width: widgetHost ? 100 : 96, height: 13 });
    press("w");
    await waitFor(/Prompt list.*│.*Original prompt/);
    await waitFor(`│ ${draft}`);
    await waitFor("Enter Continue draft · Tab Read · n New draft · Esc Back to draft · ? Help");
    expect(frame()).toEqual(centered(80, 20));
    resize(48, 18);
    await waitFor(/› Check the cache .* · In Pi editor/);
    await waitFor("↵ Continue draft · Tab Read · Esc Back");
    press(tab);
    await waitFor("Original prompt");
    await waitFor("Tab Select");
    press(tab);
    resize(28, 12);
    await waitFor(/› Check[^\n]*… · Pi editor/);
    await waitFor("↵ Continue  Tab  Esc");
    resize(100, 30);
    press(enter);
    await waitFor("Enter Refine");
    expect(frame()).toEqual(menu);
    expect(h.complete).not.toHaveBeenCalled();
    press(enter);
    await waitFor("Refined prompt");
    const quick = frame();
    press("w");
    await waitFor(/Prompts +Settings/);
    await waitFor("Esc Back");
    expect(frame()).toEqual(centered(80, 20));
    press(esc);
    await waitFor("Refined prompt");
    expect(frame()).toEqual(quick);
    press(esc);
    await request;

    const reopened = open();
    await waitFor("Refined prompt");
    expect(frame()).toEqual(quick);
    press(esc);
    await reopened;
    expect(h.complete).toHaveBeenCalledOnce();
    expect(h.getEditor()).toBe(draft);
    expect(h.editorWrites).toEqual([]);
    expect(tui.getFocusedComponent()).toBe(editor);
  },
);
