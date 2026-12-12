import { getKeybindings, visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "../../src/config.js";
import { panelLayout } from "../../src/panel-layout.js";
import { ShortcutPage, type ShortcutSettings } from "../../src/ui/shortcut-page.js";
import { getThemeByName } from "../support/pi-theme.js";

it.each(["dark", "light"])("keeps the active shortcut row visible through navigation and resize (%s)", (name) => {
  const active = { ...DEFAULT_CONFIG.shortcuts, view: "alt+v" as const };
  const page = new ShortcutPage({ active, saved: () => active, save: vi.fn() }, getKeybindings(), vi.fn(), vi.fn());
  const theme = getThemeByName(name)!;
  const selectedBg = theme.bg("selectedBg", "marker").split("marker")[0]!;
  const labels = ["Refine / Open", "View Refine", "Choose optimizer model", "Cycle optimizer model", "Restore original draft", "Cancel refinement"];
  const values = ["Ctrl+\\", "Alt+V", ...Array<string>(4).fill("Disabled")];
  const wide = panelLayout(120, 24);
  const rows = page.render(wide, theme).map(stripVTControlCharacters);
  const valueColumns = labels.map((label, i) => {
    const row = rows.find(line => line.includes(label));
    expect(row).toContain(values[i]);
    return row!.indexOf(values[i]!);
  });
  expect(new Set(valueColumns).size).toBe(1);
  expect(rows.join("\n")).not.toMatch(/Preferences|Unbound|Current until \/reload|Ctrl\+S/);

  for (const [i, label] of labels.entries()) {
    for (const [width, height] of [[120, 24], [52, 8], [22, 8], [52, 12], [120, 24]] as const) {
      const layout = panelLayout(width, height);
      const lines = page.render(layout, theme);
      const selected = lines.find(line => stripVTControlCharacters(line).trimStart().startsWith("› "))!;
      if (width >= 52) expect(selected).toContain(label);
      expect(selected).toContain(values[i]);
      expect(selected).toContain(selectedBg + theme.fg("accent", "› "));
      expect(visibleWidth(selected)).toBe(layout.inset + layout.innerWidth);
      expect(lines).toHaveLength(layout.height);
      expect(lines.every(line => visibleWidth(line) <= width)).toBe(true);
      expect(lines.at(-1)).toContain("↑↓");
    }
    page.input("\x1b[B", false);
  }
  expect(page.render(wide, theme).map(stripVTControlCharacters).join("\n")).toContain("› Refine / Open");
  page.input("\x1b[A", false);
  expect(page.render(wide, theme).map(stripVTControlCharacters).join("\n")).toContain("› Cancel refinement");
  page.dispose();
});

it.each([false, true])("retains keyboard shortcut feedback and hints during a retry (slow save: %s)", async (slow) => {
  const active = DEFAULT_CONFIG.shortcuts;
  let saved = active;
  let resolve!: (ok: boolean) => void;
  const save = vi.fn<ShortcutSettings["save"]>().mockResolvedValueOnce(false)
    .mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const redraw = vi.fn();
  const back = vi.fn();
  const page = new ShortcutPage({ active, saved: () => saved, save }, getKeybindings(), back, redraw);
  const layout = panelLayout(42, 24);
  const theme = getThemeByName("dark")!;
  const render = () => page.render(layout, theme);
  vi.useFakeTimers();
  try {
    page.input("d", false);
    page.input("\x13", false);
    await vi.advanceTimersByTimeAsync(0);
    const before = render();
    const feedbackRow = before.findIndex((line) => line.includes("Not saved."));
    expect(feedbackRow).toBeGreaterThan(0);
    expect(stripVTControlCharacters(before.at(-1)!)).toContain("^S Save");
    redraw.mockClear();
    page.input("\x13", false);
    page.input("\x13", false);
    page.input("\x1b", false);
    await vi.advanceTimersByTimeAsync(149);
    expect(render()).toEqual(before);
    expect(redraw).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(2);
    let pending = before;
    if (slow) {
      await vi.advanceTimersByTimeAsync(1);
      pending = render();
      expect(redraw).toHaveBeenCalledOnce();
      expect(pending[feedbackRow]).toContain(theme.fg("muted", "Saving…"));
      expect(pending.slice(0, feedbackRow)).toEqual(before.slice(0, feedbackRow));
      expect(pending.at(-1)).toBe(before.at(-1));
    }
    expect(save).toHaveBeenLastCalledWith({ ...active, optimize: null });
    saved = { ...active, optimize: null };
    expect(render()).toEqual(pending);
    resolve(true);
    await vi.advanceTimersByTimeAsync(1);
    const result = render().join("\n");
    expect(result).toContain("Saved. Run /reload to apply.");
    expect(result).toContain("Disabled");
    expect(result).toContain("Current until /reload:");
    expect(result).not.toMatch(/Not saved|Saving…/);
    expect(back).not.toHaveBeenCalled();
  } finally { page.dispose(); vi.useRealTimers(); }
});
