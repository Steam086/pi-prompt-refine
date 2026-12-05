import { describe, expect, it, vi } from "vitest";
import { PreferencePanel } from "../../src/preference-panel.js";
import { a, b, down, highlightedRow, loaded, setup, text, up } from "../support/preference-panel.js";

describe("preference usage ranking", () => {
  it("wraps, ranks all entries on load, and records only successful selections", async () => {
    const f = setup();
    f.library.usage = { "project:b": 3, "global:a": 1 };
    const recordSelection = vi.fn(async () => {});
    Object.assign(f.repo, { recordSelection });
    f.panel.dispose();
    f.panel = new PreferencePanel(f.tui, f.theme, f.keys, f.repo, [], "", 16000, { back: f.close, updateSelection: f.updateSelection });
    await loaded(f.panel);
    expect(highlightedRow(f.panel)).toContain(b.name);
    f.panel.handleInput(up); expect(highlightedRow(f.panel)).toContain(a.name);
    f.updateSelection.mockReturnValueOnce("Rejected");
    f.panel.handleInput(" "); expect(recordSelection).not.toHaveBeenCalled();
    f.panel.handleInput(" "); expect(recordSelection).toHaveBeenCalledOnce();
    expect(highlightedRow(f.panel)).toContain(a.name);
    f.panel.handleInput(" "); expect(recordSelection).toHaveBeenCalledOnce();
    f.panel.handleInput(down); expect(highlightedRow(f.panel)).toContain(b.name);
    f.panel.dispose();
  });

  it("reports a failed usage write without undoing the selection", async () => {
    const f = setup();
    Object.assign(f.repo, { recordSelection: vi.fn(async () => { throw new Error("disk full"); }) });
    await loaded(f.panel);
    f.panel.handleInput(" ");
    await vi.waitFor(() => expect(text(f.panel)).toContain("Usage not saved: disk full"));
    expect(f.updateSelection).toHaveBeenCalledOnce();
    f.panel.dispose();
  });
});
