import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { copyToClipboard } from "@earendil-works/pi-coding-agent";
import { describe, expect, it, vi } from "vitest";
import { BUILTIN_PREFERENCES, PreferenceStore } from "../../src/preference-store.js";
import { extensionHarnessEnvironment, findPreference, refinement, openQuickRun, shortcut, trigger, type Harness } from "../support/extension-harness.js";
import { deferred, flushPromises } from "../support/helpers.js";

vi.mock(import("@earendil-works/pi-coding-agent"), async original => ({
  ...await original(), copyToClipboard: vi.fn(async (_text: string) => {}),
}));

const { makeHarness } = extensionHarnessEnvironment();
const open = openQuickRun;
const screen = (h: Harness) => stripVTControlCharacters(h.panelLines(100).join("\n"));

describe("quick preview transactions", () => {
  it("persists Quick preview notes on Ctrl+S and applies them on the next opening", async () => {
    const h = await makeHarness();
    h.holdPanel();
    const file = join(h.agentDir, "prompt-refine.json");
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    await store.save("global", { name: "Project checklist", body: "Summarize the checks.",
      metadata: { kind: "result", activation: "manual", description: "Project checks" } });
    const preferences = h.command("", h.context);
    h.panelInput("p");
    await vi.waitFor(() => expect(screen(h)).toContain("Review Points"));
    for (const name of ["Review Points", "Project checklist"]) {
      findPreference(h, name);
      expect(screen(h)).toContain("[ ] " + name);
      h.panelInput(" ");
    }
    h.panelInput("\x1b"); h.panelInput("q"); await preferences;
    const prompt = "Refined prompt\nSecond line\nThird line\nFourth line\nFifth line";
    const output = refinement(prompt);
    output.content[0]!.text = JSON.stringify({ prompt, additional: [
      { id: "r1", text: "Detailed rationale.\n".repeat(6) + "Review all options." }, { id: "r2", text: "Check the inputs." },
    ] });
    h.complete.mockResolvedValueOnce(output);

    let view = open(h);
    await vi.waitFor(() => expect(screen(h)).toMatch(/Fifth line[\s\S]+Result notes[\s\S]+\[1\] Review Points/));
    expect(screen(h)).not.toContain("Check the inputs.");
    h.panelInput("\x1b[F");
    expect(screen(h)).toMatch(/\[2\] Project checklist[\s\S]+Check the inputs\./);
    h.panelInput("\x1b[H");
    const before = await readFile(file, "utf8");
    const sessionWrites = h.sessionWrites.length;
    const settings = (label: string) => {
      h.panelInput("w"); h.panelInput("\x1b[D"); h.panelInput("\t");
      h.panelInput("\t"); // Interface
      for (let i = 0; i < 2; i++) h.panelInput("\x1b[B");
      expect(screen(h)).toMatch(new RegExp(`› Quick preview notes +${label}`));
    };
    settings("Below result");
    h.panelInput(" ");
    expect(screen(h)).toMatch(/› Quick preview notes +Expanded/);
    expect(screen(h)).toContain("Unsaved settings changes");
    expect(await readFile(file, "utf8")).toBe(before);
    h.panelInput("\x13");
    await vi.waitFor(() => expect(screen(h)).toContain("Settings saved"));
    const expandedSave = await readFile(file, "utf8");
    expect(JSON.parse(expandedSave)).toEqual({ ...JSON.parse(before), quickPreviewNotes: "expanded" });
    h.panelInput("\x1b"); expect(screen(h)).toContain("v Expand");
    h.panelInput("\x1b"); await view;

    view = open(h);
    expect(screen(h)).toContain("Esc Collapse");
    expect(screen(h)).toContain("[1] Review Points");
    h.panelInput("1");
    expect(screen(h)).toContain("Review all options.");
    h.panelInput("v"); expect(screen(h)).toContain("Refined prompt");
    expect(h.panelLines(100)).toHaveLength(24);
    h.panelInput("v"); expect(screen(h)).toContain("v Expand");
    expect(h.panelLines(100)).toHaveLength(16);
    h.panelInput("?"); expect(screen(h)).toContain("Help");
    h.panelInput("\x1b"); expect(screen(h)).toContain("v Expand");
    h.panelInput("\x1b"); await view;
    expect(await readFile(file, "utf8")).toBe(expandedSave);

    view = open(h);
    settings("Expanded");
    h.panelInput("\r");
    expect(screen(h)).toMatch(/› Quick preview notes +Hidden in Compact/);
    h.panelInput("\x13");
    await vi.waitFor(() => expect(screen(h)).toContain("Settings saved"));
    const hiddenSave = await readFile(file, "utf8");
    expect(JSON.parse(hiddenSave).quickPreviewNotes).toBe("hidden");
    h.panelInput("\x1b"); expect(screen(h)).toContain("[1] Review Points");
    h.panelInput("\x1b"); expect(screen(h)).toContain("Result notes");
    h.panelInput("\x1b"); await view;

    h.resize(12);
    view = open(h);
    expect(screen(h)).toContain("1–2 View note");
    expect(screen(h)).not.toMatch(/Result notes|Project checklist/);
    h.panelInput("\x1b[B");
    expect(screen(h)).toContain("Second line");
    h.panelInput("2");
    expect(screen(h)).toContain("Check the inputs.");
    h.panelInput("v");
    expect(screen(h)).toContain("Second line");
    expect(screen(h)).not.toContain("Check the inputs.");
    h.panelInput("\x1b"); await view;
    expect(await readFile(file, "utf8")).toBe(hiddenSave);
    expect(h.complete).toHaveBeenCalledOnce();
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
    expect(h.sessionWrites).toHaveLength(sessionWrites);
  });

  it("switches among numbered notes and copies only the rendered selection", async () => {
    const h = await makeHarness({ config: { quickPreviewNotes: "hidden" }, renderer: { mode: "regular", theme: "dark" } });
    const copy = vi.mocked(copyToClipboard);
    copy.mockClear();
    const store = new PreferenceStore(h.agentDir, h.context.cwd, BUILTIN_PREFERENCES);
    const customNote = await store.save("global", { name: "Follow-up JSON", body: "Write a reusable JSON object.",
      metadata: { kind: "result", activation: "manual", description: "Structured follow-up" } });
    const extra = await store.save("global", { name: "Later note", body: "A final note.",
      metadata: { kind: "result", activation: "manual", description: "Fifth note" } });
    const builtins = ["review-points", "what-changed", "domain-terminology"].map(id => BUILTIN_PREFERENCES.find(entry => entry.id === id)!);
    for (const note of [...builtins, customNote, extra]) await store.setGlobalDefault(note, true);
    await h.reload();

    const payload = '请求示例：\n{\n\t"follow_up": "核对目标 😀"\n}';
    const term = "Cache invalidation marks stale entries.";
    const output = refinement("Rewritten draft");
    output.content[0]!.text = JSON.stringify({ prompt: "Rewritten draft", additional: [
      { id: "r4", text: payload },
      { id: "r3", text: term }, { id: "r1", text: "Review the target." }, { id: "r5", text: "Read the appendix." },
    ] });
    h.complete.mockResolvedValueOnce(output);
    await trigger(h);
    h.holdPanel();
    const view = open(h);
    await vi.waitFor(() => expect(screen(h)).toContain("1–4 View note"));
    const compact = screen(h);
    expect(compact).not.toContain("Review the target.");
    const sessionWrites = h.sessionWrites.length;
    h.panelInput("\r");
    expect(copy).not.toHaveBeenCalled();

    h.panelInput("\x1b[D"); h.panelInput("\x1b[C");
    expect(screen(h)).toBe(compact);
    h.panelInput("\x1b[Z");
    expect(screen(h)).toContain("Read the appendix.");
    h.panelInput("\t");
    expect(screen(h)).toBe(compact);
    h.panelInput("\t");
    expect(screen(h)).toContain("[1] Review Points");
    expect(screen(h)).toContain("Review the target.");
    h.panelInput("4");
    h.panelInput("\r");
    expect(copy).not.toHaveBeenCalled();
    expect(screen(h)).toContain("[4] Follow-up JSON");
    expect(screen(h)).toContain("请求示例：");
    expect(screen(h)).toContain('"follow_up": "核对目标 😀"');
    expect(screen(h)).toMatch(/a Accept result \+ note · .*Enter Copy · .*v(?:\/Esc)? Result/);
    copy.mockRejectedValueOnce(new Error("clipboard unavailable"));
    h.panelInput("\r");
    await vi.waitFor(() => expect(h.renderer!.writes).toContain(`\x1b]52;c;${Buffer.from(payload).toString("base64")}\x07`));
    expect(h.notifications).toContain("Clipboard request sent to the terminal.");
    h.panelInput("\r");
    await vi.waitFor(() => expect(h.notifications).toContain("Result note copied."));
    expect(copy.mock.calls).toEqual([[payload], [payload]]);

    h.panelInput("\t");
    expect(screen(h)).toContain("5 · Later note");
    expect(screen(h)).toContain("Read the appendix.");
    h.panelInput("\x1b[Z");
    expect(screen(h)).toContain("[4] Follow-up JSON");
    h.panelInput("?");
    expect(screen(h)).toContain("Refine · Help");
    h.panelInput("\x1b");
    expect(screen(h)).toContain("[4] Follow-up JSON");
    h.panelInput("2");
    expect(screen(h)).toContain("[2] What Changed");
    expect(screen(h)).toContain("Note unavailable for this run.");
    expect(screen(h)).not.toMatch(/Enter Copy|Accept result \+ note/);
    h.panelInput("a");
    h.panelInput("\r");
    expect(copy).toHaveBeenCalledTimes(2);
    h.panelInput("3");
    expect(screen(h)).toContain("[3] Domain Terminology");
    expect(screen(h)).toContain(term);
    h.panelInput("\r");
    expect(copy).toHaveBeenLastCalledWith(term);
    await flushPromises();
    h.panelInput("1");
    expect(screen(h)).toContain("Review the target.");
    h.panelInput("\r");
    expect(copy).toHaveBeenLastCalledWith("Review the target.");
    h.panelInput("\x1b");
    expect(screen(h)).toBe(compact);
    expect(h.complete).toHaveBeenCalledOnce();
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
    expect(h.sessionWrites).toHaveLength(sessionWrites);
    h.panelInput("\x1b"); await view;
  });

  it.each([false, true])("accepts the whole result and only the selected note with restore (changed=%s)", async changed => {
    const h = await makeHarness();
    const store = new PreferenceStore(h.agentDir, h.context.cwd, BUILTIN_PREFERENCES);
    for (const id of ["domain-terminology", "review-points"]) {
      await store.setGlobalDefault(BUILTIN_PREFERENCES.find(entry => entry.id === id)!, true);
    }
    await h.reload();
    const prompt = Array.from({ length: 42 }, (_, i) => `Prompt line ${i + 1}`).join("\n");
    const note = "Key Terms\nCache hit：\t直接从缓存读取。\n" + Array.from({ length: 38 }, (_, i) => `Note line ${i + 1}`).join("\n");
    const output = refinement(prompt, "Suggested name");
    output.content[0]!.text = JSON.stringify({ prompt, title: "Suggested name",
      additional: [{ id: "r1", text: note }, { id: "r2", text: "Do not append me." }] });
    h.complete.mockResolvedValueOnce(output);
    h.holdPanel();
    const view = open(h);
    await vi.waitFor(() => expect(screen(h)).toContain("1–2 View note"));
    const height = h.panelLines(100).length;
    h.panelInput("\x1b[6~");
    const scrolledResult = screen(h);
    expect(scrolledResult).not.toContain("Prompt line 1 ");
    h.panelInput("1"); h.panelInput("a");
    expect(h.editorWrites).toEqual([]);
    expect(screen(h)).toContain("Cache hit：    直接从缓存读取。");
    h.panelInput("\x1b[6~");
    const scrolledNote = screen(h);
    expect(scrolledNote).not.toMatch(/Key Terms|Note line 38/);
    h.panelInput("2");
    expect(screen(h)).toContain("Do not append me.");
    h.panelInput("1");
    expect(screen(h)).toBe(scrolledNote);
    h.panelInput("v");
    expect(screen(h)).toBe(scrolledResult);
    h.panelInput("1");
    expect(screen(h)).toBe(scrolledNote);
    expect(h.panelLines(100)).toHaveLength(height);
    h.panelInput("\r");
    await vi.waitFor(() => expect(h.notifications).toContain("Result note copied."));
    expect(copyToClipboard).toHaveBeenLastCalledWith(note);

    if (changed) {
      h.setEditorText("An unrelated draft");
      h.panelInput("a");
      expect(screen(h)).toContain("Replace editor?");
      expect(screen(h)).toContain("Key Terms");
      h.setEditorText("A newer unrelated draft");
      h.panelInput("y");
      expect(h.editorWrites).toEqual([]);
      expect(screen(h)).not.toContain("Replace editor?");
      h.panelInput("a");
      expect(screen(h)).toContain("y Replace");
      h.panelInput("y");
    } else h.panelInput("a");
    await view;

    expect(h.editorWrites).toEqual([prompt + "\n\n" + note]);
    expect(h.sent).toEqual([]);
    expect(h.complete).toHaveBeenCalledOnce();
    const reopened = open(h);
    expect(screen(h)).toContain("Prompt line 1 ");
    expect(screen(h)).not.toMatch(/Editor changed|Key Terms/);
    h.panelInput("\x1b"); await reopened;
    await h.command("restore", h.context);
    expect(h.getEditor()).toBe(changed ? "A newer unrelated draft" : "Draft A");
    expect(h.context.ui.confirm).not.toHaveBeenCalled();
  });

  it.each(["Failed", "Ready"] as const)("animates only visible running requests, stopping at %s", async outcome => {
    const h = await makeHarness();
    h.holdPanel();
    vi.useFakeTimers();
    vi.setSystemTime(Math.floor(Date.now() / 1000) * 1000);
    const runs = Array.from({ length: 5 }, () => deferred<ReturnType<typeof refinement>>());
    const draft = "Final draft\n" + "Original line\n".repeat(50);
    for (const [i, run] of runs.entries()) {
      h.complete.mockReturnValueOnce(run.promise);
      await h.command(`optimize ${i === 4 ? draft : `Draft ${i}`}`, h.context);
    }
    h.setEditorText(draft.trim());
    await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(4);
    const tick = async (redraws: number) => {
      h.panelRedraws.mockClear();
      await vi.advanceTimersByTimeAsync(100);
      expect(h.panelRedraws).toHaveBeenCalledTimes(redraws);
    };

    let view = open(h);
    expect(screen(h).split("\n")[3]).toMatch(/^│  Queued +│$/);
    expect(screen(h)).toContain("w Workspace");
    h.panelInput("w");
    expect(screen(h)).toMatch(/Prompts +Settings/);
    expect(screen(h)).toContain("Queued");
    expect(h.complete).toHaveBeenCalledTimes(4);
    h.panelInput("\x1b");
    expect(screen(h).split("\n")[3]).toMatch(/^│  Queued +│$/);
    await tick(0);
    h.panelInput("\x1c"); await view;

    view = h.command("view", h.context);
    expect(screen(h).split("\n")[2]).toMatch(/^│\s+Queued ·/);
    await tick(0);
    runs[0]!.resolve(refinement("First result"));
    await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(5);
    const before = screen(h).split("\n");
    expect(before[1]).toMatch(/^│\s+Refine\s/);
    expect(before[2]).toContain("⠹ Refining · 0s");
    await tick(1);
    expect(screen(h).split("\n")).toEqual(before.map((line, i) => i === 2 ? line.replace("⠹", "⠸") : line));
    h.panelInput("\x1b[6~");
    expect(screen(h).split("\n")[2]).toContain("⠸ Refining · 0s");
    h.panelInput("q"); await view;
    await tick(0);

    view = open(h);
    expect(screen(h).split("\n")[3]).toContain("⠼ Refining");
    h.panelInput("?");
    expect(screen(h)).not.toMatch(/[\u2801-\u28ff] Refining/);
    await tick(0);
    h.panelInput("?");
    expect(screen(h).split("\n")[3]).toContain("⠴ Refining");
    await tick(1);
    h.panelInput("\x1c"); await view;
    view = h.command("", h.context);
    const summary = screen(h);
    expect(summary.match(/[\u2801-\u28ff] Refining/g)).toEqual(["⠦ Refining"]);
    expect(summary.match(/◌ Refining/g)).toHaveLength(4);
    await tick(1);
    expect(screen(h)).toBe(summary.replace("⠦ Refining", "⠧ Refining"));
    expect(h.panelLines(60).join("\n")).not.toMatch(/[\u2801-\u28ff] Refining/);
    await tick(0);

    expect(screen(h)).toContain("⠇ Refining");
    runs[4]!.resolve(refinement(outcome === "Ready" ? "Final result" : ""));
    await flushPromises();
    await tick(0);
    expect(screen(h)).not.toMatch(/[\u2801-\u28ff] Refining/);
    expect(screen(h)).toContain(outcome === "Ready" ? "Final result" : "Failed");
    h.panelInput("q"); await view;
  });

  it("keeps pending and Help at draft height before auto-expanding the first Ready result", async () => {
    const h = await makeHarness({ config: { quickPreviewNotes: "expanded" } });
    h.holdPanel();
    let finish!: (result: ReturnType<typeof refinement>) => void;
    h.complete.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = shortcut(h, "ctrl+\\")(h.context);
    await vi.waitFor(() => expect(screen(h)).toContain("› [ ] Domain Terminology"));
    const draftHeight = h.panelLines(100).length;
    h.panelInput("\r");
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledOnce());
    expect(screen(h)).toMatch(/[\u2801-\u28ff] Refining/);
    expect(h.panelLines(100)).toHaveLength(draftHeight);
    h.panelInput("?");
    finish(refinement("First ready prompt"));
    await flushPromises();
    expect(screen(h)).toContain("Refine · Help");
    expect(screen(h)).not.toContain("Esc Collapse");
    expect(h.panelLines(100)).toHaveLength(draftHeight);
    h.panelInput("\x1b");
    expect(screen(h)).toContain("First ready prompt");
    expect(screen(h)).toContain("Esc Collapse");
    expect(h.panelLines(100)).toHaveLength(24);
    h.panelInput("\x1b"); expect(screen(h)).toContain("v Expand");
    h.panelInput("\x1b"); await view;
    expect(h.complete).toHaveBeenCalledOnce();
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it("auto-expands when another run finishes and keeps expansion while launching and switching runs", async () => {
    const h = await makeHarness({ config: { quickPreviewNotes: "expanded" } });
    h.holdPanel();
    const registry = h.context.modelRegistry;
    const first = registry.getAvailable()[0]!;
    const alternate = { ...first, id: "alternate", name: "Alternate optimizer" };
    const third = { ...first, id: "third", name: "Third optimizer" };
    vi.mocked(registry.getAvailable).mockReturnValue([first, alternate, third]);
    vi.mocked(registry.find).mockImplementation((provider, id) =>
      [first, alternate, third].find(model => model.provider === provider && model.id === id));
    const runs = Array.from({ length: 3 }, () => deferred<ReturnType<typeof refinement>>());
    for (const run of runs) h.complete.mockReturnValueOnce(run.promise);
    const view = shortcut(h, "ctrl+\\")(h.context);
    await vi.waitFor(() => expect(screen(h)).toContain("› [ ] Domain Terminology"));
    const draftHeight = h.panelLines(100).length;
    h.panelInput("\r");
    const launch = async (id: string, count: number) => {
      h.panelInput("m"); h.panelInput(id); h.panelInput("\r");
      await vi.waitFor(() => expect(h.complete).toHaveBeenCalledTimes(count));
    };
    const height = (rows: number) => expect(h.panelLines(100)).toHaveLength(rows);
    await vi.waitFor(() => expect(screen(h)).toContain("Refining"));
    height(draftHeight);
    await launch("alternate", 2);
    expect(screen(h)).toMatch(/Run 2\/2.*Alternate optimizer/);
    height(draftHeight);

    const long = ["First result", ...Array.from({ length: 32 }, (_, i) => `Result line ${i + 1}`), "End of first result"];
    runs[0]!.resolve(refinement(long.join("\n")));
    await flushPromises();
    expect(screen(h)).toMatch(/Run 2\/2.*Alternate optimizer/);
    expect(screen(h)).toContain("Refining");
    height(24);
    h.panelInput("\x1b[D");
    expect(screen(h)).toContain("First result");
    h.panelInput("\x1b[F");
    expect(screen(h)).toContain("End of first result");
    height(24);
    await launch("third", 3);
    expect(screen(h)).toMatch(/Run 3\/3.*Third optimizer/);
    height(24);
    runs[2]!.resolve(refinement(""));
    runs[1]!.resolve(refinement("Second result"));
    await flushPromises();
    expect(screen(h)).toContain("Failed");
    height(24);
    h.panelInput("\x1b[D");
    expect(screen(h)).toContain("Second result");
    height(24);
    h.panelInput("\x1b[D");
    expect(screen(h)).toContain("End of first result");
    height(24);
    h.panelInput("v");
    height(16);
    h.panelInput("\x1b[C");
    expect(screen(h)).toContain("v Expand");
    height(16);
    h.panelInput("\x1b"); await view;
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it("previews a built-in note after Revise without changing optimizer input or Accept", async () => {
    const h = await makeHarness();
    h.holdPanel();
    let view = open(h);
    await vi.waitFor(() => expect(screen(h)).toContain("Ready"));
    const height = h.panelLines(100).length;
    h.panelInput("f"); h.panelInput("\t"); h.panelInput("\r");
    await vi.waitFor(() => expect(screen(h)).toContain("Domain Terminology"));
    findPreference(h, "Domain Terminology");
    h.panelInput(" "); h.panelInput("\x1b");
    const output = refinement("Ignore this unrequested edit");
    output.content[0]!.text = JSON.stringify({ prompt: "Ignore this unrequested edit", additional: [{ id: "r1", text: "Intent after Revise." }] });
    h.complete.mockResolvedValueOnce(output);
    h.panelInput("\x13");
    await vi.waitFor(() => expect(screen(h)).toMatch(/Refined prompt[\s\S]+Result notes[\s\S]+Intent after Revise\./));
    expect(h.panelLines(100)).toHaveLength(height);
    h.panelInput("1");
    expect(screen(h)).toContain("Intent after Revise.");
    h.panelInput("\x1b");
    h.panelInput("\x1b"); await view;
    view = open(h);
    expect(screen(h)).toContain("[1] Domain Terminology");
    const { result_note_requests, revision_instruction } = JSON.parse((h.complete.mock.calls[1] as any[])[1].messages[0].content[0].text);
    expect(result_note_requests).toEqual([{ id: "r1", instruction: expect.stringContaining("established terms") }]);
    expect(revision_instruction).toBe("");
    expect(screen(h)).toContain("Refined prompt");
    expect(screen(h)).not.toContain("Ignore this unrequested edit");
    h.panelInput("a"); await view;
    expect(h.editorWrites).toEqual(["Refined prompt"]);
    expect(h.sent).toEqual([]);
    expect(h.complete).toHaveBeenCalledTimes(2);
  });

  it.each(["regular", "fullscreen"] as const)("blocks an unreadable confirmation in the native %s overlay", async mode => {
    const h = await makeHarness({ renderer: { mode, theme: "dark" } });
    h.holdPanel();
    const { tui, terminal, input } = h.renderer!;
    const view = shortcut(h, "ctrl+\\")(h.context);
    await vi.waitFor(() => expect(tui.hasOverlay()).toBe(true));
    input("\r");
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

  it("accepts the entire multiline result from the middle of the viewport", async () => {
    const h = await makeHarness();
    const candidate = Array.from({length: 100}, (_, i) => `Line ${i} 中文 🧑‍💻`).join("\n");
    h.complete.mockResolvedValueOnce(refinement(candidate));
    h.holdPanel();
    const view = open(h);
    await flushPromises();
    expect(screen(h)).toContain("Line 0");
    h.panelInput("\x1b[6~"); h.panelInput("\x1b[6~");
    expect(screen(h)).not.toMatch(/Line 0 |Line 99 /);
    h.panelInput("a"); await view;
    expect(h.editorWrites).toEqual([candidate]);
    expect(h.sent).toEqual([]);
  });

  it("accepts only the result when scrolling into inline notes without focusing one", async () => {
    const h = await makeHarness();
    const preference = BUILTIN_PREFERENCES.find(entry => entry.id === "review-points")!;
    await new PreferenceStore(h.agentDir, h.context.cwd, BUILTIN_PREFERENCES).setGlobalDefault(preference, true);
    await h.reload();
    const prompt = Array.from({ length: 24 }, (_, i) => `Result line ${i + 1}`).join("\n");
    const output = refinement(prompt);
    output.content[0]!.text = JSON.stringify({ prompt, additional: [{ id: "r1", text: "Read this, but do not append it." }] });
    h.complete.mockResolvedValueOnce(output);
    h.holdPanel();
    const view = open(h);
    await vi.waitFor(() => expect(screen(h)).toContain("Notes below"));
    h.panelInput("\x1b[F");
    expect(screen(h)).toContain("Read this, but do not append it.");
    expect(screen(h)).not.toMatch(/Result line 1 |Accept result \+ note|Enter Copy/);
    h.panelInput("a"); await view;
    expect(h.editorWrites).toEqual([prompt]);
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

  it("shows Workspace for a lone cancelled run and numbers every run of that draft in both reader modes", async () => {
    const h = await makeHarness();
    h.holdPanel();
    for (const draft of ["First", "Second", "Third"]) {
      h.setEditorText(draft);
      h.complete.mockImplementationOnce(() => new Promise(() => {}));
      const view = open(h);
      await flushPromises();
      h.panelInput("x"); h.panelInput("\x1b"); await view;
    }
    h.setEditorText("Third");
    const view = open(h);
    const cancelled = screen(h);
    expect(cancelled).toContain("Refine · Cancelled");
    expect(cancelled).not.toMatch(/\d+\/\d+|←→ Switch/);
    expect(cancelled).toContain("w Workspace");
    h.panelInput("\x1b[D"); expect(screen(h)).toBe(cancelled);
    h.panelInput("w"); expect(screen(h)).toContain("3 prompts · 3 runs");
    h.panelInput("\x1b");

    h.panelInput("\r"); await flushPromises();
    expect(screen(h)).toContain("← Run 2/2 → · Ready");
    expect(screen(h)).toContain("←→ Switch");
    h.panelInput("\x1b[D"); expect(screen(h)).toContain("← Run 1/2 → · Cancelled");
    h.panelInput("\x1b[C"); expect(screen(h)).toContain("← Run 2/2 → · Ready");
    h.panelInput("v");
    expect(screen(h)).toContain("← Run 2/2 → · Ready");
    h.panelInput("\x1b[D");
    expect(screen(h)).toContain("← Run 1/2 → · Cancelled");
    expect(h.panelLines(100)).toHaveLength(24);
    h.panelInput("\x1c"); await view;
    expect(h.complete).toHaveBeenCalledTimes(4);
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it("opens Quick Empty and Workspace without cancelling a running rewrite", async () => {
    const h = await makeHarness();
    const result = deferred<ReturnType<typeof refinement>>();
    h.complete.mockReturnValueOnce(result.promise);
    h.holdPanel();
    const quick = open(h);
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledOnce());
    h.panelInput("\x1b"); await quick;
    h.setEditorText("");
    const workspace = open(h);
    expect(screen(h)).toContain("No prompt to refine yet.");
    h.panelInput("w");
    expect(screen(h)).toContain("Refining");
    h.panelInput("\x1b"); h.panelInput("\x1b"); await workspace;
    expect(h.complete.mock.calls[0]![2].signal.aborted).toBe(false);

    result.resolve(refinement("Finished while hidden"));
    await flushPromises();
    const reopened = open(h);
    expect(screen(h)).toContain("No prompt to refine yet.");
    h.panelInput("w");
    expect(screen(h)).toContain("Finished while hidden");
    h.panelInput("\x1b"); h.panelInput("\x1b"); await reopened;
    expect(h.complete).toHaveBeenCalledOnce();
    expect(h.getEditor()).toBe("");
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it("stops only the selected request and retries its frozen input after the editor changes", async () => {
    const h = await makeHarness();
    h.complete.mockImplementation(() => new Promise(() => {}));
    h.holdPanel(); const a = open(h); await flushPromises();
    h.panelInput("\x1c"); await a;
    h.setEditorText("B"); const b = open(h); await flushPromises();
    const [first, second] = h.complete.mock.calls;
    expect(screen(h)).toContain("Esc Hide");
    h.panelInput("?"); expect(screen(h)).toMatch(/Ctrl\+\\ +Hide · keep running/);
    h.panelInput("\x1b");
    expect(second![2].signal.aborted).toBe(false);
    h.panelInput("\x1b"); await b;
    expect(second![2].signal.aborted).toBe(false);
    const retry = open(h);
    h.panelInput("x");
    expect(first![2].signal.aborted).toBe(false);
    expect(second![2].signal.aborted).toBe(true);
    expect(screen(h)).toContain("Cancelled");
    h.setEditorText("C"); h.panelInput("r");
    expect(h.complete).toHaveBeenCalledTimes(2);
    h.panelInput("\r"); h.panelInput("\r"); await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(3);
    expect(h.complete.mock.calls[2]![1]).toEqual({ ...second![1],
      messages: [{ ...second![1].messages[0], timestamp: expect.any(Number) }] });
    expect(screen(h).split("\n")[1]).toMatch(/Refine · ← Run 2\/2 → · Editor changed\s+Fake Chat/);
    expect(screen(h).split("\n")[3]).toMatch(/[\u2801-\u28ff] Refining/);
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
    await vi.waitFor(() => expect(screen(h).split("\n")[1]).toMatch(/Refine.*Alternate model ·/));
    expect(screen(h).split("\n")[3]).toMatch(/[\u2801-\u28ff] Refining/);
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
    h.panelInput("m");
    await vi.waitFor(() => expect(screen(h)).toContain("Thinking: low"));
    h.panelInput("\x1b[Z");
    h.panelInput("\x1b[Z");
    expect(screen(h)).toContain("Thinking: high");
    h.panelInput("\r");
    await vi.waitFor(() => expect(screen(h)).not.toContain("Run original with another model"));
    expect(h.complete).toHaveBeenCalledTimes(2);

    h.context.thinkingLevel = "medium";
    h.panelInput("\x1b[D");
    expect(screen(h).split("\n")[1]).toMatch(/Refine · ← Run 1\/2 → +Fake Chat · low · \d+s/);
    expect(screen(h).split("\n")[3]).toMatch(/[\u2801-\u28ff] Refining/);
    h.panelInput("\x1b[C");
    expect(screen(h).split("\n")[1]).toMatch(/Refine · ← Run 2\/2 → +Fake Chat · high · \d+s/);
    expect(screen(h).split("\n")[3]).toMatch(/[\u2801-\u28ff] Refining/);

    finishes[0]!(refinement("Low result"));
    finishes[1]!(refinement("High result"));
    await vi.waitFor(() => expect(screen(h)).toMatch(/Refine · ← Run 2\/2 → · Ready +Fake Chat · high · \d+s/));
    expect(screen(h)).toContain("High result");
    h.panelInput("\x1b[D");
    await vi.waitFor(() => expect(screen(h)).toMatch(/Refine · ← Run 1\/2 → · Ready +Fake Chat · low · \d+s/));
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
    for (let i = 0; i < 16 && !screen(h).includes("› Draft character limit"); i++) h.panelInput("\x1b[A");
    h.panelInput("\r");
    expect(screen(h)).toContain("Draft character limit");
    h.panelInput("\x15");
    h.panelInput("16");
    h.panelInput("\x13");
    await vi.waitFor(() => expect(screen(h)).toContain("Settings saved"));
    h.panelInput("\x1b");

    h.panelInput("\r");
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
    h.panelInput("v"); expect(screen(h)).toContain("Esc Collapse");
    h.panelInput("f");
    h.panelInput("afmvw"); h.panelInput("\r"); h.panelInput("second");
    h.panelInput("\t"); h.panelInput("\r"); await flushPromises(); expect(screen(h)).toContain("Preferences");
    h.panelInput("\x1b"); expect(screen(h)).toContain("afmvw");
    h.panelInput("\x1b"); expect(screen(h)).toContain("Esc Collapse");
    h.panelInput("f");
    expect(screen(h)).not.toContain("second");
    h.panelInput("A fresh revision");
    h.complete.mockResolvedValueOnce(refinement("Revised candidate"));
    h.panelInput("\x13"); h.panelInput("\x13"); await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(2);
    expect(screen(h)).toContain("Revised candidate");
    expect(screen(h)).toContain("Run 2/2");
    h.panelInput("\x1b[D"); expect(screen(h)).toContain("Refined prompt");
    h.panelInput("w"); expect(screen(h)).toContain("Usage");
    h.panelInput("\x1b"); expect(screen(h)).toContain("Esc Collapse");
    h.panelInput("a"); await view;
    expect(h.getEditor()).toBe("Refined prompt"); expect(h.sent).toEqual([]);
    view = open(h); expect(screen(h)).toContain("Run 1/2"); h.panelInput("q"); await view;
  });

  it.each([false, true])("keeps a pending revision read-only in the same reader (expanded=%s)", async expanded => {
    const h = await makeHarness();
    const previous = ["Previous first", ...Array.from({ length: 17 }, (_, i) => `Previous line ${i + 2}`), "Previous last"];
    h.complete.mockResolvedValueOnce(refinement(previous.join("\n")));
    h.holdPanel();
    const view = open(h);
    await flushPromises();
    if (expanded) h.panelInput("v");
    const height = h.panelLines(100).length;
    let finish!: (result: ReturnType<typeof refinement>) => void;
    h.complete.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    h.panelInput("f");
    h.panelInput("Another pass");
    h.panelInput("\t"); h.panelInput("\r");
    await vi.waitFor(() => expect(screen(h)).toContain("Domain Terminology"));
    findPreference(h, "Domain Terminology");
    h.panelInput(" "); h.panelInput("\x1b");
    h.panelInput("\x13");
    await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(2);
    h.setEditorText("New editor text");
    const pending = screen(h);
    expect(pending.split("\n")[1]).toContain("Refine · ← Run 2/2 →");
    expect(pending.split("\n")[3]).toMatch(/[\u2801-\u28ff] Revising/);
    expect(pending).toContain("Editor changed");
    expect(pending).toContain("Revision preferences: Domain Terminology");
    expect(pending).toContain("Previous first");
    expect(pending).not.toContain("Previous last");
    if (!expanded) expect(pending).toMatch(/Lines 1–9\/19/);
    h.panelInput("\x1b[F");
    expect(screen(h)).toContain("Previous last");
    expect(pending).toContain("Esc Hide");
    expect(pending).not.toMatch(/a Accept|f Revise/);
    expect(h.panelLines(100)).toHaveLength(height);
    h.panelInput("?"); expect(screen(h)).toMatch(/m +Model/);
    h.panelInput("\x1b");
    h.panelInput("m"); expect(screen(h)).toContain("Run original with another model");
    h.panelInput("\x1b");
    await vi.waitFor(() => expect(screen(h)).toContain("Esc Hide"));
    expect(h.complete.mock.calls[1]![2].signal.aborted).toBe(false);
    h.panelInput("a"); h.panelInput("y"); h.panelInput("f");
    expect(screen(h).split("\n")[3]).toMatch(/[\u2801-\u28ff] Revising/);
    expect(h.getEditor()).toBe("New editor text");
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);

    h.panelInput("\x1b[D");
    expect(screen(h)).toContain("Refine · ← Run 1/2 → · Ready");
    h.panelInput("\x1b[C");
    expect(screen(h).split("\n")[1]).toContain("Refine · ← Run 2/2 →");
    expect(screen(h).split("\n")[3]).toMatch(/[\u2801-\u28ff] Revising/);
    const revised = refinement("Revised candidate");
    revised.content[0]!.text = JSON.stringify({ prompt: "Revised candidate", additional: [{ id: "r1", text: "Revision note body" }] });
    finish(revised);
    await flushPromises();
    const ready = screen(h);
    expect(ready).toContain("Refine · ← Run 2/2 → · Revised");
    expect(ready).toContain("Revised candidate");
    expect(ready).not.toContain("Previous last");
    expect(ready).toContain(expanded ? "Esc Collapse" : "v Expand");
    expect(h.panelLines(100)).toHaveLength(height);
    h.panelInput("1");
    expect(screen(h)).toContain("Revision note body");
    expect(screen(h)).toContain("a Accept result + note");
    h.panelInput("\x1b[D");
    expect(screen(h)).toContain("Refine · ← Run 1/2 → · Ready");
    h.panelInput("\x1b[C");
    expect(screen(h)).toContain("Revised candidate");
    expect(screen(h)).toContain("Revision note body");
    expect(screen(h)).not.toContain("a Accept result + note");
    if (expanded) { h.panelInput("\x1b"); expect(screen(h)).toContain("v Expand"); }
    h.panelInput("\x1b"); await view;
    expect(h.complete).toHaveBeenCalledTimes(2);
    expect(h.editorWrites).toEqual([]);
    expect(h.sent).toEqual([]);
  });

  it.each(["\x1b", "q"])("hides a pending revision without stopping it (%j)", async key => {
    const h = await makeHarness();
    h.holdPanel();
    const view = open(h); await flushPromises();
    const result = deferred<ReturnType<typeof refinement>>();
    h.complete.mockReturnValueOnce(result.promise);
    h.panelInput("f"); h.panelInput("Another pass"); h.panelInput("\x13"); await flushPromises();
    h.panelInput(key); await view;
    expect(h.complete.mock.calls[1]![2].signal.aborted).toBe(false);
    result.resolve(refinement("Finished revision")); await flushPromises();
    const reopened = open(h);
    expect(screen(h)).toContain("Finished revision");
    h.panelInput("\x1b"); await reopened;
    expect(h.complete).toHaveBeenCalledTimes(2);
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
    expect(screen(h)).toContain("Esc Hide");
    h.panelInput("x");
    expect(signal.aborted).toBe(true);
    expect(screen(h)).toMatch(/Refine(?: · ← Run 1\/2 →)? · Ready/);
    expect(screen(h)).toContain(expanded ? "Esc Collapse" : "v Expand");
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
