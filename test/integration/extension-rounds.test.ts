import { createUnsent } from "../support/application-wire.js";
import type { Api, Model } from "@earendil-works/pi-ai";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { extensionHarnessEnvironment, projectConfig, refinement, shortcut, trigger } from "../support/extension-harness.js";
import { flushPromises } from "../support/helpers.js";

const { makeHarness } = extensionHarnessEnvironment();

describe("multi-model preview and Prompts", () => {
  it("runs another model from the selected original in two keys without changing defaults", async () => {
    const harness = await makeHarness();
    const registry = harness.context.modelRegistry;
    const a = registry.getAvailable()[0]!;
    const b = { ...a, provider: "other-provider", id: "second-model", name: "Second Model" } as Model<Api>;
    vi.mocked(registry.getAvailable).mockReturnValue([a, b]);
    vi.mocked(registry.find).mockImplementation((provider, id) => [a, b].find((model) => model.provider === provider && model.id === id));
    await trigger(harness);
    const firstInput = (harness.complete.mock.calls[0] as any[])[1];
    const savedBefore = await readFile(join(harness.agentDir, "prompt-refine.json"), "utf8");
    harness.setEditorText("New editor draft");
    vi.spyOn(harness.context.sessionManager, "getBranch").mockReturnValue([]);
    harness.complete.mockResolvedValueOnce(refinement("B result"));
    harness.holdPanel();
    const view = harness.command("", harness.context);
    harness.panelInput("m");
    await flushPromises();
    expect(harness.panelLines().join("\n")).toContain("Run original with another model");
    harness.panelInput("\r");
    await flushPromises();
    expect(harness.complete).toHaveBeenCalledTimes(2);
    const call = harness.complete.mock.calls[1] as any[];
    expect(call[0]).toBe(b);
    expect(call[1].systemPrompt).toBe(firstInput.systemPrompt);
    expect(call[1].messages[0].content).toEqual(firstInput.messages[0].content);
    await vi.waitFor(() => expect(harness.panelLines().join("\n")).toContain("✓ Ready"));
    expect(harness.panelLines().join("\n")).not.toContain("Refine model:");
    const savedAfter = JSON.parse(await readFile(join(harness.agentDir, "prompt-refine.json"), "utf8"));
    expect(savedAfter).toEqual(JSON.parse(savedBefore));
    expect(harness.panelLines().join("\n")).toContain("Refined prompt");
    harness.panelInput("\x1b[A");
    expect(harness.panelLines().join("\n")).toContain("B result");
    harness.panelInput("\r"); harness.panelInput("c");
    expect(harness.panelLines().join("\n")).toContain("Compare results");
    expect(harness.getEditor()).toBe("New editor draft");
    expect(harness.sent).toEqual([]);
    harness.panelInput("q"); harness.panelInput("q");
    await view;
  });
  it.each(["reference", "comparison"] as const)("applies the selected result from %s with a", async (surface) => {
    const harness = await makeHarness();
    await trigger(harness);
    harness.complete.mockResolvedValueOnce(refinement("Second candidate"));
    harness.holdPanel();
    const view = harness.command("view", harness.context);
    harness.panelInput("g");
    await flushPromises();
    expect(harness.panelLines().join("\n")).toContain("2 runs");
    expect(harness.panelLines().join("\n")).toContain("Refined prompt");
    harness.panelInput("\x1b[A"); harness.panelInput("\r");
    expect(harness.panelLines().join("\n")).toContain("Second candidate");
    expect(harness.panelLines().join("\n")).toContain("Prompt details");
    if (surface === "comparison") {
      harness.panelInput("c"); harness.panelInput("\t");
      expect(harness.panelLines(100).join("\n")).toContain("a Accept #1");
    } else {
      harness.panelInput("o");
      const reference = harness.panelLines(24).join("\n");
      expect(reference).toContain("Draft A");
      expect(reference).not.toContain("Second candidate");
      expect(reference).toContain("a Accept");
    }
    harness.panelInput("s");
    expect(harness.editorWrites).toEqual([]);
    expect(harness.sent).toEqual([]);
    harness.panelInput("a");
    await view;
    expect(harness.getEditor()).toBe(surface === "comparison" ? "Refined prompt" : "Second candidate");
    expect(harness.sent).toEqual([]);
    expect(harness.complete).toHaveBeenCalledTimes(2);
  });
  it("opens history/usage commands without calls, and retains records after submission", async () => {
    const harness = await makeHarness();
    await trigger(harness);
    harness.handlers.get("message_start")?.[0]?.({ message: { role: "user", content: "Another task" } }, harness.context);
    for (const command of ["history", "usage"]) {
      harness.holdPanel();
      const view = harness.command(command, harness.context);
      expect(harness.panelLines()[1]).toContain("Prompts");
      expect(harness.panelLines().join("\n")).toContain("▾ Earlier · 1 prompt");
      expect(harness.panelLines().join("\n")).toContain("Draft A");
      harness.panelInput("q");
      await view;
    }
    expect(harness.complete).toHaveBeenCalledTimes(1);
    expect(harness.editorWrites).toEqual([]);
    expect(harness.internalMessages).toEqual([]);
    expect(harness.sessionWrites).toEqual([]);
  });
});

