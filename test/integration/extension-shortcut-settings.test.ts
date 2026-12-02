import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { DEFAULT_SHORTCUTS } from "../../src/config.js";
import { extensionHarnessEnvironment, shortcut } from "../support/extension-harness.js";

const { makeHarness } = extensionHarnessEnvironment();
const left = "\x1b[D", esc = "\x1b", enter = "\r", main = "\x1c", save = "\x13";

it("opens an empty round without creating a draft, even before model setup", async () => {
  const h = await makeHarness({ configureModel: false, useDefaultShortcuts: true });
  h.setEditorText("  "); h.holdPanel();
  const view = shortcut(h, "ctrl+\\")(h.context);
  const frame = () => h.panelLines(100).join("\n");
  expect(frame()).toContain("No drafts to refine.");
  h.panelInput("w");
  expect(frame()).toContain("Optimizer: No model");
  h.panelInput("\x1b[C");
  expect(frame()).toContain("No records yet.");
  h.panelInput(left);
  h.panelInput("n");
  expect(frame()).toContain("Edit original prompt");
  h.panelInput("First draft"); h.panelInput(enter);
  expect(frame()).toContain("First draft");
  h.panelInput(enter);
  expect(h.notifications.at(-1)).toContain("/refine model");
  h.panelInput(esc);
  await view;
  const resumed = shortcut(h, "ctrl+\\")(h.context);
  expect(frame()).toContain("First draft");
  h.panelInput(esc);
  await resumed;
  expect(h.complete).not.toHaveBeenCalled();
  expect(h.getEditor()).toBe("  ");
});

it("warns without registering a configured Ctrl+I shortcut or rewriting the file", async () => {
  const h = await makeHarness({ useDefaultShortcuts: true, config: { shortcuts: { ...DEFAULT_SHORTCUTS, optimize: "ctrl+i", view: "alt+v" } } });
  expect([...h.shortcuts.keys()].sort()).toEqual(["alt+p", "alt+v", "ctrl+\\"]);
  expect(h.notifications).toContainEqual(expect.stringContaining("Ctrl+I conflicts with Tab"));
  const config = JSON.parse(await readFile(join(h.agentDir, "prompt-refine.json"), "utf8"));
  expect(config.shortcuts.optimize).toBe("ctrl+i");
});

it("records only the Refine shortcut and preserves advanced bindings across reload", async () => {
  const h = await makeHarness({ useDefaultShortcuts: true, configureModel: false, config: {
    shortcuts: { ...DEFAULT_SHORTCUTS, view: "alt+v" }, preferencesKey: "alt+j",
  } });
  h.setEditorText(""); h.holdPanel();
  const view = h.command("", h.context);
  const press = (...keys: string[]) => keys.forEach(h.panelInput);
  const frame = () => h.panelLines(110).join("\n");
  const file = join(h.agentDir, "prompt-refine.json");
  const before = await readFile(file, "utf8");
  const height = h.panelLines().length;
  press(left, "\t", "\t", enter);
  expect(frame()).toContain("› Refine / Open");
  expect(frame()).not.toMatch(/Unbound|View Refine|Preferences|Cancel refinement/);
  expect(h.panelLines()).toHaveLength(height);
  press(enter, main);
  expect(frame()).toContain("Received ctrl+\\");
  press("\x1b[105;5u", enter);
  expect(frame()).toContain("Ctrl+I conflicts with Tab");
  expect(frame()).not.toContain("Unsaved shortcut change");
  press("\t");
  expect(frame()).toContain("Tab is reserved by Pi");
  press("\x1bv");
  expect(frame()).toContain("bound to View Refine");
  press("\x1b[Z");
  expect(frame()).toContain("bound to Pi: app.thinking.cycle");
  press(esc, "d", "r");
  expect(frame()).not.toContain("Unsaved shortcut change");
  press(enter, "\x1br", enter, esc);
  expect(frame()).toContain("Discard unsaved shortcuts?");
  expect(await readFile(file, "utf8")).toBe(before);
  press("n", save);
  await vi.waitFor(() => expect(frame()).toContain("Saved. Run /reload to apply."));
  expect(frame()).toContain("Current until /reload: ctrl+\\");
  expect(h.shortcuts.has("alt+r")).toBe(false);
  expect(h.shortcuts.has("ctrl+\\")).toBe(true);
  const config = JSON.parse(await readFile(file, "utf8"));
  expect(config.shortcuts.view).toBe("alt+v");
  expect(config.preferencesKey).toBe("alt+j");
  press(esc, esc);
  await view;

  const reopened = h.command("", h.context);
  press("?", "\x1b[6~");
  expect(frame()).toContain("ctrl+\\ · Refine / Open");
  expect(frame()).not.toContain("alt+r");
  press(esc, left, "\t", "\t", enter);
  expect(frame()).toContain("Saved. Run /reload to apply.");
  press(esc, esc);
  await reopened;

  await h.reload();
  expect([...h.shortcuts.keys()].sort()).toEqual(["alt+j", "alt+r", "alt+v"]);
  h.setEditorText("A new draft");
  expect(h.editorHintLines()).toEqual(["Alt+R Refine · Alt+J Refine with preferences"]);
  h.setEditorText("");
  h.holdPanel();
  const reloaded = shortcut(h, "alt+r")(h.context);
  press("w", main, "?", "\x1b[6~");
  expect(frame()).toContain("alt+r · Refine / Open");
  expect(frame()).toContain("alt+j · Preferences");
  press(esc, "\x1br");
  await reloaded;
  expect(h.complete).not.toHaveBeenCalled();
  expect(h.editorWrites).toEqual([]);
});
