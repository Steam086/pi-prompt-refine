import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { stripTerminalSequences } from "@earendil-works/pi-tui";
import { expect, it, vi } from "vitest";
import type { Hello, Snapshot } from "../../src/app/api.js";
import { DEFAULT_SHORTCUTS } from "../../src/config.js";
import { PreferenceStore } from "../../src/preference-store.js";
import { requireValue, wireMutation, wireRequest } from "../support/application-wire.js";
import { extensionHarnessEnvironment, refinement, shortcut, trigger, type Harness } from "../support/extension-harness.js";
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
  expect(frame(h)).toContain("Result notes");
  await vi.waitFor(() => expect(frame(h)).toContain("[ ] Review Points"));
  press("/", "Review Points", enter, " ");
  const checked = frame(h);
  expect(checked).toContain("› [x] Review Points");
  press("m", "alternate");
  expect(frame(h)).toContain("Thinking: medium");
  expect(frame(h)).toContain("Applies to this run only.");
  press(thinking, esc); await pickerClosed(h);
  expect(frame(h)).toBe(checked);
  press("m", "alternate", thinking, enter, enter); // Only the first Enter is handled while the picker closes.
  await pickerClosed(h);
  expect(frame(h)).toMatch(/An alternate .*… · high/);
  expect(frame(h)).toContain("› [x] Review Points");
  press("m", "fake-chat", enter); await pickerClosed(h);
  expect(frame(h)).toContain("Fake Chat · low");
  press("m", "alternate");
  expect(frame(h)).toContain("Thinking: high");
  press(enter); await pickerClosed(h);
  expect(frame(h)).toContain("› [x] Review Points");
  const stagedMenu = frame(h);
  expect(stagedMenu).toContain("w Workspace");
  press("w");
  expect(frame(h)).toMatch(/Prompt list.*│.*Original prompt/);
  expect(frame(h)).toMatch(/Check the cache.* · In Pi editor/);
  expect(frame(h)).toContain(`│ ${draft}`);
  expect(frame(h)).toContain("Enter Continue draft · Tab Read · n New draft · p Preferences · b Storage · Esc Back to draft");
  expect(frame(h)).not.toMatch(/No current prompts\.|Unsent/);
  press(enter);
  expect(frame(h)).toBe(stagedMenu);
  press("w", esc);
  expect(frame(h)).toBe(stagedMenu);
  expect(frame(h)).toContain("› [x] Review Points");
  expect(h.getEditor()).toBe(draft);
  expect(await snapshot(h, handle)).toMatchObject({ tasks: [], runs: [] });
  expect(h.complete).not.toHaveBeenCalled();
  press(enter, enter, enter);
  await vi.waitFor(() => expect(frame(h)).toContain("Refined prompt"));
  expect(h.complete).toHaveBeenCalledExactlyOnceWith(alternate, expect.anything(), expect.objectContaining({ reasoning: "high" }));
  const packet = JSON.parse(h.complete.mock.calls[0]![1].messages[0].content[0].text);
  expect(packet).toMatchObject({ draft, result_note_requests: [{ id: "r1", instruction: expect.stringContaining("unresolved choices") }] });
  expect(packet).not.toHaveProperty("editing_instruction");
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
  expect(frame(h)).toContain("Result notes");
  press("w");
  expect(frame(h)).toContain("1 prompt · 1 run");
  expect(frame(h)).toContain("Another draft · In Pi editor");
  expect(frame(h)).toContain("Enter Continue draft");
  press("\x1b[B");
  expect(frame(h)).toContain("Enter Inspect");
  expect(frame(h)).toContain(draft);
  press("\x1b[B");
  expect(frame(h)).toContain("Refined prompt");
  expect(frame(h)).toContain("Esc Back to draft");
  press(esc);
  press(enter); await vi.waitFor(() => expect(h.complete).toHaveBeenCalledTimes(2));
  expect(h.complete.mock.calls[1]![0]).toBe(base);
  press(esc); await another;
});

