import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { DEFAULT_SHORTCUTS } from "../../src/config.js";
import { extensionHarnessEnvironment, shortcut } from "../support/extension-harness.js";

const { makeHarness } = extensionHarnessEnvironment();
const left = "\x1b[D", esc = "\x1b", enter = "\r", main = "\x1c", save = "\x13";

it("opens Quick Empty before model setup, even with an Unsent task in Workspace", async () => {
  const h = await makeHarness({ configureModel: false, useDefaultShortcuts: true });
  h.setEditorText("  "); h.holdPanel();
  const view = shortcut(h, "ctrl+\\")(h.context);
  const frame = () => h.panelLines(100).join("\n");
  expect(frame()).toContain("No prompt to refine yet.");
  h.panelInput("w");
  expect(frame()).toContain("No current prompts.");
  expect(frame()).toContain("New draft");
  expect(frame()).not.toContain("Optimizer:");
  h.panelInput("\x1b[C");
  expect(frame()).toContain("Settings");
  h.panelInput(left);
  h.panelInput("n");
  expect(frame()).toContain("Edit original prompt");
  h.panelInput("First draft"); h.panelInput(save);
  expect(frame()).toContain("First draft");
  h.panelInput(enter);
  expect(h.notifications.at(-1)).toContain("/refine model");
  h.panelInput(esc); h.panelInput(esc);
  await view;
  const reopened = shortcut(h, "ctrl+\\")(h.context);
  expect(frame()).toContain("No prompt to refine yet.");
  h.panelInput("w");
  expect(frame()).toContain("First draft");
  h.panelInput(esc); h.panelInput(esc);
  await reopened;
  expect(h.complete).not.toHaveBeenCalled();
  expect(h.getEditor()).toBe("  ");
});

it("starts a rewrite from a Workspace draft only on explicit submission", async () => {
  const h = await makeHarness();
  h.setEditorText(""); h.holdPanel();
  const view = shortcut(h, "ctrl+\\")(h.context);
  const frame = () => h.panelLines(100).join("\n");
  h.panelInput("w");
  expect(frame()).toContain("No current prompts.");
  h.panelInput("n"); h.panelInput("Workspace draft"); h.panelInput(enter);
  h.panelInput("Second line");
  expect(frame()).toContain("Edit original prompt");
  h.panelInput(save);
  expect(frame()).toContain("Workspace draft");
  expect(h.complete).not.toHaveBeenCalled();
  h.panelInput(enter);
  await vi.waitFor(() => expect(frame()).toContain("Refined prompt"));
  expect(h.complete).toHaveBeenCalledOnce();
  expect(JSON.parse((h.complete.mock.calls[0] as any[])[1].messages[0].content[0].text).draft).toBe("Workspace draft\nSecond line");
  h.panelInput(esc); h.panelInput(esc); await view;
  expect(h.getEditor()).toBe("");
  expect(h.editorWrites).toEqual([]);
  expect(h.sent).toEqual([]);
});

it("warns without registering a configured Ctrl+I shortcut or rewriting the file", async () => {
  const h = await makeHarness({ useDefaultShortcuts: true, config: { shortcuts: { ...DEFAULT_SHORTCUTS, optimize: "ctrl+i", view: "alt+v" } } });
  expect([...h.shortcuts.keys()].sort()).toEqual(["alt+v", "ctrl+\\"]);
  expect(h.notifications).toContainEqual(expect.stringContaining("Ctrl+I conflicts with Tab"));
  const config = JSON.parse(await readFile(join(h.agentDir, "prompt-refine.json"), "utf8"));
  expect(config.shortcuts.optimize).toBe("ctrl+i");
});

