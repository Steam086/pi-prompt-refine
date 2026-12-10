import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { BUILTIN_PREFERENCES, PreferenceStore } from "../../src/preference-store.js";
import { PreferenceUsageFile } from "../../src/preference-usage.js";
import * as preferences from "../../src/revision-preferences.js";
import { extensionHarnessEnvironment, findPreference, refinement, shortcut, trigger } from "../support/extension-harness.js";
import { deferred, flushPromises } from "../support/helpers.js";

const { makeHarness } = extensionHarnessEnvironment();

describe("explicit candidate revision", () => {

  it("keeps built-in result notes visible and uses only the prompt for acceptance", async () => {
    const h = await makeHarness();
    h.holdPanel();
    const view = h.command("", h.context);
    h.panelInput("n"); h.panelInput("Discuss this"); h.panelInput("\x13");
    h.panelInput("\t");
    const screen = () => h.panelLines(132).join("\n");
    await vi.waitFor(() => expect(screen()).not.toContain("Loading preferences…"));
    for (const name of ["Review Points", "Domain Terminology"]) {
      findPreference(h, name);
      await vi.waitFor(() => expect(screen()).toContain("[ ] " + name));
      h.panelInput(" ");
    }
    expect(h.complete).not.toHaveBeenCalled();
    h.complete.mockResolvedValueOnce({ stopReason: "stop", content: [{ type: "text", text: JSON.stringify({
      prompt: "Discuss the options.", additional: [
        { id: "r2", text: "An architecture decision record captures a design choice and its rationale." },
        { id: "r1", text: "The target is unclear." },
      ],
    }) }] });
    h.panelInput("\r"); await flushPromises();
    const packet = JSON.parse((h.complete.mock.calls[0] as any[])[1].messages[0].content[0].text);
    expect(packet.result_note_requests).toEqual([
      { id: "r1", instruction: expect.stringContaining("unresolved choices") },
      { id: "r2", instruction: expect.stringContaining("established terms") },
    ]);
    expect(packet.editing_instruction).toBeUndefined();
    h.panelInput("\r");
    await vi.waitFor(() => expect(screen()).toMatch(/Review Points[\s\S]*The target is unclear\.[\s\S]*Domain Terminology[\s\S]*architecture decision record/));
    h.panelInput("a"); await view;
    expect(h.complete).toHaveBeenCalledTimes(1);
    expect(h.getEditor()).toBe("Discuss the options.");
    expect(h.sent).toEqual([]);
  });

  it("requests the global terminology note for new drafts without changing the open Unsent draft", async () => {
    const h = await makeHarness();
    h.holdPanel();
    const view = h.command("", h.context);
    const output = () => h.panelLines(120).join("\n");
    h.panelInput("n"); h.panelInput("First draft"); h.panelInput("\x13"); h.panelInput("p");
    await vi.waitFor(() => expect(output()).toContain("[ ] Domain Terminology"));
    findPreference(h, "Domain Terminology");
    h.panelInput("\x1b[C"); h.panelInput("\t"); h.panelInput(" ");
    await vi.waitFor(() => expect(output()).toContain("Global default saved: On"));
    h.panelInput("\x1b"); h.panelInput("\x1b");
    expect(output()).toContain("Preferences · 0 selected");
    expect(h.complete).not.toHaveBeenCalled();

    h.panelInput("\r"); await flushPromises();
    h.panelInput("n"); h.panelInput("Second draft"); h.panelInput("\x13");
    expect(output()).toContain("Preferences · 1 selected");
    h.panelInput("\r"); await flushPromises();
    const packets = h.complete.mock.calls.map(call => JSON.parse((call[1] as any).messages[0].content[0].text));
    expect(packets).toHaveLength(2);
    expect(packets[0]).not.toHaveProperty("result_note_requests");
    expect(packets[1].result_note_requests).toEqual([{ id: "r1", instruction: expect.stringContaining("established terms") }]);
    expect(h.sent).toEqual([]); expect(h.editorWrites).toEqual([]);
    h.panelInput("q"); await view;
  });

  it.each([false, true])("keeps the source on notes-only revision and does not replay notes (manual edit: %s)", async (edit) => {
    const h = await makeHarness();
    const source = "Describe DEP.\n  Leave its meaning open.\n";
    h.complete.mockResolvedValueOnce(refinement(source)); await trigger(h);
    h.holdPanel(); const view = h.command("view", h.context);
    h.panelInput("f"); h.panelInput("\t"); h.panelInput("\r");
    await vi.waitFor(() => expect(h.panelLines(100).join("\n")).not.toContain("Working…"));
    findPreference(h, edit ? "substantive changes" : "Domain Terminology");
    h.panelInput(" "); h.panelInput("\x1b");
    const note = edit ? "No substantive change." : "Ambiguities: DEP has no supplied definition.";
    h.complete.mockResolvedValueOnce({ stopReason: "stop", content: [{ type: "text", text: JSON.stringify({
      prompt: "Unrequested edit", additional: [{ id: "r1", text: note }],
    }) }] });
    h.panelInput("\x13"); await flushPromises();
    const second = JSON.parse((h.complete.mock.calls[1] as any[])[1].messages[0].content[0].text);
    expect(second.result_note_requests).toEqual([{ id: "r1", instruction: expect.stringContaining(edit ? "substantive changes" : "established terms") }]);
    expect(second.revision_instruction).toBe("");
    const screen = h.panelLines(100).join("\n");
    expect(screen).toContain("Describe DEP."); expect(screen).toContain(note);
    expect(screen).not.toContain("Unrequested edit");
    if (edit) {
      vi.mocked(h.context.ui.editor).mockResolvedValueOnce("Manually narrowed prompt");
      h.panelInput("e");
      await vi.waitFor(() => {
        const edited = h.panelLines(100).join("\n");
        expect(edited).toContain("Manually narrowed prompt");
        expect(edited).not.toContain(note);
      });
    }
    h.panelInput("f"); h.panelInput("Shorten this"); h.panelInput("\x13"); await flushPromises();
    const third = JSON.parse((h.complete.mock.calls[2] as any[])[1].messages[0].content[0].text);
    expect(third.result_note_requests).toBeUndefined();
    expect(third.previous_candidate).toBe(edit ? "Manually narrowed prompt" : source);
    expect(JSON.stringify(third)).not.toMatch(/Ambiguities: DEP|established terms|No substantive change|describe up to three substantive changes/);
    h.panelInput("q"); await view;
  });

  it("opens session Preferences from Workspace without a draft or request", async () => {
    const h = await makeHarness();
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    h.setEditorText(""); h.holdPanel();
    const view = shortcut(h, "ctrl+\\")(h.context);
    await shortcut(h, "ctrl+\\")(h.context);
    expect(h.customCalls()).toBe(1);
    h.panelInput("w");
    expect(h.panelLines(100).join("\n")).toContain("No current prompts.");
    expect(h.panelLines(100).join("\n")).toMatch(/p:? Preferences/);
    h.panelInput("p");
    await vi.waitFor(() => {
      const screen = h.panelLines(100).join("\n");
      expect(screen).toContain("selected · This session");
      expect(screen).toContain("[ ] Domain Terminology");
    });
    findPreference(h, "Domain Terminology");
    h.panelInput(" "); expect(h.panelLines(100).join("\n")).toContain("[x] Domain Terminology");
    h.panelInput(" "); expect(h.panelLines(100).join("\n")).toContain("[ ] Domain Terminology");
    h.panelInput("n"); h.panelInput("First 中文😀"); h.panelInput("\t"); h.panelInput("Keep literal commands.");
    h.panelInput("\x13");
    await vi.waitFor(() => expect(h.panelLines().join("\n")).toContain("Saved; not selected"));
    expect(h.panelLines(100).join("\n")).toContain("[ ] First 中文😀");
    h.panelInput(" "); h.panelInput("\x1b[13;3u"); h.panelInput("\x13");
    expect(h.panelLines(100).join("\n")).toContain("[x] First 中文😀");
    expect(h.panelLines().join("\n")).toContain("Session choices are saved on Space");
    h.panelInput("e"); h.panelInput("\x1b[Z"); h.panelInput("\x1b[H"); h.panelInput("Renamed "); h.panelInput("\x13");
    await vi.waitFor(() => expect(h.panelLines().join("\n")).toContain("Saved to library"));
    expect((await store.load()).entries).toEqual([expect.objectContaining({ name: "Renamed First 中文😀", body: "Keep literal commands." })]);
    h.panelInput("x"); h.panelInput("n"); expect((await store.load()).entries).toHaveLength(1);
    h.panelInput("x"); h.panelInput("y");
    await vi.waitFor(() => expect(h.panelLines().join("\n")).toContain("Deleted from library"));
    expect((await store.load()).entries).toEqual([]);
    h.panelInput("\x1b"); h.panelInput("q"); h.panelInput("\x1b"); await view;
    expect(h.getEditor()).toBe(""); expect(h.complete).not.toHaveBeenCalled();
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it.each(["original", "run"])("applies changes made on the completed %s only to future runs of the same original", async (row) => {
    const h = await makeHarness();
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const entry = await store.save("project", { name: "Literal commands", body: "Keep all commands literal." });
    h.setEditorText("Unrelated editor draft"); h.holdPanel();
    const view = h.command("", h.context);
    const output = () => h.panelLines(120).join("\n");
    const press = (...keys: string[]) => keys.forEach(h.panelInput);
    const packet = (index: number) => JSON.parse((h.complete.mock.calls[index]![1] as any).messages[0].content[0].text);
    const draft = "Explain this original prompt.";
    press("n", draft, "\x13", "p");
    await vi.waitFor(() => expect(output()).toContain("[ ] Literal commands"));
    findPreference(h, entry.name); press(" ", "\x1b", "\r");
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledTimes(1));
    await flushPromises();
    const first = packet(0);
    expect(first.editing_instruction).toContain(entry.body);
    expect(first).not.toHaveProperty("result_note_requests");

    press("\x1b[H");
    if (row === "run") press("\x1b[B");
    press("p");
    await vi.waitFor(() => {
      expect(output()).toContain("Preferences · Next run");
      expect(output()).toContain("[x] Literal commands");
      expect(output()).not.toContain("Working…");
    });
    press("\x18");
    findPreference(h, "Domain Terminology"); press(" ", "t", "Only shorten the wording.", "\x13", "\x1b", "p");
    findPreference(h, "Domain Terminology");
    await vi.waitFor(() => expect(output()).toContain("[x] Domain Terminology"));
    press("\x1b");
    expect(h.complete).toHaveBeenCalledTimes(1);

    press("P");
    await vi.waitFor(() => expect(output()).toMatch(/selected · (?:This session|Future prompts in this session)/));
    expect(output()).toContain("0 selected");
    press("\x1b", "m");
    await vi.waitFor(() => expect(output()).toContain("Run original with another model"));
    press("\r");
    await vi.waitFor(() => expect(output()).not.toContain("Run original with another model"));
    expect(h.complete).toHaveBeenCalledTimes(2);
    expect(packet(1)).toMatchObject({ draft, conversation: first.conversation, project_context: first.project_context,
      result_note_requests: [{ id: "r1", instruction: expect.stringContaining("established terms") }] });
    expect(packet(1).editing_instruction).toBe("Only shorten the wording.");
    expect(first.editing_instruction).not.toContain("Only shorten the wording.");

    press("\x1b[A", "\x1b[A", "u", "p");
    expect(output()).toContain("Adopted preferences");
    expect(output()).toContain("1 selected (read-only)");
    expect(output()).toContain("Literal commands");
    press("\x1b", "\x1b", "n", draft, "\x13", "\r");
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledTimes(3));
    expect(packet(2)).toMatchObject({ draft });
    expect(packet(2)).not.toHaveProperty("result_note_requests");
    expect(packet(2)).not.toHaveProperty("editing_instruction");
    press("q"); await view;
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it("uses next-run choices when regenerating from the result view", async () => {
    const h = await makeHarness(); await trigger(h);
    h.holdPanel(); const view = h.command("view", h.context);
    const output = () => h.panelLines(120).join("\n");
    h.panelInput("p");
    await vi.waitFor(() => {
      expect(output()).toContain("Preferences · Next run");
      expect(output()).toContain("[ ] Domain Terminology");
    });
    findPreference(h, "Domain Terminology");
    h.panelInput(" "); h.panelInput("\x1b"); h.panelInput("g");
    await vi.waitFor(() => expect(h.complete).toHaveBeenCalledTimes(2));
    const context = h.complete.mock.calls[1]![1] as { messages: [{ content: [{ text: string }] }] };
    expect(JSON.parse(context.messages[0].content[0].text)).toMatchObject({ draft: h.getEditor(),
      result_note_requests: [{ id: "r1", instruction: expect.stringContaining("established terms") }] });
    h.panelInput("q"); await view;
  });

  it("opens session selection for running/queued originals and children without changing their adopted snapshots", async () => {
    const h = await makeHarness(); const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const entry = await store.save("project", { name: "Frozen 中文😀", body: "Original frozen body.",
      metadata: { kind: "rewrite", description: "Manually selected", activation: "manual" } });
    await h.reload();
    const finishes: ((value: any) => void)[] = [];
    h.complete.mockImplementation(() => new Promise((resolve) => { finishes.push(resolve); }));
    h.setEditorText(""); h.holdPanel(); const view = h.command("", h.context);
    const output = () => h.panelLines(100).join("\n");
    for (let i = 0; i < 5; i++) {
      h.panelInput("n"); h.panelInput(`Draft ${i}`); h.panelInput("\x13");
      expect(output()).toContain("Preferences · 0 selected");
      h.panelInput("p"); await vi.waitFor(() => expect(output()).not.toContain("Working…"));
      h.panelInput(" "); h.panelInput("\x1b"); h.panelInput("\r"); await flushPromises();
    }
    expect(h.complete).toHaveBeenCalledTimes(4);
    // Latest group is queued; the next group is running. Both have original/run rows.
    for (const row of [0, 1, 2, 3]) {
      h.panelInput("\x1b[H");
      for (let i = 0; i < row; i++) h.panelInput("\x1b[B");
      for (const inspect of [false, true]) {
        if (inspect) h.panelInput("\r");
        h.panelInput("p"); await vi.waitFor(() => expect(output()).toContain("[ ] Frozen 中文😀"));
        expect(output()).toContain("selected · This session");
        expect(output()).not.toContain("(read-only)");
        h.panelInput(" "); expect(output()).toContain("[x] Frozen 中文😀");
        h.panelInput(" "); expect(output()).toContain("[ ] Frozen 中文😀");
        h.panelInput("\x1b[13;3u"); h.panelInput("\x13");
        expect(output()).toContain("Session choices are saved on Space");
        h.panelInput("\x1b"); if (inspect) h.panelInput("\x1b");
      }
    }
    h.panelInput("p"); await vi.waitFor(() => expect(output()).toContain("[ ] Frozen 中文😀"));
    h.panelInput("e"); h.panelInput("\x1b[Z"); h.panelInput("\x1b[H"); h.panelInput("Changed "); h.panelInput("\x13");
    await vi.waitFor(() => expect(output()).toContain("Saved to library"));
    expect(output()).toContain("Changed Frozen 中文😀");
    h.panelInput("x"); h.panelInput("y");
    await vi.waitFor(() => expect(output()).toContain("Deleted from library"));
    expect((await store.load()).entries).toEqual([]);
    finishes[0]!(refinement("Done")); await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(5);
    h.panelInput("\x1b"); h.panelInput("u");
    h.panelInput("p"); await vi.waitFor(() => {
      expect(output()).toContain("1 selected (read-only)");
      expect(output()).not.toContain("Working…");
    });
    expect(output()).toContain("Adopted preferences"); expect(output()).not.toContain("→ Defaults");
    expect(output()).not.toMatch(/n Add|e Edit|x Delete/);
    for (const key of ["n", "e", "x", "\x1b[C", "y"]) h.panelInput(key);
    expect(output()).toContain("Adopted preferences");
    expect((await store.load()).entries).toEqual([]);
    h.panelInput(" "); expect(output()).toContain("Read-only snapshot");
    h.panelInput("\r"); expect(output()).toContain("Source deleted"); expect(output()).toContain(entry.body);
    h.panelInput("\x1b"); h.panelInput("\x1b"); h.panelInput("\x1b");
    // The refresh affects only future drafts, not the five frozen requests.
    h.panelInput("n"); h.panelInput("New after delete"); h.panelInput("\x13");
    expect(output()).toContain("Preferences · 0 selected");
    for (const call of h.complete.mock.calls) {
      const packet = JSON.parse((call as any[])[1].messages[0].content[0].text);
      expect(packet.editing_instruction).toBe(`Prompt rewriting instructions (manually selected):\n${entry.body}`);
    }
    for (const finish of finishes.slice(1)) finish(refinement("Done")); await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(5); expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
    h.panelInput("q"); await view;
  });

  it.each([false, true])("audits only the frozen revision selections (initial preference: %s)", async (withInitial) => {
    const h = await makeHarness();
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const first = withInitial ? await store.save("project", { name: "Keep caveats", body: "Keep the original caveats." }) : undefined;
    const second = withInitial ? await store.save("project", { name: "Keep commands", body: "Keep literal commands unchanged." }) : undefined;
    if (first) {
      await store.setProjectDefault(first, true);
      await h.reload();
    }
    await trigger(h);
    const output = () => h.panelLines(116).join("\n");
    const packet = (index: number) => JSON.parse((h.complete.mock.calls[index] as any[])[1].messages[0].content[0].text);
    const selections = second ? [second.name] : ["What Changed", "Review Points"];

    h.holdPanel(); let view = h.command("view", h.context);
    h.panelInput("f"); h.panelInput("\t"); h.panelInput("\r");
    await vi.waitFor(() => expect(output()).not.toContain("Working…"));
    for (const name of selections) {
      findPreference(h, name);
      expect(output()).toContain(`[ ] ${name}`);
      h.panelInput(" ");
    }
    h.panelInput("\x1b");
    h.complete.mockResolvedValueOnce(refinement("Revised candidate"));
    h.panelInput("\x13"); await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(2);
    if (first && second) {
      expect(packet(1).historical_editing_context.initial_instruction).toBe(packet(0).editing_instruction);
      expect(packet(1).revision_instruction).toBe(`Saved editing requirements (manually selected):\n${second.body}`);
      expect(packet(1)).not.toHaveProperty("result_note_requests");
    } else {
      expect(packet(1)).not.toHaveProperty("historical_editing_context");
      const body = (id: string) => BUILTIN_PREFERENCES.find(entry => entry.id === id)!.body;
      expect(packet(1).revision_instruction).toBe("");
      expect(packet(1).result_note_requests).toEqual([
        { id: "r1", instruction: body("what-changed") }, { id: "r2", instruction: body("review-points") },
      ]);
    }
    h.panelInput("q"); await view;
    if (second) await store.save("project", { name: "Changed commands", body: "Changed library body" }, second);

    h.holdPanel(); view = h.command("usage", h.context);
    h.panelInput("\x1b[A"); h.panelInput("\x1b[A"); h.panelInput("u"); h.panelInput("p");
    await vi.waitFor(() => expect(output()).toContain("Adopted preferences · Original"));
    expect(output()).toContain(first ? first.name : "No adopted preferences");
    h.panelInput("\x1b"); h.panelInput("\x1b"); h.panelInput("\x1b[B"); h.panelInput("u"); h.panelInput("p");
    await vi.waitFor(() => {
      expect(output()).toContain(`${selections.length} selected (read-only)`);
      expect(output()).not.toContain("Working…");
    });
    expect(output()).toContain("Adopted preferences · Revision");
    for (const name of selections) expect(output()).toContain(name);
    if (first && second) {
      expect(output()).not.toContain(first.name);
      h.panelInput("\r");
      expect(output()).toContain("Library changed; snapshot kept");
      expect(output()).toMatch(/Selected snapshot[\s\S]*Keep literal commands unchanged\.[\s\S]*Current library entry[\s\S]*Changed library body/);
      h.panelInput("\x1b");
    }
    h.panelInput("\x1b"); h.panelInput("q"); h.panelInput("q"); h.panelInput("q"); await view;

    h.holdPanel(); view = h.command("view", h.context);
    h.panelInput("f"); h.panelInput("Keep it concise."); h.panelInput("\x13"); await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(3);
    expect(packet(2).previous_candidate).toBe(withInitial ? "Revised candidate" : "Refined prompt");
    expect(packet(2).revision_instruction).toBe("Keep it concise.");
    if (withInitial) {
      expect(packet(2).historical_editing_context.initial_instruction).toBe(packet(0).editing_instruction);
      expect(packet(2).historical_editing_context.previous_revision_instruction).toBe(packet(1).revision_instruction);
    } else expect(packet(2)).not.toHaveProperty("historical_editing_context");
    expect(packet(2)).not.toHaveProperty("result_note_requests");
    h.panelInput("q"); await view;

    h.holdPanel(); view = h.command("usage", h.context);
    h.panelInput("\x1b[A"); h.panelInput("\x1b[A"); h.panelInput("\x1b[A");
    h.panelInput("\x1b[B"); h.panelInput("u"); h.panelInput("p");
    expect(output()).toContain("Adopted preferences · Revision");
    expect(output()).toContain("No adopted preferences");
    expect(output()).not.toContain("Preference snapshot not recorded");
    h.panelInput("\x1b"); h.panelInput("q"); h.panelInput("q"); h.panelInput("q"); await view;
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
  });

  it("browses legacy/restored records without fabricating adopted snapshots or enabling selection", async () => {
    const h = await makeHarness({ persistHistory: true });
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    await store.save("project", { name: "Library only", body: "Current library body." });
    await trigger(h);
    h.holdPanel(); let view = h.command("view", h.context);
    h.panelInput("f"); h.panelInput("Shorten this."); h.panelInput("\x13"); await flushPromises();
    h.panelInput("q"); await view;
    await h.reload();

    h.holdPanel(); view = h.command("history", h.context);
    for (const scope of ["Original", "Revision"]) {
      h.panelInput("u"); h.panelInput("p");
      const output = () => h.panelLines(116).join("\n");
      expect(output()).toContain(`Adopted preferences · ${scope}`);
      expect(output()).toContain("Preference snapshot not recorded");
      expect(output()).not.toMatch(/Library only|0 selected|No adopted preferences/);
      h.panelInput(" "); h.panelInput("\x1b[13;3u"); h.panelInput("s");
      expect(output()).toContain("Preference snapshot not recorded");
      h.panelInput("\x1b"); h.panelInput("\x1b");
      h.panelInput("\x1b[B");
    }
    h.panelInput("q"); h.panelInput("q"); await view;
    expect(h.complete).toHaveBeenCalledTimes(2); expect(h.sent).toEqual([]); expect(h.editorWrites).toEqual([]);
  });

  it("permits preference management after applying a result and closes it on session invalidation", async () => {
    const h = await makeHarness(); await trigger(h); h.holdPanel();
    let view = h.command("view", h.context); h.panelInput("a"); await view;
    view = h.command("", h.context); h.panelInput("P");
    await vi.waitFor(() => expect(h.panelLines().join("\n")).toContain("[ ] Domain Terminology"));
    expect(h.panelLines(100).join("\n")).toContain("selected · This session");
    h.panelInput("n"); h.panelInput("Unsaved form");
    h.handlers.get("session_before_switch")?.[0]?.({}, h.context); await view;
    h.panelInput("\x1b[Z"); h.panelInput("\r"); h.panelInput("\x1b[13;3u");
    expect((await new PreferenceStore(h.agentDir, h.context.cwd).load()).entries).toEqual([]);
    expect(h.complete).toHaveBeenCalledTimes(1); expect(h.sent).toEqual([]);
  });

  it("selects inline on Unsent, reads without submission, and freezes the chosen body across reopening", async () => {
    const h = await makeHarness();
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const entry = await store.save("project", { name: "Inline 中文😀", body: "Only the main agent should use brief sections." });
    const original = "  Explain this literal task; do not run commands.\n";
    h.setEditorText(original); h.holdPanel(); let view = h.command("", h.context);
    h.panelInput("n"); h.panelInput(original); h.panelInput("\x13");
    const output = () => h.panelLines(100).join("\n");
    h.panelInput("\t");
    findPreference(h, entry.name);
    await vi.waitFor(() => expect(output()).toContain("[ ] Inline 中文😀"));
    h.panelInput(" ");
    expect(output()).toContain("[x] Inline 中文😀");
    expect(output()).not.toContain("Bring back");
    h.panelInput("o"); expect(output()).toContain(entry.body);
    for (const key of ["\x13", "\r", "p", "i", "f"]) h.panelInput(key);
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
    h.panelInput("\x1b"); h.panelInput("\x1b"); h.panelInput("q"); await view;
    await store.save("project", { name: "Changed", body: "Do not replace the captured body." }, entry);
    view = h.command("", h.context);
    expect(output()).toContain("Preferences · 1 selected");
    h.panelInput("\t"); h.panelInput("\r"); await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(1);
    const packet = JSON.parse((h.complete.mock.calls[0] as any[])[1].messages[0].content[0].text);
    expect(packet).toMatchObject({ draft: original, editing_instruction: `Saved editing requirements (manually selected):\n${entry.body}` });
    expect(h.getEditor()).toBe(original);
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
    h.panelInput("q"); await view;
  });

  it("keeps nonempty inline search cached through the production controller adapter", async () => {
    const h = await makeHarness();
    await new PreferenceStore(h.agentDir, h.context.cwd).save("project", { name: "Needle 中文😀", body: "Keep literals." });
    h.holdPanel(); const view = h.command("", h.context);
    h.panelInput("n"); h.panelInput("Unsent task"); h.panelInput("\x13");
    const output = () => h.panelLines(100).join("\n");
    h.panelInput("\x1b[Z");
    await vi.waitFor(() => expect(output()).toContain("[ ] Needle 中文😀"));
    findPreference(h, "Needle"); h.panelInput(" ");
    const search = vi.spyOn(preferences, "searchPreferences");
    try {
      expect(output()).toContain("[x] Needle 中文😀");
      for (let index = 0; index < 30; index++) {
        h.resize(index % 2 ? 12 : 40);
        h.panelInput("\t"); h.panelLines(index % 2 ? 24 : 100);
      }
      expect(search).toHaveBeenCalledTimes(1);
      expect(h.complete).not.toHaveBeenCalled();
      expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
      h.panelInput("\x1b"); h.panelInput("q"); await view;
    } finally { search.mockRestore(); }
  });

  it.each([
    ["add", false], ["add", true], ["edit", false], ["edit", true],
    ["delete", false], ["delete", true],
  ] as const)("refreshes cached Unsent preferences after Revise library %s (checked before managing: %s)", async (change, selectBefore) => {
    const h = await makeHarness();
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const entry = await store.save("project", { name: "Cached 中文😀", body: "Original requirement." });
    await trigger(h);
    h.holdPanel(); const view = h.command("", h.context);
    const output = () => h.panelLines(100).join("\n");
    h.panelInput("n"); h.panelInput("Unsent task"); h.panelInput("\x13");
    h.panelInput("\x1b[Z");
    await vi.waitFor(() => expect(output()).toContain("[ ] Cached 中文😀"));
    if (change !== "add") { findPreference(h, entry.name); h.panelInput(" "); }
    h.panelInput("\x1b"); // Leave inline selection, retaining the same workspace/cache.
    h.panelInput("\x1b[B"); h.panelInput("\x1b[B"); h.panelInput("f");
    expect(output()).toContain("Revise current result");
    h.panelInput("\t"); h.panelInput("\r");
    await vi.waitFor(() => expect(output()).toContain("0 selected"));
    await vi.waitFor(() => expect(output()).not.toContain("Working…"));
    findPreference(h, entry.name);
    if (selectBefore) h.panelInput(" ");
    if (change === "delete") {
      h.panelInput("x"); h.panelInput("y");
      await vi.waitFor(() => expect(output()).toContain("Deleted from library"));
    } else {
      h.panelInput(change === "add" ? "n" : "e");
      if (change === "add") { h.panelInput("Added 中文😀"); h.panelInput("\t"); }
      h.panelInput("Updated body. "); h.panelInput("\x13");
      await vi.waitFor(() => expect(output()).toContain(change === "add" ? "Saved; not selected" : "Saved to library"));
    }
    expect(output()).toContain(`${selectBefore ? 1 : 0} selected`);
    h.panelInput("\x1b"); h.panelInput("\x1b"); h.panelInput("\x1b");
    h.panelInput("\x1b[A"); h.panelInput("\x1b[A"); h.panelInput("\x1b[Z");
    await vi.waitFor(() => {
      if (change === "add") expect(output()).toContain("[ ] Added 中文😀");
      else expect(output()).toContain("! Cached 中文😀");
    });
    if (change !== "add") {
      h.panelInput("o");
      expect(output()).toContain(change === "edit" ? "Source changed" : "Source deleted");
      expect(output()).toContain(entry.body); // Adopted snapshot was not silently replaced.
      if (change === "edit") {
        h.panelInput("\x1b[6~");
        expect(output()).toContain("Original requirement.Updated body.");
      }
      h.panelInput("\x1b"); h.panelInput(" "); // Explicitly deselect the old snapshot.
      if (change === "delete") expect(output()).not.toMatch(/\[[ x]\] .*Cached 中文😀/);
      else h.panelInput(" "); // Reselect now captures the edited library body.
    } else {
      h.panelInput("/"); h.panelInput("Added"); h.panelInput("\r"); h.panelInput(" ");
    }
    expect(h.complete).toHaveBeenCalledTimes(1); // Management/selection never submits.
    if (change !== "delete") {
      h.panelInput("\x1b"); h.panelInput("\r"); await flushPromises();
      const packet = JSON.parse((h.complete.mock.calls[1] as any[])[1].messages[0].content[0].text);
      expect(packet.editing_instruction).toContain(change === "edit" ? "Original requirement.Updated body." : "Updated body.");
    }
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
    h.panelInput("\x1b"); h.panelInput("q"); await view;
  });

  it("selects Preferences before first refine without a modifier, preserves literal task and snapshots across reopening", async () => {
    const h = await makeHarness({ persistHistory: true });
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const entry = await store.save("project", { name: "Bullet Points", body: "Ask the main agent to use bullets only where useful." });
    const original = "  Explain this command; do not run it.\n```sh\nnpm test -- --run\n```\n";
    const configBefore = await readFile(join(h.agentDir, "prompt-refine.json"), "utf8");
    h.setEditorText(original);
    h.holdPanel(); let view = h.command("", h.context);
    h.panelInput("n"); h.panelInput(original); h.panelInput("\x13");
    expect(h.panelLines(100).join("\n")).toContain("Enter Optimize");
    expect(h.complete).not.toHaveBeenCalled();
    h.panelInput("p");
    await vi.waitFor(() => expect(h.panelLines().join("\n")).toContain("[ ] Bullet Points"));
    expect(h.panelLines(100).join("\n")).toContain("0 selected");
    findPreference(h, entry.name);
    for (const checked of [true, false, true]) {
      h.panelInput(" ");
      expect(h.panelLines().join("\n")).toContain(`[${checked ? "x" : " "}] Bullet Points`);
    }
    h.panelInput("\x13");
    expect(h.complete).not.toHaveBeenCalled();
    h.panelInput("\r"); h.panelInput("\x1b"); h.panelInput("\x1b");
    expect(h.panelLines().join("\n")).toContain("Preferences · 1 selected");
    expect(h.panelLines().join("\n")).toContain("[x] Bullet Points");
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
    h.panelInput("q"); await view;
    await store.save("project", { name: "Renamed", body: "Changed library body" }, entry);
    view = h.command("", h.context);
    expect(h.panelLines().join("\n")).toContain("Preferences · 1 selected");
    expect(h.panelLines().join("\n")).toContain("[x] Bullet Points");
    h.panelInput("\r"); await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(1);
    const context = (h.complete.mock.calls[0] as any[])[1];
    const packet = JSON.parse(context.messages[0].content[0].text);
    expect(packet).toMatchObject({ operation: "refine", draft: original, editing_instruction: `Saved editing requirements (manually selected):\n${entry.body}` });
    expect(packet).not.toHaveProperty("revision_instruction");
    expect(packet).not.toHaveProperty("previous_candidate");
    expect(context.systemPrompt).not.toContain(entry.body);
    expect(h.getEditor()).toBe(original);
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
    expect(await readFile(join(h.agentDir, "prompt-refine.json"), "utf8")).toBe(configBefore);
    h.panelInput("q"); await view;
    await h.handlers.get("session_shutdown")![0]!({ type: "session_shutdown" }, h.context);
    const history = JSON.parse(await readFile(`${h.context.sessionManager.getSessionFile()}.prompt-refine.json`, "utf8"));
    expect(history.records[0]).toMatchObject({ draft: original, editingInstruction: `Saved editing requirements (manually selected):\n${entry.body}` });
    expect(history.records[0]).not.toHaveProperty("preferences");
  });

  it("waits for an already accepted selection count on shutdown, without submitting the draft", async () => {
    const h = await makeHarness();
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const entry = await store.save("global", { name: "Shutdown count", body: "Keep this selected." });
    const started = deferred<void>(), release = deferred<void>();
    const increment = PreferenceUsageFile.prototype.increment;
    const delayed = vi.spyOn(PreferenceUsageFile.prototype, "increment").mockImplementationOnce(async function (this: PreferenceUsageFile, key) {
      started.resolve();
      await release.promise;
      return increment.call(this, key);
    });
    let shutdown: Promise<unknown> | undefined;
    try {
      h.holdPanel();
      const view = h.command("", h.context);
      h.panelInput("n"); h.panelInput("Unsent text"); h.panelInput("\x13"); h.panelInput("p");
      await vi.waitFor(() => expect(h.panelLines().join("\n")).toContain("[ ] Shutdown count"));
      findPreference(h, entry.name);
      h.panelInput(" ");
      expect(h.panelLines().join("\n")).toContain("[x] Shutdown count");
      await started.promise;

      let stopped = false;
      shutdown = Promise.resolve(h.handlers.get("session_shutdown")![0]!({ type: "session_shutdown" }, h.context));
      void shutdown.then(() => { stopped = true; });
      await view;
      await flushPromises();
      expect(stopped).toBe(false);
      release.resolve();
      await shutdown;
      expect((await store.load()).usage).toEqual({ [`global:${entry.id}`]: 1 });
      expect(h.complete).not.toHaveBeenCalled();
    } finally {
      release.resolve();
      await shutdown;
      delayed.mockRestore();
    }
  });

  it("does not broadcast a ranking read failure as a startup Preferences warning", async () => {
    const h = await makeHarness();
    await writeFile(join(h.agentDir, "prompt-refine-preference-usage.json"), "invalid counts");
    h.notifications.length = 0;
    await h.reload();
    expect(h.notifications.join("\n")).not.toMatch(/Preferences:|usage JSON/);
  });

  it("uses typed rewrites only after explicit selection and never inherits them on a new original", async () => {
    const h = await makeHarness();
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const metadata = { kind: "rewrite", description: "Metadata never injected 中文", activation: "manual" } as const;
    const body = "Keep existing parallel questions as separate items.";
    await store.save("project", { name: "Structure", body, metadata });
    await store.save("global", { name: "Same structure", body, metadata });
    const libraryPath = join(h.agentDir, "prompt-refine-preferences.json");
    const library = JSON.parse(await readFile(libraryPath, "utf8"));
    library.entries.push({ id: "legacy-language", version: 1, name: "English response", body: "Answer in English.",
      metadata: { kind: "task", description: "Response language", activation: "manual" } });
    await writeFile(libraryPath, JSON.stringify(library));
    await writeFile(join(h.agentDir, "prompt-refine-global-preference-defaults.json"), JSON.stringify({
      version: 1, preferences: ["global:legacy-language", "builtin:plan-only"],
    }));
    await h.reload();
    h.holdPanel(); const view = h.command("", h.context);
    h.panelInput("n"); h.panelInput("Why? How?"); h.panelInput("\x13");
    expect(h.panelLines().join("\n")).toContain("Preferences · 0 selected");
    expect(h.complete).not.toHaveBeenCalled();
    h.panelInput("p");
    await vi.waitFor(() => expect(h.panelLines().join("\n")).not.toContain("Working…"));
    expect(h.panelLines().join("\n")).not.toMatch(/Automatically selected|English response|Plan Only|Task requirements/);
    h.panelInput("/"); h.panelInput("Structure"); h.panelInput("\r");
    h.panelInput(" "); h.panelInput("\x1b");
    expect(h.panelLines().join("\n")).toContain("Preferences · 1 selected");
    expect(h.panelLines().join("\n")).toContain("[x] Structure");
    expect(h.complete).not.toHaveBeenCalled();
    h.panelInput("\r"); await flushPromises();
    const first = JSON.parse((h.complete.mock.calls[0] as any[])[1].messages[0].content[0].text);
    expect(first).toMatchObject({ draft: "Why? How?", editing_instruction: `Prompt rewriting instructions (manually selected):\n${body}` });
    expect(JSON.stringify(first)).not.toContain(metadata.description);
    expect(JSON.stringify(first)).not.toContain("Answer in English.");
    h.panelInput("n"); h.panelInput("先检查，再解释。 What? Why?"); h.panelInput("\x13");
    expect(h.panelLines().join("\n")).toContain("Preferences · 0 selected");
    h.panelInput("\r"); await flushPromises();
    const second = JSON.parse((h.complete.mock.calls[1] as any[])[1].messages[0].content[0].text);
    expect(second).not.toHaveProperty("editing_instruction");
    expect(h.sent).toEqual([]); expect(h.editorWrites).toEqual([]);
    h.panelInput("q"); await view;
  });

  it.each(["always", "parallel", "sequence"])("never auto-selects legacy %s preferences in shortcut or command requests, but keeps manual selection available", async (match) => {
    const h = await makeHarness();
    const path = join(h.agentDir, "prompt-refine-preferences.json");
    const body = "LEGACY BODY: only send after explicit selection.";
    const content = JSON.stringify({ version: 2, entries: [{ id: "legacy", version: 1, name: "Legacy structure", body,
      metadata: { kind: "rewrite", description: "Old configuration", activation: "auto", match } }] });
    await writeFile(path, content); await h.reload();
    h.setEditorText("先检查，再解释。 Why? How?"); await trigger(h);
    await h.command("optimize First inspect, then explain. 为什么？怎么办？", h.context); await flushPromises();
    for (const call of h.complete.mock.calls) {
      const packet = JSON.parse((call as any[])[1].messages[0].content[0].text);
      expect(packet).not.toHaveProperty("editing_instruction");
      expect(JSON.stringify(packet)).not.toContain(body);
    }
    expect(h.complete).toHaveBeenCalledTimes(2);
    h.holdPanel(); const view = h.command("", h.context);
    h.panelInput("n"); h.panelInput("Manual original"); h.panelInput("\x13"); h.panelInput("p");
    await vi.waitFor(() => expect(h.panelLines().join("\n")).not.toContain("Working…"));
    expect(h.panelLines().join("\n")).toContain("0 selected");
    h.panelInput(" "); h.panelInput("\x1b");
    expect(h.complete).toHaveBeenCalledTimes(2);
    h.panelInput("\r"); await flushPromises();
    const packet = JSON.parse((h.complete.mock.calls[2] as any[])[1].messages[0].content[0].text);
    expect(packet.editing_instruction).toBe(`Prompt rewriting instructions (manually selected):\n${body}`);
    expect(await readFile(path, "utf8")).toBe(content);
    expect(h.sent).toEqual([]); expect(h.editorWrites).toEqual([]);
    h.panelInput("q"); await view;
  });

  it("carries only selected frozen manual edit evidence across revisions without growing an edit conversation", async () => {
    const h = await makeHarness();
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const translation = await store.save("project", { name: "Translation", body: "Translate the prompt to English.",
      metadata: { kind: "rewrite", activation: "manual", description: "Private description" } });
    await store.save("global", { name: "Unselected", body: "UNSELECTED BODY", metadata: {
      kind: "rewrite", activation: "manual", description: "Unselected metadata" } });
    await h.reload();
    h.holdPanel(); const view = h.command("", h.context);
    h.panelInput("n"); h.panelInput("解释缓存。"); h.panelInput("\x13"); h.panelInput("p");
    await vi.waitFor(() => expect(h.panelLines().join("\n")).not.toContain("Working…"));
    h.panelInput("/"); h.panelInput("Translation"); h.panelInput("\r");
    h.panelInput(" "); h.panelInput("\x1b");
    h.complete.mockResolvedValueOnce(refinement("Explain caching."));
    h.panelInput("\r"); await flushPromises();
    await store.save("project", { name: "Changed", body: "NEW LIBRARY BODY" }, translation);
    const packet = (index: number) => JSON.parse((h.complete.mock.calls[index] as any[])[1].messages[0].content[0].text);
    expect(packet(0).editing_instruction).not.toContain("UNSELECTED BODY");
    expect(packet(0).editing_instruction).toContain(translation.body);
    for (const [instruction, result] of [["再短一点。", "Explain caching briefly."], ["改回中文。", "简述缓存。"],
      ["保留字面量。", "简述缓存。"], ["保留命令原样。", "简述缓存。"]]) {
      h.panelInput("f"); h.panelInput(instruction!);
      h.complete.mockResolvedValueOnce(refinement(result!));
      h.panelInput("\x13"); await flushPromises();
    }
    expect(h.complete).toHaveBeenCalledTimes(5);
    for (const index of [1, 2, 3, 4]) {
      const sent = packet(index);
      expect(sent.historical_editing_context.initial_instruction).toBe(`Prompt rewriting instructions (manually selected):\n${translation.body}`);
      expect(sent).not.toHaveProperty("editing_instruction");
      for (const absent of ["UNSELECTED BODY", "NEW LIBRARY BODY", "Private description"]) expect(JSON.stringify(sent)).not.toContain(absent);
    }
    expect(packet(1).historical_editing_context).not.toHaveProperty("previous_revision_instruction");
    expect(packet(2).historical_editing_context.previous_revision_instruction).toBe("再短一点。");
    expect(packet(3).historical_editing_context.previous_revision_instruction).toBe("改回中文。");
    expect(JSON.stringify(packet(3))).not.toContain("再短一点。");
    expect(packet(3).previous_candidate).toBe("简述缓存。");
    // Structural coverage only: the explicit correction has now left the window.
    // Real model compliance is measured separately by revision-semantics.live.test.ts.
    expect(packet(4).previous_candidate).toBe("简述缓存。");
    expect(packet(4).historical_editing_context.previous_revision_instruction).toBe("保留字面量。");
    expect(JSON.stringify(packet(4))).not.toContain("改回中文。");
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
    h.panelInput("q"); await view;
  });

  it("uses selected initial requirements on the one-off model path without changing defaults", async () => {
    const h = await makeHarness({ configureModel: false });
    const entry = await new PreferenceStore(h.agentDir, h.context.cwd).save("global", { name: "Ordered setup instructions", body: "Ask for ordered steps when sequence matters." });
    h.holdPanel(); const view = h.command("", h.context);
    h.panelInput("n"); h.panelInput("Explain setup, do not implement."); h.panelInput("\x13");
    h.panelInput("p"); await vi.waitFor(() => expect(h.panelLines().join("\n")).not.toContain("Working…"));
    findPreference(h, entry.name);
    h.panelInput(" "); h.panelInput("\x1b");
    expect(h.complete).not.toHaveBeenCalled();
    h.panelInput("m"); await flushPromises(); h.panelInput("\r");
    await vi.waitFor(() => expect(h.panelLines().join("\n")).not.toContain("Run original with another model"));
    expect(h.complete).toHaveBeenCalledTimes(1);
    const packet = JSON.parse((h.complete.mock.calls[0] as any[])[1].messages[0].content[0].text);
    expect(packet).toMatchObject({ draft: "Explain setup, do not implement.", editing_instruction: `Saved editing requirements (manually selected):\n${entry.body}` });
    expect(JSON.parse(await readFile(join(h.agentDir, "prompt-refine.json"), "utf8"))).not.toHaveProperty("model");
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
    h.panelInput("q"); await view;
  });

  it("copies an already-run original without inheriting its preferences into the new task", async () => {
    const h = await makeHarness();
    await new PreferenceStore(h.agentDir, h.context.cwd).save("global", { name: "Sections", body: "Ask for useful topic headings." });
    h.holdPanel(); const view = h.command("", h.context);
    h.panelInput("n"); h.panelInput("Original"); h.panelInput("\x13"); h.panelInput("p");
    await vi.waitFor(() => expect(h.panelLines().join("\n")).not.toContain("Working…"));
    findPreference(h, "Sections");
    h.panelInput(" "); h.panelInput("\x1b"); h.panelInput("\r"); await flushPromises();
    h.panelInput("i"); h.panelInput(" copied"); h.panelInput("\x13");
    expect(h.panelLines().join("\n")).toContain("Preferences · 0 selected");
    h.panelInput("\r"); await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(2);
    const packets = h.complete.mock.calls.map((call: any[]) => JSON.parse(call[1].messages[0].content[0].text));
    expect(packets[0]).toHaveProperty("editing_instruction", "Saved editing requirements (manually selected):\nAsk for useful topic headings.");
    expect(packets[1]).not.toHaveProperty("editing_instruction");
    expect(packets[1].draft).toBe("Original copied");
    h.panelInput("q"); await view;
  });

  it("composes saved preference snapshots into the existing request, only after returning and Ctrl+S", async () => {
    const harness = await makeHarness();
    const store = new PreferenceStore(harness.agentDir, harness.context.cwd);
    const entry = await store.save("global", { name: "Keep literal", body: "Keep all commands unchanged." });
    await trigger(harness);
    harness.holdPanel(); const view = harness.command("view", harness.context);
    harness.panelInput("f"); harness.panelInput("\t"); harness.panelInput("\r");
    await vi.waitFor(() => expect(harness.panelLines(100).join("\n")).not.toContain("Working…"));
    findPreference(harness, entry.name);
    harness.panelInput(" ");
    harness.panelInput("\x13");
    expect(harness.complete).toHaveBeenCalledTimes(1);
    harness.panelInput("\x1b");
    await store.save("global", { name: "Changed", body: "New library body" }, entry);
    harness.panelInput("\x1b[Z"); harness.panelInput("Shorten examples."); harness.panelInput("\x13");
    await flushPromises();
    const packet = JSON.parse((harness.complete.mock.calls[1] as any[])[1].messages[0].content[0].text);
    expect(packet).toMatchObject({ operation: "revise", original_draft: "Draft A", previous_candidate: "Refined prompt",
      revision_instruction: "Saved editing requirements (manually selected):\nKeep all commands unchanged.\n\nCurrent user instructions:\nShorten examples." });
    expect(harness.editorWrites).toEqual([]); expect(harness.sent).toEqual([]);
    harness.panelInput("q"); await view;
  });

  it("refreshes an edited preference for this revision only when explicitly reselected", async () => {
    const h = await makeHarness();
    const store = new PreferenceStore(h.agentDir, h.context.cwd);
    const entry = await store.save("project", { name: "Keep examples", body: "Keep the first example." });
    const other = await store.save("project", { name: "Keep caveats", body: "Keep existing caveats." });
    await trigger(h); h.holdPanel(); const view = h.command("view", h.context);
    const output = () => h.panelLines(100).join("\n");
    h.panelInput("f"); h.panelInput("\t"); h.panelInput("\r");
    await vi.waitFor(() => expect(output()).not.toContain("Working…"));
    findPreference(h, entry.name); h.panelInput(" ");
    findPreference(h, other.name); h.panelInput(" ");
    expect(output()).toContain("2 selected");
    findPreference(h, entry.name); h.panelInput("e");
    h.panelInput("\x01"); h.panelInput("Updated: "); h.panelInput("\x13");
    await vi.waitFor(() => expect(output()).toContain("Saved to library"));
    expect(output()).toContain("2 selected");
    h.panelInput("s"); findPreference(h, entry.name); h.panelInput("\r");
    expect(output()).toContain("Library changed; snapshot kept");
    expect(output()).toContain(entry.body);
    h.panelInput("\x1b"); h.panelInput(" ");  // Deselect the old snapshot.
    h.panelInput("s"); h.panelInput(" ");       // Select the current library text.
    findPreference(h, other.name); h.panelInput(" ");
    expect(output()).toContain("1 selected");
    h.panelInput("\x13"); expect(h.complete).toHaveBeenCalledTimes(1);
    h.panelInput("\x1b");
    expect(output()).toContain("Preferences: 1 · Keep examples");
    expect(h.complete).toHaveBeenCalledTimes(1);
    h.panelInput("\x13"); await flushPromises();
    expect(h.complete).toHaveBeenCalledTimes(2);
    const packet = JSON.parse((h.complete.mock.calls[1] as any[])[1].messages[0].content[0].text);
    expect(packet.revision_instruction).toBe(`Saved editing requirements (manually selected):\nUpdated: ${entry.body}`);
    expect(JSON.stringify(packet)).not.toContain(other.body);
    expect(h.editorWrites).toEqual([]); expect(h.sent).toEqual([]);
    h.panelInput("q"); await view;
  });

  it("checks total composed length and retains preferences when a candidate becomes stale", async () => {
    const harness = await makeHarness({ config: { maxDraftChars: 30 } });
    await new PreferenceStore(harness.agentDir, harness.context.cwd).save("global", { name: "Long", body: "1234567890123456789012345" });
    await trigger(harness); harness.holdPanel(); const view = harness.command("view", harness.context);
    harness.panelInput("f"); harness.panelInput("Extra"); harness.panelInput("\t"); harness.panelInput("\r");
    await vi.waitFor(() => expect(harness.panelLines(100).join("\n")).not.toContain("Working…"));
    findPreference(harness, "Long");
    harness.panelInput(" "); harness.panelInput("\x1b");
    harness.panelInput("\x13");
    expect(harness.panelLines(100).join("\n")).toContain("exceed 30");
    expect(harness.complete).toHaveBeenCalledTimes(1);
    harness.complete.mockResolvedValueOnce(refinement("New background candidate"));
    harness.setEditorText("New original"); await trigger(harness);
    harness.panelInput("\r");
    await vi.waitFor(() => expect(harness.panelLines(100).join("\n")).not.toContain("Working…"));
    findPreference(harness, "Long");
    expect(harness.panelLines(100).join("\n")).toContain("[x] Long");
    harness.panelInput(" ");
    expect(harness.panelLines(100).join("\n")).toContain("result changed");
    expect(harness.panelLines(100).join("\n")).toContain("[x] Long");
    harness.panelInput("\x1b"); harness.panelInput("\x13");
    expect(harness.panelLines(100).join("\n")).toContain("result changed");
    expect(harness.panelLines(100).join("\n")).toContain("Preferences: 1");
    expect(harness.panelLines(100).join("\n")).not.toContain("New background candidate");
    expect(harness.panelLines(60).join("\n")).not.toContain("New background candidate");
    expect(harness.complete).toHaveBeenCalledTimes(2);
    harness.panelInput("\x1b"); harness.panelInput("q"); await view;
  });
});
