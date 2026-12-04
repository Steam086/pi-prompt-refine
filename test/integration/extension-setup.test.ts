import { createUnsent } from "../support/application-wire.js";
import type { Api, Model } from "@earendil-works/pi-ai";
import { getKeybindings } from "@earendil-works/pi-tui";
import { mkdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "../../src/config.js";
import { modelPickerItems } from "../../src/extension.js";
import { extensionHarnessEnvironment } from "../support/extension-harness.js";

const { makeHarness } = extensionHarnessEnvironment();

describe("startup hint", () => {
  it.each([
    ["ctrl+\\", "Ctrl+\\", "alt+p", "Alt+P"],
    ["alt+r", "Alt+R", "alt+j", "Alt+J"],
    [null, "/refine optimize", null, null],
  ] as const)("prints available bindings once, using configured Refine key %s", async (optimize, label, preferencesKey, preferencesLabel) => {
    vi.spyOn(os, "platform").mockReturnValue("linux");
    const harness = await makeHarness({ config: { shortcuts: { ...DEFAULT_CONFIG.shortcuts, optimize }, preferencesKey } });
    expect(harness.notifications).toHaveLength(1);
    expect(harness.notifications[0]!.split("\n").map(line => line.replace(/ {2,}/g, " "))).toEqual([
      `${label} Refine`, ...(preferencesLabel ? [`${preferencesLabel} Refine / Open (alternate)`] : []),
    ]);
    for (const reason of ["new", "resume", "fork"]) {
      await harness.handlers.get("session_start")?.[0]?.({ reason }, harness.context);
    }
    await harness.reload();
    expect(harness.notifications).toHaveLength(1);
    expect(harness.complete).not.toHaveBeenCalled();
    expect(harness.editorWrites).toEqual([]);
  });

  it("omits bindings that conflict with Pi", async () => {
    vi.spyOn(os, "platform").mockReturnValue("linux");
    vi.spyOn(getKeybindings(), "getResolvedBindings").mockReturnValue({
      "tui.editor.cursorUp": "alt+p", "app.exit": "alt+r",
    });
    const h = await makeHarness({ config: { preferencesKey: "alt+p", shortcuts: { ...DEFAULT_CONFIG.shortcuts, optimize: "alt+r" } } });
    expect(h.shortcuts.has("alt+p")).toBe(false);
    expect(h.notifications.at(-1)).toBe("/refine optimize  Refine");
    expect(h.notifications).toContainEqual(expect.stringContaining("Alt+P: Also bound to Pi: tui.editor.cursorUp."));
  });

  it.each(["rpc", "print"] as const)("stays silent in %s mode", async (mode) => {
    vi.spyOn(os, "platform").mockReturnValue("darwin");
    const harness = await makeHarness({ mode, freshInstall: true });
    expect(harness.notifications).toEqual([]);
    expect(harness.shortcuts.has("ctrl+q")).toBe(false);
    await expect(readFile(join(harness.agentDir, "prompt-refine-preferences.json"))).rejects.toMatchObject({ code: "ENOENT" });
  });
});

describe("first optimizer model setup", () => {
  it("offers translation unchecked in the TUI and sends its instructions only when selected", async () => {
    const h = await makeHarness({ freshInstall: true });
    h.setCustomAction("\r");
    await h.command("model", h.context);
    h.holdPanel();
    const view = h.shortcuts.get("ctrl+\\")!(h.context);
    h.panelInput("\r");
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledTimes(1));
    const call = h.complete.mock.calls[0]![1] as { messages: [{ content: [{ text: string }] }] };
    expect(JSON.parse(call.messages[0].content[0].text)).not.toHaveProperty("editing_instruction");
    h.panelInput("q"); await view;

    h.setEditorText("A different draft");
    await createUnsent(h.events, "A different draft");
    const selectedView = h.command("", h.context);
    h.panelInput("\x1b[A"); h.panelInput("\x1b[A");
    h.panelInput("\t");
    await vi.waitFor(() => {
      const frame = h.panelLines(160).join("\n");
      expect(frame).toContain("[ ] Translate Prompt to English");
      expect(frame).not.toContain("Answer in Bullet Points");
    });
    h.panelInput(" ");
    expect(h.panelLines(160).join("\n")).toContain("[x] Translate Prompt to English");
    expect(h.complete).toHaveBeenCalledTimes(1);
    h.panelInput("\r");
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledTimes(2));
    const selected = h.complete.mock.calls[1]![1] as typeof call;
    expect(JSON.parse(selected.messages[0].content[0].text).editing_instruction).toContain("Translate the prompt's natural-language content into English");
    expect(h.sent).toEqual([]); expect(h.editorWrites).toEqual([]);
    h.panelInput("q"); h.panelInput("q"); await selectedView;
  });

  it("guides a fresh install without borrowing the main model or starting a request", async () => {
    const harness = await makeHarness({ freshInstall: true });
    expect(harness.notifications).toEqual([expect.stringContaining("No optimizer model selected")]);
    expect(harness.notifications[0]).toContain("/refine model");
    harness.handlers.get("session_start")?.[0]?.({ reason: "new" }, harness.context);
    expect(harness.notifications).toHaveLength(1);
    harness.holdPanel();
    const view = harness.command("view", harness.context);
    expect(harness.panelLines().join("\n")).toContain("Choose one with m or /refine model.");
    expect(harness.panelLines().join("\n")).not.toContain("No result yet.");
    expect(harness.complete).not.toHaveBeenCalled();
    harness.panelInput("q");
    await view;
    expect(harness.editorWrites).toEqual([]);
  });

  it("persists the first selection and gives a usable next step without auto-refining", async () => {
    const harness = await makeHarness({ freshInstall: true });
    harness.holdPanel();
    const picker = harness.command("model", harness.context);
    expect(harness.panelLines(80).join("\n")).toContain("May use optimizer quota or incur charges.");
    expect(harness.complete).not.toHaveBeenCalled();
    harness.panelInput("\r");
    await picker;
    const saved = JSON.parse(await readFile(join(harness.agentDir, "prompt-refine.json"), "utf8"));
    expect(saved.model).toEqual({ provider: "fake-provider", id: "fake-chat" });
    expect(harness.notifications.at(-1)).toContain("Use /refine <text> to start.");
    expect(harness.complete).not.toHaveBeenCalled();
    harness.notifications.length = 0;
    await harness.reload();
    expect(harness.notifications).toEqual([]);
  });

  it("keeps setup intact on cancel and reports when no authorized models exist", async () => {
    const harness = await makeHarness({ configureModel: false });
    harness.setCustomAction("\x1b");
    await harness.command("model", harness.context);
    expect(JSON.parse(await readFile(join(harness.agentDir, "prompt-refine.json"), "utf8"))).not.toHaveProperty("model");
    vi.mocked(harness.context.modelRegistry.getAvailable).mockReturnValue([]);
    await harness.command("model", harness.context);
    expect(harness.notifications.at(-1)).toContain("Configure a model and authentication in Pi first");
    expect(harness.complete).not.toHaveBeenCalled();
  });

  it("revalidates model availability when the picker closes", async () => {
    const harness = await makeHarness({ configureModel: false });
    harness.holdPanel();
    const picker = harness.command("model", harness.context);
    vi.mocked(harness.context.modelRegistry.getAvailable).mockReturnValue([]);
    harness.panelInput("\r");
    await picker;
    expect(harness.notifications.at(-1)).toContain("no longer available");
    const saved = JSON.parse(await readFile(join(harness.agentDir, "prompt-refine.json"), "utf8"));
    expect(saved).not.toHaveProperty("model");
    expect(saved.modelThinkingLevels).toEqual({});
  });

  it("does not claim a failed first selection save was persisted", async () => {
    const harness = await makeHarness({ configureModel: false });
    const path = join(harness.agentDir, "prompt-refine.json");
    await rm(path);
    await mkdir(path);
    harness.setCustomAction("\r");
    await harness.command("model", harness.context);
    expect(harness.notifications.at(-1)).toContain("current process only; not saved");
    expect(harness.complete).not.toHaveBeenCalled();
  });

  it("does not show TUI setup hints in non-interactive mode", async () => {
    const harness = await makeHarness({ configureModel: false, mode: "print" });
    expect(harness.notifications).toEqual([]);
    expect(harness.complete).not.toHaveBeenCalled();
  });
});

