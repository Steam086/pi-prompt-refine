import { visibleWidth } from "@earendil-works/pi-tui";
import { describe, expect, it, vi } from "vitest";
import { SessionPreferences } from "../../src/app/session-preferences.js";
import { PreferencePanel } from "../../src/preference-panel.js";
import { panelLayout } from "../../src/panel-layout.js";
import { preferenceKey, selectPreference } from "../../src/revision-preferences.js";
import { formatKeyHint } from "../../src/key-hints.js";
import { a, b, enter, esc, highlightedRow, loaded, setup, tab, text } from "../support/preference-panel.js";

describe.each(["dark", "light"])("project default controls (%s)", (themeName) => {
  it("styles defaults independently of selection, keeps only three management actions, and clears hidden selections", async () => {
    const f = setup([selectPreference(a), selectPreference(b)], "Keep free text.", themeName);
    await loaded(f.panel);
    const setProjectDefault = vi.fn(async (entry, enabled) => {
      f.library.projectOverrides = enabled ? [{ key: preferenceKey(entry), enabled }] : [];
      return structuredClone(f.library);
    });
    Object.assign(f.repo, { setProjectDefault });
    f.panel.handleInput("g");
    await vi.waitFor(() => expect(text(f.panel)).toContain("Project default enabled"));
    let lines = f.panel.render(100);
    expect(lines.join("\n")).toContain(f.theme.fg("text", "g+"));
    expect(lines.join("\n")).toContain(f.theme.fg("muted", "Project default: On"));
    f.panel.handleInput(enter);
    expect(f.panel.render(100).join("\n")).toContain(f.theme.fg("muted", "Project default: On · future drafts"));
    f.panel.handleInput(esc);
    expect(lines.join("\n")).toContain(formatKeyHint(["g", "Project default"], f.theme));
    expect(lines.join("\n")).toContain(formatKeyHint(["c", "Clear all"], f.theme));
    for (const action of [["n", "Add"], ["e", "Edit"], ["d", "Delete"]] as const) {
      expect(lines.join("\n")).toContain(formatKeyHint(action, f.theme));
    }
    expect(text(f.panel)).toMatch(/\[x\] Concise 中文 +g\+ +Global/);
    expect(f.updateSelection).not.toHaveBeenCalled();
    f.panel.handleInput(" "); expect(text(f.panel)).toMatch(/\[ \] Concise 中文 +g\+ +Global/);
    f.panel.handleInput("/"); f.panel.handleInput("Literal"); f.panel.handleInput(enter);
    f.panel.handleInput("c"); expect(text(f.panel)).toContain("Selection cleared");
    for (const [width, rows] of [[100, 40], [40, 16], [20, 8], [12, 6], [1, 6], [100, 40]]) {
      f.terminal.rows = rows!; f.panel.invalidate(); lines = f.panel.render(width!);
      expect(lines).toHaveLength(panelLayout(width!, rows!).height);
      expect(lines.every((line) => visibleWidth(line) <= width!)).toBe(true);
      f.panel.handleInput("\x1b[6~"); f.panel.handleInput("\x1b[5~");
    }
    expect(f.updateSelection).toHaveBeenLastCalledWith([]);
    f.panel.handleInput(esc); expect(f.close).toHaveBeenCalledExactlyOnceWith();
    expect(f.library.projectOverrides).toEqual([{ key: preferenceKey(a), enabled: true }]);
    expect(setProjectDefault).toHaveBeenCalledTimes(1);
    f.panel.dispose();
  });

  it("shows session overrides alongside saved defaults and keeps their styling independent of focus", async () => {
    const f = setup([], "", themeName);
    f.panel.dispose();
    const key = preferenceKey(a);
    f.library.globalDefaults = [key];
    const setProjectDefault = vi.fn(async () => {
      f.library.projectOverrides = [{ key, enabled: false }];
      return structuredClone(f.library);
    });
    const session = new SessionPreferences().target("session", () => true, () => 16000);
    const panel = new PreferencePanel(f.tui, f.theme, f.keys, { ...f.repo, setProjectDefault, setGlobalDefault: vi.fn() },
      [], "", 16000, { back: f.close, session }, "session");
    panel.focused = true;
    const row = () => panel.render(100).find((line) => line.includes(a.name) && /\[[x ]\]/.test(line));

    await loaded(panel);
    expect(highlightedRow(panel)).toMatch(/\[x\] Concise 中文 +G\+ +Global/);
    expect(row()).toContain(f.theme.fg("text", "[x]"));
    expect(text(panel)).toContain("Space Session g Project default G Global default r Reset override Enter Read s Selected only");
    panel.handleInput(" ");
    expect(highlightedRow(panel)).toMatch(/\[ \] Concise 中文 +S G\+ +Global/);
    expect(row()).toContain(f.theme.fg("muted", "[ ]"));
    expect(row()).toContain(f.theme.fg("accent", "S"));

    panel.handleInput("g"); await loaded(panel, "Project default disabled");
    expect(highlightedRow(panel)).toMatch(/\[ \] Concise 中文 +S g− G\+ +Global/);
    panel.handleInput("r");
    expect(highlightedRow(panel)).toMatch(/\[ \] Concise 中文 +g− G\+ +Global/);
    panel.handleInput(" ");
    expect(highlightedRow(panel)).toMatch(/\[x\] Concise 中文 +S g− G\+ +Global/);
    expect(row()).toContain(f.theme.fg("accent", "[x]"));
    expect(row()).toContain(f.theme.fg("text", f.theme.bold(a.name)));
    expect(row()).toContain(f.theme.getBgAnsi("selectedBg"));
    panel.handleInput(tab);
    expect(row()).toContain(f.theme.fg("accent", "[x]"));
    expect(row()).toContain(f.theme.fg("text", a.name));
    expect(row()).not.toContain(f.theme.getBgAnsi("selectedBg"));
    panel.handleInput(tab); panel.handleInput("s");
    expect(highlightedRow(panel)).toMatch(/\[x\] Concise 中文 +Global/);
    expect(session.override(key)).toBe(true);
    panel.dispose();
  });

  it("keeps save failure feedback semantic and visible at narrow/short sizes without changing selection", async () => {
    const f = setup([selectPreference(a)], "", themeName); await loaded(f.panel);
    Object.assign(f.repo, { setProjectDefault: vi.fn(async () => { throw new Error("Disk unavailable 中文😀\x1b[999C"); }) });
    f.panel.handleInput("g"); await vi.waitFor(() => expect(text(f.panel)).toContain("Project default not saved"));
    for (const [width, rows] of [[100, 40], [40, 16], [20, 8], [12, 6], [100, 40]]) {
      f.terminal.rows = rows!;
      const lines = f.panel.render(width!);
      expect(lines.every((line) => visibleWidth(line) <= width!)).toBe(true);
      expect(lines.join("\n")).toContain(f.theme.fg("error", "⚠").split("⚠")[0] + "⚠");
      expect(lines.join("\n")).not.toContain("\x1b[999C");
    }
    expect(f.updateSelection).not.toHaveBeenCalled();
    f.panel.dispose();
  });

  it("consumes g/c as search text and in read pages without saving defaults or clearing selections", async () => {
    const f = setup([selectPreference(a)], "", themeName); await loaded(f.panel);
    const setProjectDefault = vi.fn(); Object.assign(f.repo, { setProjectDefault });
    f.panel.handleInput(enter); f.panel.handleInput("g"); f.panel.handleInput("c"); f.panel.handleInput(esc);
    f.panel.handleInput("/"); f.panel.handleInput("g"); f.panel.handleInput("c"); f.panel.handleInput(enter);
    expect(setProjectDefault).not.toHaveBeenCalled();
    expect(f.updateSelection).not.toHaveBeenCalled();
    f.panel.dispose();
  });

  it("can disable deleted defaults even without a retained selected snapshot", async () => {
    const f = setup([], "", themeName); await loaded(f.panel); f.panel.dispose();
    const repo = { ...f.repo, load: vi.fn(async () => ({ entries: [], errors: { projectDefaults: "1 default deleted; skipped" }, projectOverrides: [{ key: "global:missing", enabled: false }] })),
      setProjectDefault: vi.fn(async () => ({ entries: [], errors: {}, projectOverrides: [] })) };
    const panel = new PreferencePanel(f.tui, f.theme, f.keys, repo, [], "", 16000, { back: f.close }, "manage");
    await loaded(panel);
    expect(text(panel)).toContain("Unavailable default");
    panel.handleInput("g"); await vi.waitFor(() => expect(text(panel)).toContain("Project default removed"));
    expect(repo.setProjectDefault).toHaveBeenCalledWith(expect.objectContaining({ id: "missing", scope: "global" }), undefined);
    panel.handleInput(esc); expect(f.close).toHaveBeenCalledWith();
    panel.dispose();
  });
});