describe("round workspace integration", () => {
  it("starts a new draft and preserves an explicitly saved Unsent after deleting the run", async () => {
    const h = await makeHarness();
    h.holdPanel();
    let view = shortcut(h, "ctrl+\\")(h.context);
    h.panelInput("\r");
    await flushPromises();
    h.panelInput("w");
    expect(h.panelLines(100).join("\n")).toContain("Result  · fake-chat");
    expect(h.complete).toHaveBeenCalledTimes(1);
    expect(h.notifications).toHaveLength(1);
    h.panelInput("d"); h.panelInput("y"); // Remove the only submitted run.
    h.panelInput("q"); await view;

    await createUnsent(h.events, "Draft B");
    h.setEditorText("Draft B");
    view = shortcut(h, "ctrl+\\")(h.context);
    expect(h.panelLines(100).join("\n")).toContain("Unsent");
    expect(h.panelLines(100).join("\n")).not.toContain("May use optimizer quota");
    expect(h.complete).toHaveBeenCalledTimes(1);
    h.panelInput("q"); await view;
    view = h.command("", h.context);
    expect(h.panelLines().join("\n")).toContain("1 prompt ·");
    expect(h.panelLines().join("\n")).toContain("Refine model: fake-provider/fake-chat");
    expect(h.complete).toHaveBeenCalledTimes(1);
    h.panelInput("i"); h.panelInput(" edited 中文😀"); h.panelInput("\x13");
    expect(h.panelLines(100).join("\n")).toContain("Enter Optimize");
    expect(h.panelLines(100).join("\n")).toMatch(/│ Draft B edited\s/);
    expect(h.complete).toHaveBeenCalledTimes(1);
    h.panelInput("\r");
    expect(h.panelLines(100).join("\n")).toMatch(/│ fake-chat +\S+ Refining/);
    await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(2);
    expect(JSON.parse((h.complete.mock.calls[1] as any[])[1].messages[0].content[0].text).draft).toBe("Draft B edited 中文😀");
    expect(h.panelLines().join("\n")).toContain("Refined prompt");
    expect(h.getEditor()).toBe("Draft B");
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
    h.panelInput("q"); h.panelInput("q"); await view;
  });

  it.each(["running", "cancelled", "failed"])("starts later shortcut drafts while the first run is %s", async (state) => {
    const h = await makeHarness();
    if (state === "failed") h.complete.mockRejectedValueOnce(new Error("synthetic provider failure"));
    else h.complete.mockImplementationOnce(() => new Promise(() => {}));
    h.holdPanel();
    let view = shortcut(h, "ctrl+\\")(h.context);
    h.panelInput("\r");
    await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(1);
    if (state === "cancelled") h.panelInput("x");
    h.panelInput("q"); await view;
    h.handlers.get("input")?.[0]?.({ text: "Draft A", source: "interactive" }, h.context);
    h.setEditorText("Draft B");
    view = shortcut(h, "ctrl+\\")(h.context);
    h.panelInput("\r");
    await flushPromises();
    expect(h.panelLines(100).join("\n")).toContain("Ready");
    expect(h.complete).toHaveBeenCalledTimes(2);
    expect(h.getEditor()).toBe("Draft B");
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
    h.panelInput("q"); await view;
  });

  it("does not count a rejected shortcut attempt or an explicitly saved draft as a submission", async () => {
    const h = await makeHarness({ config: { maxDraftChars: 100 } });
    h.holdPanel();
    let view = h.command("", h.context);
    h.panelInput("n"); h.panelInput("Saved draft"); h.panelInput("\x13");
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.panelLines(100).join("\n")).toContain("May use optimizer quota or incur charges");
    h.panelInput("\t");
    expect(h.panelLines(100).join("\n")).toContain("May use optimizer quota or incur charges");
    h.panelInput("\x1b"); h.panelInput("q"); await view;

    h.setEditorText("X".repeat(101));
    view = shortcut(h, "ctrl+\\")(h.context);
    h.panelInput("\r");
    expect(h.panelLines(100).join("\n")).toContain("The draft exceeds 100 characters");
    expect(h.complete).not.toHaveBeenCalled();
    h.panelInput("q"); await view;

    h.setEditorText("First submitted draft");
    view = shortcut(h, "ctrl+\\")(h.context);
    h.panelInput("\r");
    await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(1);
    h.panelInput("w");
    expect(h.panelLines(100).join("\n")).toContain("Result  · fake-chat");
    expect(h.panelLines(100).join("\n")).toContain("◦ Unsent · Saved draft");
    h.panelInput("q"); h.panelInput("q"); await view;
  });

  it("focuses the first shortcut run over a remembered result from an earlier round", async () => {
    const harness = await makeHarness();
    await trigger(harness);
    harness.setCustomAction("q");
    await harness.command("", harness.context); // Remember the model result selection.
    harness.handlers.get("message_start")?.[0]?.({ message: { role: "user", content: "Sent A" } }, harness.context);
    harness.setEditorText("Current draft");
    harness.holdPanel();
    const view = shortcut(harness, "ctrl+\\")(harness.context);
    harness.panelInput("\r");
    const lines = harness.panelLines(100).join("\n");
    expect(lines).toMatch(/[\u2801-\u28ff] Refining/);
    expect(harness.getEditor()).toBe("Current draft");
    await flushPromises();
    expect(harness.complete).toHaveBeenCalledTimes(2);
    expect(JSON.parse((harness.complete.mock.calls[1] as any[])[1].messages[0].content[0].text).draft).toBe("Current draft");
    expect(harness.editorWrites).toEqual([]);
    expect(harness.sent).toEqual([]);
    harness.panelInput("q"); await view;
  });

  it("locates an existing shortcut draft instead of retaining another task or duplicating it", async () => {
    const harness = await makeHarness();
    await trigger(harness);
    await createUnsent(harness.events, "Draft B");
    harness.setEditorText("Draft B");
    harness.holdPanel();
    let view = shortcut(harness, "ctrl+\\")(harness.context);
    expect(harness.panelLines().join("\n")).toContain("Unsent");
    harness.panelInput("q"); await view;
    harness.setEditorText("Draft A");
    view = shortcut(harness, "ctrl+\\")(harness.context);
    expect(harness.panelLines().join("\n")).toContain("Refined prompt");
    harness.panelInput("q"); await view;
    harness.setEditorText("");
    view = shortcut(harness, "ctrl+\\")(harness.context);
    expect(harness.panelLines().join("\n")).toContain("No prompt to refine yet.");
    harness.panelInput("w");
    expect(harness.panelLines().join("\n")).toContain("Refined prompt");
    harness.panelInput("\x1b"); harness.panelInput("\x1b"); await view;
    harness.setEditorText("Draft B");
    view = shortcut(harness, "ctrl+\\")(harness.context);
    expect(harness.panelLines().join("\n")).toContain("Draft B");
    expect(harness.complete).toHaveBeenCalledTimes(1);
    harness.panelInput("q"); await view;
    view = harness.command("", harness.context); harness.panelInput("i");
    expect(harness.panelLines().join("\n")).toContain("Draft B");
    harness.panelInput("\x1b"); harness.panelInput("q"); harness.panelInput("q"); await view;
  });

  it("locates the accepted result matching the editor after browsing a different task", async () => {
    const harness = await makeHarness();
    await trigger(harness);
    harness.complete.mockResolvedValueOnce(refinement("Accepted B result"));
    await harness.command("optimize Draft B", harness.context);
    await flushPromises();
    harness.setCustomAction("a");
    await harness.command("view", harness.context);
    expect(harness.getEditor()).toBe("Accepted B result");
    harness.holdPanel();
    let view = harness.command("", harness.context);
    harness.panelInput("\x1b[B"); harness.panelInput("\x1b[B");
    expect(harness.panelLines().join("\n")).toContain("Refined prompt");
    harness.panelInput("q"); await view;

    view = shortcut(harness, "ctrl+\\")(harness.context);
    expect(harness.panelLines().join("\n")).toContain("Accepted B result");
    expect(harness.panelLines().join("\n")).toContain("a Accept");
    expect(harness.panelLines().join("\n")).not.toContain("2/2");
    expect(harness.panelLines(100).join("\n")).toContain("w Workspace");
    expect(harness.complete).toHaveBeenCalledTimes(2);
    harness.panelInput("q"); await view;
  });

  it("saves a blank/new original without a default model and runs a one-off model choice", async () => {
    const harness = await makeHarness({ configureModel: false });
    harness.holdPanel();
    const view = harness.command("", harness.context);
    harness.panelInput("n"); harness.panelInput("\x13");
    expect(harness.panelLines().join("\n")).toContain("Empty prompt");
    harness.panelInput("\r");
    expect(harness.complete).not.toHaveBeenCalled();
    harness.panelInput("i"); harness.panelInput("Independent original"); harness.panelInput("\x13");
    expect(harness.panelLines().join("\n")).toContain("1 prompt ·");
    expect(harness.panelLines().join("\n")).toContain("Refine model: No model");
    harness.panelInput("m"); await flushPromises(); harness.panelInput("\r");
    await vi.waitFor(() => expect(harness.panelLines().join("\n")).not.toContain("Run original with another model"));
    expect(harness.complete).toHaveBeenCalledTimes(1);
    const payload = JSON.parse((harness.complete.mock.calls[0] as any[])[1].messages[0].content[0].text);
    expect(payload.draft).toBe("Independent original");
    expect(JSON.parse(await readFile(join(harness.agentDir, "prompt-refine.json"), "utf8"))).not.toHaveProperty("model");
    expect(harness.editorWrites).toEqual([]);
    harness.panelInput("q"); await view;
  });

  it("cancels a comparison picker and locates an already-running model without launching twice", async () => {
    const harness = await makeHarness();
    harness.complete.mockImplementationOnce(() => new Promise(() => {}));
    await trigger(harness);
    harness.holdPanel();
    const view = harness.command("", harness.context);
    harness.panelInput("m"); await flushPromises(); harness.panelInput("\x1b"); await flushPromises();
    expect(harness.complete).toHaveBeenCalledTimes(1);
    harness.panelInput("m"); await flushPromises();
    expect(harness.panelLines().join("\n")).toContain("Refining");
    harness.panelInput("\r"); await flushPromises();
    expect(harness.complete).toHaveBeenCalledTimes(1);
    expect(harness.notifications.at(-1)).toContain("already running");
    await vi.waitFor(() => expect(harness.panelLines().join("\n")).toContain("x Stop"));
    harness.panelInput("x");
    expect((harness.complete.mock.calls[0] as any[])[2].signal.aborted).toBe(true);
    harness.panelInput("q"); await view;
  });

  it("forks an inspected result into an unsent original and returns to a runnable list", async () => {
    const harness = await makeHarness();
    await trigger(harness);
    harness.holdPanel();
    const view = harness.command("", harness.context);
    harness.panelInput("\r"); harness.panelInput("i");
    expect(harness.panelLines().join("\n")).toContain("Draft A");
    harness.panelInput(" adjusted"); harness.panelInput("\x13");
    expect(harness.panelLines().join("\n")).toContain("Refine");
    expect(harness.complete).toHaveBeenCalledTimes(1);
    harness.panelInput("\r"); await flushPromises();
    expect(JSON.parse((harness.complete.mock.calls[1] as any[])[1].messages[0].content[0].text).draft).toBe("Draft A adjusted");
    expect(JSON.parse((harness.complete.mock.calls[0] as any[])[1].messages[0].content[0].text).draft).toBe("Draft A");
    harness.panelInput("q"); await view;
  });

  it("keeps an open result stable on archival but opens only current work in a fresh Prompts", async () => {
    const harness = await makeHarness();
    await trigger(harness);
    harness.holdPanel();
    const view = harness.command("", harness.context);
    expect(harness.panelLines().join("\n")).toContain("Refined prompt");
    harness.panelInput("\r");
    harness.handlers.get("message_start")?.[0]?.({ message: { role: "user", content: "Sent prompt" } }, harness.context);
    expect(harness.panelLines().join("\n")).toContain("Earlier · kept open");
    expect(harness.panelLines().join("\n")).toContain("Refined prompt");
    harness.panelInput("\x1b");
    expect(harness.panelLines().join("\n")).not.toContain("Refined prompt");
    harness.panelInput("q"); await view;
    harness.holdPanel();
    const reopened = harness.command("", harness.context);
    expect(harness.panelLines().join("\n")).not.toContain("Refined prompt");
    harness.panelInput("\r"); // Expand Earlier.
    harness.panelInput("\x1b[B"); harness.panelInput("\x1b[B");
    expect(harness.panelLines().join("\n")).toContain("Earlier ·");
    expect(harness.panelLines().join("\n")).toContain("Refined prompt");
    harness.panelInput("q"); harness.panelInput("q"); await reopened;
    expect(harness.complete).toHaveBeenCalledTimes(1);
    expect(harness.editorWrites).toEqual([]);
    expect(harness.sent).toEqual([]);
  });

  it("archives on committed Pi send, preserves background work, and captures the next context lazily", async () => {
    const harness = await makeHarness();
    let finish!: (value: any) => void;
    harness.complete.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    await trigger(harness);
    const signal = (harness.complete.mock.calls[0] as any[])[2].signal as AbortSignal;
    harness.handlers.get("input")?.[0]?.({ text: "Sent prompt", source: "interactive" }, harness.context);
    harness.handlers.get("before_agent_start")?.[0]?.({ messageType: "user", prompt: "Sent prompt" }, harness.context);
    expect(signal.aborted).toBe(false);
    harness.handlers.get("message_start")?.[0]?.({ message: { role: "user", content: "Sent prompt" } }, harness.context);
    expect(signal.aborted).toBe(false);
    vi.spyOn(harness.context.sessionManager, "getBranch").mockReturnValue([
      { type: "message", message: { role: "assistant", content: "Latest available response" } },
    ] as any);
    harness.setEditorText("Next round draft");
    harness.holdPanel();
    const view = shortcut(harness, "ctrl+\\")(harness.context);
    harness.panelInput("\r");
    expect(harness.panelLines().join("\n")).toMatch(/[\u2801-\u28ff] Refining/);
    await flushPromises();
    expect(harness.complete).toHaveBeenCalledTimes(2);
    const second = JSON.parse((harness.complete.mock.calls[1] as any[])[1].messages[0].content[0].text);
    expect(second.draft).toBe("Next round draft");
    expect(second.conversation.items[0].text).toBe("Latest available response");
    harness.panelInput("\r"); // The submitted run is already selected; inspect it.
    expect(harness.panelLines().join("\n")).toContain("Refined prompt");
    finish(refinement("Earlier round result"));
    await flushPromises();
    expect(harness.panelLines().join("\n")).not.toContain("Earlier round result");
    harness.panelInput("w"); harness.panelInput("\x1b[B"); // Select Earlier below the current run.
    harness.panelInput("\r");
    harness.panelInput("\x1b[B"); harness.panelInput("\x1b[B");
    expect(harness.panelLines().join("\n")).toContain("Earlier ·");
    expect(harness.panelLines().join("\n")).toContain("Earlier round result");
    harness.panelInput("\r");
    expect(harness.panelLines().join("\n")).toContain("Earlier round result");
    expect(harness.editorWrites).toEqual([]);
    expect(harness.sent).toEqual([]);
    expect(harness.setSessionName).not.toHaveBeenCalled();
    harness.panelInput("q");
    harness.panelInput("q");
    harness.panelInput("q");
    harness.panelInput("q");
    await view;
  });

  it("validates the applied result's model for revision, independently of the next launch model", async () => {
    const harness = await makeHarness();
    const registry = harness.context.modelRegistry;
    const a = registry.getAvailable()[0]!;
    const b = { ...a, id: "second" } as Model<Api>;
    vi.mocked(registry.getAvailable).mockReturnValue([a, b]);
    vi.mocked(registry.find).mockImplementation((provider, id) => [a, b].find((model) => model.provider === provider && model.id === id));
    await trigger(harness);
    harness.setCustomAction(["\x1b[B", "\r"]);
    await harness.command("model", harness.context);
    vi.mocked(registry.getAvailable).mockReturnValue([b]);
    vi.mocked(registry.find).mockImplementation((provider, id) => provider === b.provider && id === b.id ? b : undefined);
    harness.holdPanel();
    const view = harness.command("view", harness.context);
    harness.panelInput("f");
    harness.panelInput("Shorter");
    harness.panelInput("\x13");
    expect(harness.panelLines().join("\n")).toContain("missing or unavailable");
    expect(harness.complete).toHaveBeenCalledTimes(1);
    expect(harness.editorWrites).toEqual([]);
    harness.panelInput("\x1b");
    harness.panelInput("q");
    await view;
  });

  it("edits an archived unsent prompt as a new draft without changing the original snapshot", async () => {
    const harness = await makeHarness();
    await trigger(harness);
    await createUnsent(harness.events, "Pending B");
    harness.setEditorText("Pending B");
    harness.setCustomAction("q");
    await shortcut(harness, "ctrl+\\")(harness.context);
    harness.handlers.get("message_start")?.[0]?.({ message: { role: "user", content: "Sent A" } }, harness.context);
    vi.spyOn(harness.context.sessionManager, "getBranch").mockReturnValue([]);
    harness.holdPanel();
    const view = harness.command("history", harness.context);
    expect(harness.panelLines().join("\n")).toContain("▾ Earlier");
    expect(harness.panelLines().join("\n")).toContain("Pending B");
    harness.panelInput("i");
    expect(harness.panelLines().join("\n")).toContain("Edit original prompt");
    expect(harness.panelLines().join("\n")).toContain("Pending B");
    harness.panelInput("\x13");
    expect(harness.complete).toHaveBeenCalledTimes(1);
    harness.panelInput("\r");
    await flushPromises();
    const payload = JSON.parse((harness.complete.mock.calls[1] as any[])[1].messages[0].content[0].text);
    expect(payload.draft).toBe("Pending B");
    expect(payload.conversation.items).toEqual([]);
    expect(harness.getEditor()).toBe("Pending B");
    expect(harness.editorWrites).toEqual([]);
    harness.panelInput("q"); harness.panelInput("q");
    await view;
  });
  it("shares directory-enriched packets across overlapping model runs without cancellation or rescan", async () => {
    const harness = await makeHarness({ config: { projectContext: projectConfig(true) } });
    vi.spyOn(harness.context.sessionManager, "getBranch").mockReturnValue([]);
    await mkdir(join(harness.agentDir, "src"));
    await writeFile(join(harness.agentDir, "src", "frozen.ts"), "not read");
    const registry = harness.context.modelRegistry;
    const a = registry.getAvailable()[0]!;
    const b = { ...a, id: "second" } as Model<Api>;
    vi.mocked(registry.getAvailable).mockReturnValue([a, b]);
    vi.mocked(registry.find).mockImplementation((provider, id) => [a, b].find((model) => model.provider === provider && model.id === id));
    const pending = new Map<string, (value: any) => void>();
    harness.complete.mockImplementation((model: Model<Api>) => new Promise((resolve) => { pending.set(model.id, resolve); }));
    harness.setEditorText("Explain @src");
    await trigger(harness);
    await vi.waitFor(() => expect(harness.complete).toHaveBeenCalledTimes(1));
    harness.holdPanel();
    const view = harness.command("", harness.context);
    harness.panelInput("\x1b[B");
    expect(harness.panelLines().join("\n")).toMatch(/│ fake-chat +\S+ Refining/);
    harness.panelInput("m");
    await flushPromises();
    await writeFile(join(harness.agentDir, "src", "later.ts"), "not read");
    harness.panelInput("\r");
    await vi.waitFor(() => expect(harness.complete).toHaveBeenCalledTimes(2));
    expect((harness.complete.mock.calls[0] as any[])[2].signal.aborted).toBe(false);
    const first = (harness.complete.mock.calls[0] as any[])[1];
    const second = (harness.complete.mock.calls[1] as any[])[1];
    expect(second.systemPrompt).toBe(first.systemPrompt);
    expect(second.messages[0].content).toEqual(first.messages[0].content);
    harness.panelInput("x"); // Stops only the selected first model.
    expect((harness.complete.mock.calls[0] as any[])[2].signal.aborted).toBe(true);
    pending.get(a.id)!(refinement("Cancelled late result"));
    pending.get(b.id)!(refinement("Second result"));
    await flushPromises();
    expect(harness.panelLines().join("\n")).not.toContain("Cancelled late result");
    harness.panelInput("\x1b[A");
    expect(harness.panelLines().join("\n")).toContain("Second result");
    harness.panelInput("q");
    harness.panelInput("q"); await view;
  });
});