it("edits Refine / Open without changing other bindings and drops the legacy Preferences key on save", async () => {
  const legacyConfig = { shortcuts: { ...DEFAULT_SHORTCUTS, view: "alt+v" as const }, preferencesKey: "ctrl+q" };
  const h = await makeHarness({ useDefaultShortcuts: true, configureModel: false, config: legacyConfig });
  h.setEditorText(""); h.holdPanel();
  const view = h.command("", h.context);
  const press = (...keys: string[]) => keys.forEach(h.panelInput);
  const frame = () => h.panelLines(110).join("\n");
  const file = join(h.agentDir, "prompt-refine.json");
  const before = await readFile(file, "utf8");
  const height = h.panelLines().length;
  press(left, "\t", "\t", enter);
  expect(frame()).toMatch(/› Refine \/ Open\s+Ctrl\+\\/);
  expect(frame()).toMatch(/View Refine\s+Alt\+V/);
  expect(frame()).toMatch(/Cancel refinement\s+Disabled/);
  expect(frame()).not.toMatch(/Preferences|Ctrl\+Q|Unbound/);
  expect(JSON.parse(before).preferencesKey).toBe("ctrl+q");
  expect(h.panelLines()).toHaveLength(height);
  press(enter, main);
  expect(frame()).toContain("Received Ctrl+\\");
  press("\x1b[105;5u", enter);
  expect(frame()).toContain("Ctrl+I conflicts with Tab");
  expect(frame()).not.toContain("Unsaved shortcut change");
  press("\t");
  expect(frame()).toContain("Tab is reserved by Pi");
  press("\x1bv");
  expect(frame()).toContain("Alt+V is bound to View Refine");
  press("\x1b[Z");
  expect(frame()).toContain("Shift+Tab is bound to Pi: app.thinking.cycle");
  press(save);
  expect(frame()).toContain("Ctrl+S is used to save in Refine.");
  press(esc, "d", "r");
  expect(frame()).not.toContain("Unsaved shortcut change");
  press(enter, "\x1br");
  expect(frame()).toMatch(/› Refine \/ Open\s+Alt\+R/);
  expect(frame()).toContain("Received Alt+R");
  press(enter, esc);
  expect(frame()).toContain("Discard unsaved shortcuts?");
  expect(await readFile(file, "utf8")).toBe(before);
  press("n", save);
  await vi.waitFor(() => expect(frame()).toContain("Saved. Run /reload to apply."));
  expect(frame()).toContain("Current until /reload: Ctrl+\\");
  expect(h.shortcuts.has("ctrl+q")).toBe(false);
  expect(h.shortcuts.has("alt+r")).toBe(false);
  expect(h.shortcuts.has("ctrl+\\")).toBe(true);
  const config = JSON.parse(await readFile(file, "utf8"));
  expect(config.shortcuts.optimize).toBe("alt+r");
  expect(config.shortcuts.view).toBe("alt+v");
  expect(config).not.toHaveProperty("preferencesKey");
  press(esc, esc);
  await view;

  const reopened = h.command("", h.context);
  press("?", "\x1b[6~");
  expect(frame()).toContain("Ctrl+\\ · Refine / Open");
  expect(frame()).not.toContain("Alt+R");
  press(esc, left, "\t", "\t", enter);
  expect(frame()).toContain("Saved. Run /reload to apply.");
  press(esc, esc);
  await reopened;

  await h.reload();
  expect([...h.shortcuts.keys()].sort()).toEqual(["alt+r", "alt+v"]);
  h.setEditorText("A new draft");
  expect(h.editorHintLines()).toEqual([]);
  h.setEditorText("");
  h.holdPanel();
  const reloaded = shortcut(h, "alt+r")(h.context);
  expect(frame()).toContain("No prompt to refine yet.");
  press("w", main, "?", "\x1b[6~");
  expect(frame()).toContain("Alt+R · Refine / Open");
  expect(frame()).toContain("Settings → Interface → Keyboard shortcuts");
  expect(frame()).not.toContain("Ctrl+Q");
  press(esc, "\x11");
  expect(frame()).toContain("No current prompts.");
  press("p");
  expect(frame()).toMatch(/selected · (?:This session|Future prompts in this session)/);
  press(esc, "\x1br");
  await reloaded;
  expect(h.complete).not.toHaveBeenCalled();
  expect(h.editorWrites).toEqual([]);
});

it("stages and saves every optional editor shortcut together, activating them only after reload", async () => {
  const h = await makeHarness({ useDefaultShortcuts: true });
  h.holdPanel();
  const frame = () => h.panelLines(110).join("\n");
  const press = (...keys: string[]) => keys.forEach(h.panelInput);
  const down = "\x1b[B";
  const view = h.command("settings", h.context);
  press("\t", "\t", enter);
  expect(frame()).toContain("› Refine / Open");
  const optional = [
    ["view", "View Refine", 1], ["selectModel", "Choose optimizer model", 2], ["cycleModel", "Cycle optimizer model", 3],
    ["restore", "Restore original draft", 4], ["dismiss", "Cancel refinement", 5],
  ] as const;
  const expected = { ...DEFAULT_SHORTCUTS };
  for (const [action, label, number] of optional) {
    press(down);
    expect(frame()).toMatch(new RegExp(`› ${label}\\s+Disabled`));
    press(enter);
    if (action === "view") {
      press(main);
      expect(frame()).toContain("Ctrl+\\ is bound to Refine / Open.");
      press("\x1b[Z");
      expect(frame()).toContain("Shift+Tab is bound to Pi: app.thinking.cycle");
    } else if (action === "selectModel") {
      press("\x1b1");
      expect(frame()).toContain("Alt+1 is bound to View Refine.");
    }
    press(`\x1b${number}`, enter);
    expect(frame()).toMatch(new RegExp(`› ${label}\\s+Alt\\+${number}`));
    expected[action] = `alt+${number}`;
  }
  press("d");
  expect(frame()).toMatch(/› Cancel refinement\s+Disabled/);
  press(enter, "\x1b5", enter, "r");
  expect(frame()).toMatch(/› Cancel refinement\s+Disabled/);
  press(enter, "\x1b5", enter, save);
  await vi.waitFor(() => expect(frame()).toContain("Saved. Run /reload to apply."));
  expect(frame()).toContain("Current until /reload: Disabled");
  expect([...h.shortcuts.keys()]).toEqual(["ctrl+\\"]);
  const persisted = JSON.parse(await readFile(join(h.agentDir, "prompt-refine.json"), "utf8"));
  expect(persisted.shortcuts).toEqual(expected);
  press(esc, esc);
  await view;

  await h.reload();
  expect([...h.shortcuts.keys()].sort()).toEqual(Object.values(expected).sort());
  expect(h.notifications).toEqual(["Ctrl+\\  Refine"]);
  expect(h.complete).not.toHaveBeenCalled();
  expect(h.editorWrites).toEqual([]);
});