describe("global default controls", () => {
  it("changes global defaults with literal and encoded G only on a library list, never the captured selection", async () => {
    const f = setup([selectPreference(a)], ""); await loaded(f.panel);
    const setGlobalDefault = vi.fn(async (entry, enabled) => {
      f.library.globalDefaults = enabled ? [preferenceKey(entry)] : [];
      return structuredClone(f.library);
    });
    const setProjectDefault = vi.fn(async (entry, enabled) => {
      f.library.projectOverrides = enabled === f.library.globalDefaults?.includes(preferenceKey(entry)) ? [] : [{ key: preferenceKey(entry), enabled }];
      return structuredClone(f.library);
    });
    Object.assign(f.repo, { setGlobalDefault, setProjectDefault });
    expect(text(f.panel)).toContain("G Global default");
    f.panel.handleInput("?"); expect(text(f.panel)).toContain("across projects"); f.panel.handleInput("G"); f.panel.handleInput(esc);
    f.panel.handleInput("/"); f.panel.handleInput("G"); expect(text(f.panel)).toContain("Search: G");
    f.panel.handleInput("\x15"); f.panel.handleInput(enter);
    f.panel.handleInput("s"); f.panel.handleInput("G"); f.panel.handleInput("s");
    f.panel.handleInput("\x1b[B"); f.panel.handleInput("G"); expect(text(f.panel)).toContain("only to built-in and global entries");
    expect(text(f.panel)).not.toContain("G Global default");
    f.panel.handleInput("\x1b[A");
    f.panel.handleInput("\x1b[103;2:3u"); expect(setGlobalDefault).not.toHaveBeenCalled();
    f.panel.handleInput("G"); await loaded(f.panel, "Global default enabled");
    expect(setGlobalDefault).toHaveBeenCalledExactlyOnceWith(a, true);
    expect(text(f.panel)).toMatch(/\[x\] Concise 中文 +G\+ +Global/); expect(text(f.panel)).toContain("Global default: On");
    expect(text(f.panel)).toContain("Project default: On (inherited)");
    f.panel.handleInput("g"); await loaded(f.panel, "Project default disabled");
    expect(text(f.panel)).toContain("Project default: Off"); expect(text(f.panel)).toContain("Global default: On");
    expect(text(f.panel)).toMatch(/\[x\] Concise 中文 +g− G\+ +Global/);
    f.panel.handleInput("G"); await loaded(f.panel, "Global default disabled");
    expect(text(f.panel)).toMatch(/\[x\] Concise 中文 +g− +Global/);
    f.panel.handleInput("G"); await loaded(f.panel, "Global default enabled");
    expect(text(f.panel)).toMatch(/\[x\] Concise 中文 +g− G\+ +Global/);
    f.panel.handleInput("g"); await loaded(f.panel, "Project default enabled");
    expect(text(f.panel)).toContain("Project default: On (inherited)");
    f.panel.handleInput("\x1b[103:71;2u"); await loaded(f.panel, "Global default disabled"); expect(setGlobalDefault).toHaveBeenLastCalledWith(a, false);
    expect(text(f.panel)).toContain("[x] Concise");
    expect(setGlobalDefault).toHaveBeenCalledTimes(4); expect(setProjectDefault).toHaveBeenCalledTimes(2);
    expect(f.updateSelection).not.toHaveBeenCalled(); f.panel.dispose();
  });

  it("audits the captured global provenance after live defaults change, with no writable controls", async () => {
    const f = setup(); await loaded(f.panel); f.panel.dispose();
    const setGlobalDefault = vi.fn(), setProjectDefault = vi.fn();
    const panel = new PreferencePanel(f.tui, f.theme, f.keys, { ...f.repo, setGlobalDefault, setProjectDefault },
      [{ ...selectPreference(a), selectionSource: "global-default" }], "", 16000, { back: f.close }, "audit");
    await loaded(panel); expect(text(panel)).toMatch(/\[x\] Concise 中文 +G\+ +Global/); expect(text(panel)).toContain("Global default");
    panel.handleInput("G"); panel.handleInput("g"); panel.handleInput(enter);
    expect(text(panel)).toContain("Global default"); expect(text(panel)).toContain("Selected snapshot");
    expect(text(panel)).not.toContain("Global default: Off");
    expect(setProjectDefault).not.toHaveBeenCalled(); expect(setGlobalDefault).not.toHaveBeenCalled(); panel.dispose();
  });
});
