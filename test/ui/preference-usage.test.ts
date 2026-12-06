import { describe, expect, it, vi } from "vitest";
import { PreferencePanel } from "../../src/preference-panel.js";
import { a, b, ctrlS, down, highlightedRow, left, loaded, right, setup, text, up } from "../support/preference-panel.js";

describe("preference usage ranking", () => {
  it("wraps, ranks all entries on load, and records only successful selections", async () => {
    const f = setup([], "", "dark", [
      { ...a, metadata: { kind: "rewrite", description: "Rewriting note", activation: "manual" } },
      { ...b, metadata: { kind: "result", description: "Task note", activation: "manual" } },
    ]);
    f.library.usage = { "project:b": 3, "global:a": 1 };
    const recordSelection = vi.fn(async () => {});
    Object.assign(f.repo, { recordSelection });
    f.panel.dispose();
    f.panel = new PreferencePanel(f.tui, f.theme, f.keys, f.repo, [], "", 16000, { back: f.close, updateSelection: f.updateSelection });
    await loaded(f.panel);
    expect(highlightedRow(f.panel)).toContain(b.name);
    const list = text(f.panel).split("\n").map((line) => line.split("│")[0]).join("\n");
    expect(list).not.toMatch(/Prompt rewriting|Task requirements/);
    f.panel.handleInput(up); expect(highlightedRow(f.panel)).toContain(a.name);
    f.updateSelection.mockReturnValueOnce("Rejected");
    f.panel.handleInput(" "); expect(recordSelection).not.toHaveBeenCalled();
    f.panel.handleInput(" "); expect(recordSelection).toHaveBeenCalledOnce();
    expect(highlightedRow(f.panel)).toContain(a.name);
    f.panel.handleInput(" "); expect(recordSelection).toHaveBeenCalledOnce();
    f.panel.handleInput(down); expect(highlightedRow(f.panel)).toContain(b.name);
    f.panel.dispose();
  });

  it.each(["rejection", "throw", "unsupported"])("keeps the selection when recording is a %s", async (mode) => {
    const f = setup();
    if (mode === "rejection") Object.assign(f.repo, { recordSelection: async () => { throw new Error("disk full"); } });
    if (mode === "throw") Object.assign(f.repo, { recordSelection: () => { throw new Error("disk full"); } });
    await loaded(f.panel);
    expect(() => f.panel.handleInput(" ")).not.toThrow();
    if (mode === "unsupported") expect(text(f.panel)).not.toContain("Selection count not saved");
    else await vi.waitFor(() => expect(text(f.panel)).toContain("Selection count not saved: disk full"));
    expect(f.updateSelection).toHaveBeenCalledOnce();
    expect(highlightedRow(f.panel)).toContain("[x]");
    f.panel.dispose();
  });

  it("does not treat a ranking failure as a library, Defaults, or add failure", async () => {
    const f = setup();
    f.panel.dispose();
    f.library.usageError = "invalid counts";
    Object.assign(f.repo, { setGlobalDefault: vi.fn(async () => f.library) });
    const panel = new PreferencePanel(f.tui, f.theme, f.keys, f.repo, [], "Keep formatting.", 16000,
      { back: f.close, updateSelection: f.updateSelection });
    await loaded(panel);
    expect(text(panel)).toContain("Ranking counts unavailable: invalid counts");
    expect(text(panel)).not.toContain("Load failed");
    panel.handleInput(right);
    expect(text(panel)).not.toContain("invalid counts");
    expect(text(panel)).toContain("Applies to future drafts");
    panel.handleInput(left);
    panel.handleInput("n"); panel.handleInput("New preference"); panel.handleInput(ctrlS);
    await loaded(panel, "Saved; not selected.");
    expect(text(panel)).not.toContain("Refresh failed");
    expect(highlightedRow(panel)).toContain("New preference");
    panel.dispose();
  });
});
