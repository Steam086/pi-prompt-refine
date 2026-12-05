import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { expect, it, vi } from "vitest";
import type { Hello, Snapshot } from "../../src/app/api.js";
import { DEFAULT_SHORTCUTS } from "../../src/config.js";
import { requireValue, wireMutation, wireRequest } from "../support/application-wire.js";
import { extensionHarnessEnvironment, refinement, shortcut, type Harness } from "../support/extension-harness.js";
import { deferred, flushPromises } from "../support/helpers.js";

const { makeHarness } = extensionHarnessEnvironment();
const enter = "\r", esc = "\x1b", thinking = "\x1b[Z", previous = "\x1b[D", expand = "v";
const draft = "Check the cache. 保留公开接口和原始示例。";
const frame = (h: Harness) => stripTerminalSequences(h.panelLines(110).join("\n"));
const open = (h: Harness, key = "ctrl+\\") => shortcut(h, key)(h.context);
const pickerClosed = (h: Harness) => vi.waitFor(() => expect(frame(h)).not.toMatch(/Optimizer model · This draft|Run original with another model/));
const hello = async (h: Harness) => requireValue(await wireRequest<Hello>(h.events, { action: "hello", clientId: "draft-request" }));
const snapshot = async (h: Harness, handle: Hello) => requireValue(await wireRequest<Snapshot>(h.events,
  { action: "query", binding: handle.binding, query: { method: "snapshot", scope: "all" } }));

function addModels(h: Harness) {
  const registry = h.context.modelRegistry;
  const base = registry.getAvailable()[0]!;
  const alternate = { ...base, id: "alternate", name: "An alternate Optimizer model " + "长名称".repeat(45) };
  const plain = { ...base, id: "plain", name: "Plain model", reasoning: false };
  const models = [base, alternate, plain];
  vi.mocked(registry.getAvailable).mockReturnValue(models);
  vi.mocked(registry.find).mockImplementation((provider, id) => models.find(model => model.provider === provider && model.id === id));
  return { base, alternate, plain };
}