it("puts the editor draft above Earlier without capturing it, and keeps New draft independent", async () => {
  const h = await makeHarness();
  h.setEditorText("Previous question");
  await trigger(h);
  await h.handlers.get("message_start")![0]!({ message: { role: "user", content: "Previous question" } }, h.context);
  const handle = await hello(h);
  const before = await snapshot(h, handle);
  expect(before.tasks).toMatchObject([{ archived: true, excerpt: "Previous question" }]);
  const editorDraft = "检查缓存\nKeep examples intact";
  h.setEditorText(editorDraft); h.holdPanel();
  const press = (...keys: string[]) => keys.forEach(h.panelInput);
  const view = open(h);
  press("w");
  const list = frame(h);
  expect(list).toMatch(/检查缓存 · In Pi editor[\s\S]*▸ Earlier/);
  expect(list).toContain("│ Keep examples intact");
  expect(list).toContain("Enter Continue draft");
  press("\x1b[B");
  expect(frame(h)).toContain("Enter Expand");
  expect(frame(h)).not.toMatch(/Original prompt|Keep examples intact/);
  press(enter);
  expect(frame(h)).toContain("Previous question");
  press("\x1b[A");
  expect(frame(h)).toContain("Enter Continue draft");
  press("?");
  expect(frame(h)).toMatch(/Enter\s+Continue draft/);
  press(esc);
  expect(frame(h)).toContain("Enter Continue draft");
  press("n");
  expect(frame(h)).toContain("Edit original prompt");
  expect(frame(h)).not.toContain("检查缓存");
  press(esc);
  expect(frame(h)).toContain("Enter Continue draft");
  expect((await snapshot(h, handle)).tasks).toEqual(before.tasks);
  press("n", "Independent draft", "\x13");
  expect(frame(h)).toContain("Unsent · Independent draft");
  expect(frame(h)).toContain("Enter Optimize");
  const after = await snapshot(h, handle);
  expect(after.tasks).toHaveLength(2);
  expect(after.tasks).toContainEqual(expect.objectContaining({ archived: false, excerpt: "Independent draft" }));
  expect(after.runs).toEqual(before.runs);
  press(esc, esc); await view;

  const direct = h.command("", h.context);
  expect(frame(h)).not.toMatch(/In Pi editor|Continue draft/);
  expect(frame(h)).toContain("Esc Close");
  press(esc); await direct;
  expect(h.getEditor()).toBe(editorDraft);
  expect(h.complete).toHaveBeenCalledOnce();
  expect(h.editorWrites).toEqual([]);
});

