import { getKeybindings } from "@earendil-works/pi-tui";
import { expect, it, vi } from "vitest";
import { DEFAULT_CONFIG } from "../../src/config.js";
import { panelLayout } from "../../src/panel-layout.js";
import { bindingsFrom } from "../../src/shortcut-bindings.js";
import { ShortcutPage, type ShortcutSettings } from "../../src/ui/shortcut-page.js";
import { getThemeByName } from "../support/pi-theme.js";

it.each([false, true])("retains keyboard shortcut feedback and hints during a retry (slow save: %s)", async (slow) => {
  const active = bindingsFrom(DEFAULT_CONFIG);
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
    expect(before.at(-1)).toContain("Ctrl+S");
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
    expect(result).toContain("Saved: Unbound");
    expect(result).not.toMatch(/Not saved|Saving…/);
    expect(back).not.toHaveBeenCalled();
  } finally { page.dispose(); vi.useRealTimers(); }
});