describe("optimizer model picker", () => {
  const thinking = { provider: "fake-provider", id: "reasoner", name: "Reasoner", reasoning: true } as Model<Api>;
  const plain = { provider: "other", id: "plain", name: "Plain Chat", reasoning: false } as Model<Api>;

  it("keeps both reasoning and ordinary models when no search is entered", () => {
    const items = modelPickerItems([thinking, plain], "", thinking);
    expect(items.map((item) => item.value)).toEqual(["fake-provider/reasoner", "other/plain"]);
    expect(items[0]).toMatchObject({ label: "Reasoner", current: true, thinkingCapable: true });
    expect(items[1]).toMatchObject({ label: "Plain Chat", current: false, thinkingCapable: false });
  });

  it.each(["thinking", "THINKING", "reasoning", "思考", "推理"])("searches reasoning capability using %s", (query) => {
    expect(modelPickerItems([thinking, plain], query).map((item) => item.value)).toEqual(["fake-provider/reasoner"]);
  });

  it("preserves provider, ID, and display-name searches", () => {
    expect(modelPickerItems([thinking, plain], "FAKE-PROVIDER")).toHaveLength(1);
    expect(modelPickerItems([thinking, plain], "reasoner")[0]?.value).toBe("fake-provider/reasoner");
    expect(modelPickerItems([thinking, plain], "plain chat")[0]?.value).toBe("other/plain");
    expect(modelPickerItems([thinking, plain], "missing")).toEqual([]);
  });
});