it("can select a non-thinking model without a default, and keeps it until branch exit", async () => {
  const h = await makeHarness({ configureModel: false, reasoning: true, thinkingLevel: "high" });
  const { plain } = addModels(h);
  const initial = await hello(h);
  h.holdPanel(); h.setEditorText(draft);
  let view = open(h);
  expect(frame(h)).toContain("No optimizer model");
  expect(frame(h)).toContain("No optimizer model");
  expect(frame(h)).not.toMatch(/Refine draft|Change model/);
  h.panelInput(enter);
  expect(frame(h)).toContain("Optimizer model · This draft");
  expect(h.complete).not.toHaveBeenCalled();
  h.panelInput("plain");
  expect(frame(h)).toContain("not supported by this model");
  h.panelInput(thinking); h.panelInput(enter);
  await pickerClosed(h);
  expect(frame(h)).toContain("Plain model · off");
  expect(frame(h)).toContain("Enter Refine");
  expect(frame(h)).toContain("Space Toggle");
  h.panelInput(esc); await view;
  expect(await snapshot(h, initial)).toMatchObject({ tasks: [], runs: [] });
  expect(h.getEditor()).toBe(draft);
  view = open(h);
  expect(frame(h)).toContain("Plain model · off");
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

it("prepares the next new draft in Quick Empty, keeps choices on admission failure, and consumes them once", async () => {
  const h = await makeHarness({ reasoning: true, thinkingLevel: "low" });
  const { alternate, base, plain } = addModels(h);
  const store = new PreferenceStore(h.agentDir, h.context.cwd);
  await store.save("global", { name: "Saved fixture", body: "Keep the public examples." });
  const handle = await hello(h);
  const configFile = join(h.agentDir, "prompt-refine.json");
  const config = await readFile(configFile, "utf8");
  h.holdPanel(); h.setEditorText("  ");
  const press = (...keys: string[]) => keys.forEach(h.panelInput);
  let view = open(h);
  expect(frame(h)).toContain("No prompt to refine yet.");
  expect(frame(h)).not.toContain("Enter Refine");
  press(enter, "r");
  await vi.waitFor(() => expect(frame(h)).toContain("[ ] Saved fixture"));
  press(" ", esc);
  await vi.waitFor(() => expect(frame(h)).toContain("[ ] Review Points"));
  press("/", "Review Points", enter, " ", "t", "Bound to the next draft.", "\x13", "m", "alternate", thinking, enter);
  await pickerClosed(h);
  expect(frame(h)).toContain("Bound to the next draft.");
  expect(frame(h)).toContain("1 saved");
  expect(frame(h)).toContain("[x] Review Points");
  expect(frame(h)).toContain(" · medium");
  press("w");
  expect(frame(h)).toContain("Esc Back");
  expect(frame(h)).not.toMatch(/In Pi editor|Continue draft|Unsent/);
  press(esc);
  expect(frame(h)).toContain("Bound to the next draft.");
  expect(await snapshot(h, handle)).toMatchObject({ tasks: [], runs: [] });
  expect(h.complete).not.toHaveBeenCalled();
  press(esc); await view;

  view = open(h);
  await vi.waitFor(() => expect(frame(h)).toContain("[x] Review Points"));
  press(esc); await view;
  h.setEditorText(draft);
  view = open(h);
  await vi.waitFor(() => expect(frame(h)).toContain("[x] Review Points"));
  vi.mocked(h.context.modelRegistry.getAvailable).mockReturnValue([base, plain]);
  press(enter);
  expect(frame(h)).toContain("Optimizer model is missing or unavailable");
  expect(frame(h)).toContain("Bound to the next draft.");
  expect(frame(h)).toContain("[x] Review Points");
  expect(await snapshot(h, handle)).toMatchObject({ tasks: [], runs: [] });
  expect(h.complete).not.toHaveBeenCalled();

  vi.mocked(h.context.modelRegistry.getAvailable).mockReturnValue([base, alternate, plain]);
  press(enter);
  await vi.waitFor(() => expect(frame(h)).toContain("Ready"));
  expect(h.complete).toHaveBeenCalledExactlyOnceWith(alternate, expect.anything(), expect.objectContaining({ reasoning: "medium" }));
  const packet = JSON.parse(h.complete.mock.calls[0]![1].messages[0].content[0].text);
  expect(packet).toMatchObject({ draft, result_note_requests: [{ instruction: expect.stringContaining("unresolved choices") }] });
  expect(packet.editing_instruction).toContain("Keep the public examples.");
  expect(packet.editing_instruction).toContain("Bound to the next draft.");
  press(esc); await view;
  h.setEditorText("An independent draft");
  view = open(h);
  await vi.waitFor(() => expect(frame(h)).toContain("[ ] Review Points"));
  expect(frame(h)).toContain("Fake Chat · low");
  expect(frame(h)).not.toMatch(/Bound to the next draft|1 saved/);
  press(esc); await view;
  expect(await readFile(configFile, "utf8")).toBe(config);
  expect(h.editorWrites).toEqual([]);
  expect(h.sent).toEqual([]);
});

it("keeps a note toggled immediately before leaving Quick Empty", async () => {
  const h = await makeHarness();
  h.holdPanel(); h.setEditorText("");
  let view = open(h);
  h.panelInput(" "); h.panelInput(esc); await view;
  h.setEditorText(draft);
  view = open(h);
  await vi.waitFor(() => expect(frame(h)).toContain("[x] Domain Terminology"));
  h.panelInput(esc); await view;
  expect(h.complete).not.toHaveBeenCalled();
});

it("keeps prepared options separate from matches before opening Quick and while staging a new draft", async () => {
  const h = await makeHarness({ reasoning: true, thinkingLevel: "low" });
  const { alternate, base } = addModels(h);
  const handle = await hello(h);
  await trigger(h);
  const prior = await snapshot(h, handle);
  h.holdPanel(); h.setEditorText("");
  const press = (...keys: string[]) => keys.forEach(h.panelInput);
  let view = open(h);
  press("m", "alternate", enter); await pickerClosed(h);
  press(esc); await view;

  h.setEditorText("Draft A");
  view = open(h);
  expect(frame(h)).toContain("Refined prompt");
  expect(h.notifications.at(-1)).toContain("Prepared choices kept for the next new draft");
  expect(await snapshot(h, handle)).toMatchObject({ tasks: prior.tasks, runs: prior.runs });
  expect(h.complete).toHaveBeenCalledOnce();
  press(esc); await view;

  h.setEditorText(draft);
  view = open(h);
  expect(frame(h)).toContain("An alternate Optimizer");
  // A matching run admitted elsewhere must neither consume nor mutate the staged choices.
  await trigger(h);
  expect(h.complete.mock.calls[1]![0]).toBe(base);
  expect(frame(h)).toContain("An alternate Optimizer");
  press(enter); await vi.waitFor(() => expect(frame(h)).toContain("Ready"));
  expect(h.complete.mock.calls[2]![0]).toBe(alternate);
  expect((await snapshot(h, handle)).tasks).toHaveLength(3);
  press(esc); await view;
});

it("keeps bound draft options on q and discards only after confirmation", async () => {
  const h = await makeHarness();
  h.holdPanel(); h.setEditorText(draft);
  let view = open(h);
  ["t", "Keep the examples", "\x13", "q"].forEach(h.panelInput); await view;
  view = open(h);
  expect(frame(h)).toContain("Keep the examples");
  h.panelInput("d"); expect(frame(h)).toContain("Discard draft options?");
  h.panelInput(esc); expect(frame(h)).toContain("Keep the examples");
  h.panelInput("d"); h.panelInput("y"); await view;
  view = open(h);
  expect(frame(h)).not.toContain("Keep the examples");
  expect(h.getEditor()).toBe(draft);
  expect(h.complete).not.toHaveBeenCalled();
  h.panelInput(esc); await view;
});

it.each(["discard", "cancel", "session_before_tree", "session_before_switch", "message_start", "bound draft cancel"] as const)(
  "clears prepared requirements on %s", async boundary => {
    const h = await makeHarness();
    h.holdPanel(); h.setEditorText("");
    const view = open(h);
    ["t", "Temporary choice", "\x13", ...(boundary === "discard" ? ["d", "y"] : [esc])].forEach(h.panelInput);
    await view;
    if (boundary === "cancel") await h.command("cancel", h.context);
    else if (boundary === "session_before_tree" || boundary === "session_before_switch") {
      await h.handlers.get(boundary)![0]!({}, h.context);
    } else if (boundary === "message_start") {
      await h.handlers.get(boundary)![0]!({ message: { role: "user", content: "Other prompt" } }, h.context);
    } else if (boundary === "bound draft cancel") {
      h.setEditorText(draft);
      const first = open(h);
      expect(frame(h)).toContain("Temporary choice");
      h.panelInput(esc); await first;
    }
    h.setEditorText("Different draft");
    const independent = open(h);
    expect(frame(h)).not.toContain("Temporary choice");
    h.panelInput(esc); await independent;
    expect(h.complete).not.toHaveBeenCalled();
  });