it("uses the configured Refine key to stage model and Preferences, without creating a record or rewriting settings", async () => {
  const h = await makeHarness({ reasoning: true, thinkingLevel: "low", useDefaultShortcuts: true,
    config: { shortcuts: { ...DEFAULT_SHORTCUTS, optimize: "alt+r" }, modelThinkingLevels: { "fake-provider/alternate": "medium" } } });
  const { alternate, base } = addModels(h);
  const handle = await hello(h);
  const configFile = join(h.agentDir, "prompt-refine.json");
  const config = await readFile(configFile, "utf8");
  const main = h.context.model;
  h.holdPanel(); h.setEditorText(draft);
  const press = (...keys: string[]) => keys.forEach(h.panelInput);
  const view = open(h, "alt+r");
  expect([...h.shortcuts.keys()]).toEqual(["alt+r"]);
  expect(frame(h)).toContain("Fake Chat · low");
  expect(frame(h)).toContain("Preferences");
  press("p");
  await vi.waitFor(() => expect(frame(h)).toContain("[ ] Minimal Changes"));
  press("/", "Minimal Changes", enter, " ");
  const checked = frame(h);
  expect(checked).toContain("› [x] Minimal Changes");
  press("m", "alternate");
  expect(frame(h)).toContain("Thinking: medium");
  expect(frame(h)).toContain("Applies to this run only.");
  press(thinking, esc); await pickerClosed(h);
  expect(frame(h)).toBe(checked);
  press("m", "alternate", thinking, enter, enter); // Only the first Enter is handled while the picker closes.
  await pickerClosed(h);
  expect(frame(h)).toMatch(/Model  An alternate .*… · high/);
  expect(frame(h)).toContain("› [x] Minimal Changes");
  press("m", "fake-chat", enter); await pickerClosed(h);
  expect(frame(h)).toContain("Model  Fake Chat · low");
  press("m", "alternate");
  expect(frame(h)).toContain("Thinking: high");
  press(enter); await pickerClosed(h);
  expect(frame(h)).toContain("› [x] Minimal Changes");
  press(esc);
  const stagedMenu = frame(h);
  expect(stagedMenu).toContain("w Workspace");
  press("w");
  expect(frame(h)).toContain("No current prompts.");
  press(esc);
  expect(frame(h)).toBe(stagedMenu);
  press("p");
  expect(frame(h)).toContain("› [x] Minimal Changes");
  expect(h.getEditor()).toBe(draft);
  expect(await snapshot(h, handle)).toMatchObject({ tasks: [], runs: [] });
  expect(h.complete).not.toHaveBeenCalled();
  press(enter, enter, enter);
  await vi.waitFor(() => expect(frame(h)).toContain("Refined prompt"));
  expect(h.complete).toHaveBeenCalledExactlyOnceWith(alternate, expect.anything(), expect.objectContaining({ reasoning: "high" }));
  const packet = JSON.parse(h.complete.mock.calls[0]![1].messages[0].content[0].text);
  expect(packet).toMatchObject({ draft, editing_instruction: expect.stringContaining("Make the smallest coherent changes") });
  expect(await snapshot(h, handle)).toMatchObject({ runs: [{ model: { id: alternate.id }, thinking: "high", status: "generated" }] });
  press(esc); await view;
  expect(h.context.model).toBe(main);
  expect(h.context.thinkingLevel).toBe("low");
  expect(await readFile(configFile, "utf8")).toBe(config);
  expect(h.editorWrites).toEqual([]);
  expect(h.sent).toEqual([]);

  const reopened = open(h, "alt+r");
  expect(frame(h)).toContain("Refined prompt");
  press(enter, esc); await reopened;
  expect(h.complete).toHaveBeenCalledOnce();
  h.setEditorText("Another draft");
  const another = open(h, "alt+r");
  expect(frame(h)).toContain("Fake Chat · low");
  expect(frame(h)).toContain("Preferences");
  press(enter); await vi.waitFor(() => expect(h.complete).toHaveBeenCalledTimes(2));
  expect(h.complete.mock.calls[1]![0]).toBe(base);
  press(esc); await another;
});

it("can select a non-thinking model without a default, and discards the choice on draft or branch exit", async () => {
  const h = await makeHarness({ configureModel: false, reasoning: true, thinkingLevel: "high" });
  const { plain } = addModels(h);
  const initial = await hello(h);
  h.holdPanel(); h.setEditorText(draft);
  let view = open(h);
  expect(frame(h)).toContain("No optimizer model");
  expect(frame(h)).toMatch(/❯ Choose model… +m/);
  expect(frame(h)).not.toMatch(/Refine draft|Change model/);
  h.panelInput(enter);
  expect(frame(h)).toContain("Optimizer model · This draft");
  expect(h.complete).not.toHaveBeenCalled();
  h.panelInput("plain");
  expect(frame(h)).toContain("not supported by this model");
  h.panelInput(thinking); h.panelInput(enter);
  await pickerClosed(h);
  expect(frame(h)).toContain("Plain model · off");
  expect(frame(h)).toMatch(/❯ Refine draft +Enter/);
  expect(frame(h)).not.toContain("Space Toggle");
  h.panelInput(esc); await view;
  expect(await snapshot(h, initial)).toMatchObject({ tasks: [], runs: [] });
  expect(h.getEditor()).toBe(draft);
  view = open(h);
  expect(frame(h)).toContain("No optimizer model");
  h.panelInput("m"); h.panelInput("plain");
  await h.handlers.get("session_before_tree")![0]!({}, h.context);
  await view;
  expect(h.complete).not.toHaveBeenCalled();
  await h.handlers.get("session_tree")![0]!({}, h.context);
  view = open(h);
  expect(frame(h)).toContain("No optimizer model");
  h.panelInput("m"); h.panelInput("plain"); h.panelInput(enter);
  await pickerClosed(h); h.panelInput(enter);
  await vi.waitFor(() => expect(frame(h)).toContain("Ready"));
  expect(h.complete.mock.calls[0]![0]).toBe(plain);
  expect(h.complete.mock.calls[0]![2]).not.toHaveProperty("reasoning");
  h.panelInput(esc); await view;
  expect((await snapshot(h, await hello(h))).optimizer).not.toHaveProperty("model");
});

it.each(["running", "ready", "failed"] as const)("offers explicit same-task model runs from %s", async (phase) => {
  const h = await makeHarness({ reasoning: true, thinkingLevel: "low" });
  const { base, plain } = addModels(h);
  const handle = await hello(h);
  const first = deferred<ReturnType<typeof refinement>>();
  const second = deferred<ReturnType<typeof refinement>>();
  h.complete.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  h.holdPanel(); h.setEditorText(draft);
  let view = open(h);
  h.panelInput(enter);
  if (phase === "failed") first.reject(new Error("Offline fixture"));
  else if (phase === "ready") first.resolve(refinement("First candidate"));
  const heading = phase === "failed" ? "Failed" : phase === "ready" ? "Ready" : "Refining";
  await vi.waitFor(() => expect(frame(h)).toContain(heading));
  h.panelInput("\x1c"); await view;
  view = open(h);
  expect(frame(h)).toContain(heading);
  expect(frame(h)).toContain("m Model");
  if (phase === "ready") h.panelInput(expand);
  h.panelInput("m"); h.panelInput("plain");
  expect(frame(h)).toContain("Enter Run");
  h.panelInput(esc); await pickerClosed(h);
  expect(h.complete).toHaveBeenCalledOnce();
  if (phase === "running") expect(h.complete.mock.calls[0]![2].signal.aborted).toBe(false);
  h.panelInput("m"); h.panelInput("plain"); h.panelInput(enter); h.panelInput(enter);
  await vi.waitFor(() => expect(h.complete).toHaveBeenCalledTimes(2));
  await pickerClosed(h);
  expect(h.complete.mock.calls[1]![1].messages[0].content).toEqual(h.complete.mock.calls[0]![1].messages[0].content);
  h.panelInput("m"); h.panelInput("plain"); h.panelInput(enter);
  await pickerClosed(h);
  expect(h.complete).toHaveBeenCalledTimes(2);
  if (phase === "running") expect(h.complete.mock.calls[0]![2].signal.aborted).toBe(false);
  const { tasks, runs } = await snapshot(h, handle);
  expect(tasks).toHaveLength(1);
  expect(runs).toMatchObject([{ taskId: tasks[0]!.id, model: { id: plain.id }, thinking: "off" },
    { taskId: tasks[0]!.id, model: { id: base.id }, thinking: "low" }]);
  if (phase === "running") first.resolve(refinement("First candidate"));
  second.resolve(refinement("Second candidate"));
  await vi.waitFor(() => expect(frame(h)).toContain("Second candidate"));
  if (phase !== "failed") {
    h.panelInput(previous);
    expect(frame(h)).toContain("First candidate");
  }
  h.panelInput("a"); await view;
  expect(h.getEditor()).toBe(phase === "failed" ? "Second candidate" : "First candidate");
  expect(h.sent).toEqual([]);
});

it("submits the model and thinking shown at open even if another surface changes the default", async () => {
  const h = await makeHarness({ reasoning: true, config: { thinkingLevel: "low" } });
  const { base, alternate } = addModels(h);
  const handle = await hello(h);
  h.holdPanel(); h.setEditorText(draft);
  const view = open(h);
  const { optimizer } = await snapshot(h, handle);
  requireValue(await wireMutation(h.events, handle, { method: "setDefaultOptimizer", expectedVersion: optimizer.version,
    model: { provider: alternate.provider, id: alternate.id }, thinking: "high" }));
  expect(frame(h)).toContain("Fake Chat · low");
  h.panelInput(enter); await flushPromises();
  expect(h.complete.mock.calls[0]![0]).toBe(base);
  expect(h.complete.mock.calls[0]![2].reasoning).toBe("low");
  h.panelInput(esc); await view;
  expect((await snapshot(h, handle)).optimizer).toMatchObject({ model: { id: alternate.id }, thinking: "high" });
});
