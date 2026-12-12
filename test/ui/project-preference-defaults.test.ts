import { visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { SessionPreferences } from "../../src/app/session-preferences.js";
import { PreferencePanel } from "../../src/preference-panel.js";
import { panelGeometry, panelLayout } from "../../src/panel-layout.js";
import { preferenceKey, selectPreference, type PreferenceRepository } from "../../src/revision-preferences.js";
import { a, b, backTab, down, enter, esc, highlightedRow, left, loaded, right, setup, tab, text, up } from "../support/preference-panel.js";

function defaultsSetup(theme: string, purpose: "revise" | "session" | "audit" = "revise", entries = [a, b]) {
  const f = setup([], "Keep free text.", theme, entries);
  f.panel.dispose();
  const key = preferenceKey(a);
  f.library.globalDefaults = [key];
  const setProjectDefault = vi.fn<NonNullable<PreferenceRepository["setProjectDefault"]>>(async (entry, enabled) => {
    const key = preferenceKey(entry);
    const rest = (f.library.projectOverrides ?? []).filter((override) => override.key !== key);
    f.library.projectOverrides = enabled === undefined ? rest : [...rest, { key, enabled }];
    return structuredClone(f.library);
  });
  const setGlobalDefault = vi.fn<NonNullable<PreferenceRepository["setGlobalDefault"]>>(async (entry, enabled) => {
    const key = preferenceKey(entry);
    const rest = (f.library.globalDefaults ?? []).filter((value) => value !== key);
    f.library.globalDefaults = enabled ? [...rest, key] : rest;
    return structuredClone(f.library);
  });
  const session = new SessionPreferences().target("session", () => true, () => 16000);
  const panel = new PreferencePanel(f.tui, f.theme, f.keys, { ...f.repo, setProjectDefault, setGlobalDefault },
    purpose === "session" ? [] : [{ ...selectPreference(a), selectionSource: "global-default" }, selectPreference(b)], "", 16000,
    { back: f.close, updateSelection: f.updateSelection, session: purpose === "session" ? session : undefined }, purpose);
  panel.focused = true;
  return { ...f, panel, key, session, setGlobalDefault, setProjectDefault };
}

describe.each(["dark", "light"])("Defaults view (%s)", (themeName) => {
  it("shows explicit values in their own view, keeps the captured selection, and restores the library position", async () => {
    const f = defaultsSetup(themeName); await loaded(f.panel);
    expect(text(f.panel).split("\n").at(-1)).toContain("→ Defaults");
    const before = highlightedRow(f.panel);
    expect(before).toMatch(/\[x\] Concise 中文 +Global/);
    f.panel.handleInput("g"); f.panel.handleInput("G"); f.panel.handleInput("\x1b[103:71;2u");
    expect(f.setProjectDefault).not.toHaveBeenCalled(); expect(f.setGlobalDefault).not.toHaveBeenCalled();
    f.panel.handleInput(right); f.panel.handleInput(right);
    expect(text(f.panel)).toMatch(/Concise 中文 +› Inherit +On/);
    expect(text(f.panel)).toContain("Space Change · Tab Column · ↑↓ Move · ←/Esc Library");
    expect(text(f.panel)).not.toMatch(/\[[x ]\]|n Add|e Edit|x Delete/);
    f.panel.handleInput(tab); expect(highlightedRow(f.panel)).toMatch(/Concise 中文 +Inherit +› On/);
    f.panel.handleInput(backTab); expect(highlightedRow(f.panel)).toMatch(/Concise 中文 +› Inherit +On/);
    expect(f.setProjectDefault).not.toHaveBeenCalled(); expect(f.setGlobalDefault).not.toHaveBeenCalled();
    for (const [value, enabled] of [["On", true], ["Off", false], ["Inherit", undefined]] as const) {
      f.panel.handleInput(" "); await loaded(f.panel, `Project default saved: ${value}`);
      expect(f.setProjectDefault).toHaveBeenLastCalledWith(a, enabled, { explicit: true });
      expect(highlightedRow(f.panel)).toContain(`› ${value}`);
    }
    f.panel.handleInput(tab); f.panel.handleInput(enter); await loaded(f.panel, "Global default saved: Off");
    expect(f.setGlobalDefault).toHaveBeenCalledExactlyOnceWith(a, false);
    f.panel.handleInput(down); f.panel.handleInput(tab); f.panel.handleInput(backTab);
    expect(highlightedRow(f.panel)).toMatch(/Literal +› Inherit +—/);
    expect(text(f.panel, 20)).toContain("Project");
    f.panel.handleInput(" "); await loaded(f.panel, "Project default saved: On");
    expect(f.setProjectDefault).toHaveBeenLastCalledWith(b, true, { explicit: true });
    expect(f.setGlobalDefault).toHaveBeenCalledTimes(1);
    f.panel.handleInput(up); expect(highlightedRow(f.panel)).toMatch(/Concise 中文 +Inherit +› Off/);
    f.panel.handleInput(left);
    expect(highlightedRow(f.panel)).toBe(before);
    expect(text(f.panel)).toContain("2 selected"); expect(f.updateSelection).not.toHaveBeenCalled();
    f.panel.handleInput("/"); f.panel.handleInput("Literal"); f.panel.handleInput(enter);
    f.panel.handleInput("c"); expect(text(f.panel)).not.toContain("Selection cleared");
    f.panel.handleInput("\x18"); expect(text(f.panel)).toContain("Selection cleared");
    expect(f.updateSelection).toHaveBeenLastCalledWith([]);
    f.panel.handleInput(esc); expect(f.close).toHaveBeenCalledExactlyOnceWith();
    f.panel.dispose();
  });

  it("keeps the edited scope, timing and exit visible at 48 columns", async () => {
    const f = defaultsSetup(themeName); await loaded(f.panel);
    f.panel.handleInput(right);
    for (const scope of ["Project", "Global"]) {
      const screen = text(f.panel, 48);
      expect(screen).toContain(`${scope} · Saves now · Future drafts`);
      expect(screen).toContain("Space Change · Tab Column · Esc Back");
      expect(screen.match(/›/g)).toHaveLength(1);
      f.panel.handleInput(tab);
    }
    f.panel.dispose();
  });

  it("keeps Defaults columns together and distinguishes the active cell on ultrawide terminals", async () => {
    const f = defaultsSetup(themeName); await loaded(f.panel);
    const render = () => f.panel.render(200, panelGeometry(200, 24, { maxWidth: 160, topSeparator: false, centered: true }));
    f.panel.handleInput(right);
    const frame = render();
    const header = frame.map(stripVTControlCharacters).find(line => /Preference +Project +Global/.test(line))!;
    const row = frame.find(line => stripVTControlCharacters(line).includes(a.name))!;
    const plain = stripVTControlCharacters(row);
    expect(header.indexOf("Global") - header.indexOf("Preference")).toBeLessThan(50);
    expect(visibleWidth(plain.slice(0, plain.indexOf("Inherit")))).toBe(header.indexOf("Project"));
    expect(visibleWidth(plain.slice(0, plain.indexOf("On")))).toBe(header.indexOf("Global"));
    expect(row).toContain(f.theme.fg("accent", "›"));
    expect(row).toContain(f.theme.getBgAnsi("selectedBg"));
    f.panel.handleInput(tab);
    expect(render().map(stripVTControlCharacters).find(line => line.includes(a.name))).toMatch(/Inherit +› On/);
    for (const [key, name] of [["\x1b[6~", b.name], ["\x1b[5~", a.name]] as const) {
      f.panel.handleInput(key);
      expect(highlightedRow(f.panel)).toContain(name);
    }
    expect(f.setProjectDefault).not.toHaveBeenCalled(); expect(f.setGlobalDefault).not.toHaveBeenCalled();
    f.panel.dispose();
  });

  it("shows the full focused name for defaults with indistinguishable prefixes", async () => {
    const entries = [a, b].map((entry, i) => ({ ...entry, name: "Cache policy · " + "范围".repeat(12) + (i ? " B" : " A") }));
    const f = defaultsSetup(themeName, "session", entries);
    try {
      await loaded(f.panel);
      f.panel.handleInput(right);
      for (const entry of entries) {
        const lines = f.panel.render(100);
        const row = lines.find(line => stripVTControlCharacters(line).includes("Cache policy") && line.includes(f.theme.getBgAnsi("selectedBg")))!;
        expect(row).toContain("…");
        expect(row).not.toContain("\x1b[0m");
        expect(lines).toContainEqual(expect.stringContaining(f.theme.fg("text", entry.name)));
        f.panel.handleInput(down);
      }
      expect(f.setProjectDefault).not.toHaveBeenCalled();
    } finally { f.panel.dispose(); }
  });

  it("keeps session overrides and their styling separate from saved defaults", async () => {
    const f = defaultsSetup(themeName, "session"); await loaded(f.panel);
    const wide = f.panel.render(140, panelGeometry(140, 24, { maxWidth: 160 })).map(stripVTControlCharacters);
    expect(wide[1]?.trim()).toMatch(/^Preferences +Library +Defaults$/);
    expect(wide.join("\n")).toContain("1/2 · 1 selected · Future prompts in this session");
    expect(wide.join("\n")).toContain("Inherits defaults");
    expect(wide.join("\n")).not.toMatch(/Library 1\/2|This session:|Reset override/);
    expect(text(f.panel)).toContain("1/2 · 1 selected · This session");
    expect(text(f.panel, 38)).toContain("1/2 · 1 selected · This session");
    f.panel.handleInput("?");
    expect(text(f.panel)).toMatch(/r +Reset the override and follow the effective default/);
    f.panel.handleInput(esc);
    const row = () => f.panel.render(100).find((line) => line.includes(a.name) && /\[[x ]\]/.test(line));
    expect(highlightedRow(f.panel)).toMatch(/\[x\] Concise 中文 +Global/);
    expect(row()).toContain(f.theme.fg("text", "[x]"));
    f.panel.handleInput(" ");
    expect(highlightedRow(f.panel)).toMatch(/\[ \] Concise 中文 +S +Global/);
    expect(text(f.panel)).toContain("Override · Off");
    expect(row()).toContain(f.theme.fg("muted", "[ ]"));
    expect(row()).toContain(f.theme.fg("accent", "S"));
    f.panel.handleInput(right); f.panel.handleInput(" "); await loaded(f.panel, "Project default saved: On");
    f.panel.handleInput(" "); await loaded(f.panel, "Project default saved: Off");
    f.panel.handleInput(esc);
    expect(highlightedRow(f.panel)).toMatch(/\[ \] Concise 中文 +S +Global/);
    f.panel.handleInput("r"); expect(highlightedRow(f.panel)).toMatch(/\[ \] Concise 中文 +Global/);
    f.panel.handleInput(" ");
    expect(highlightedRow(f.panel)).toMatch(/\[x\] Concise 中文 +S +Global/);
    expect(row()).toContain(f.theme.fg("accent", "[x]"));
    expect(row()).toContain(f.theme.fg("text", f.theme.bold(a.name)));
    expect(row()).toContain(f.theme.getBgAnsi("selectedBg"));
    f.panel.handleInput(tab);
    expect(row()).toContain(f.theme.fg("accent", "[x]"));
    expect(row()).toContain(f.theme.fg("text", f.theme.bold(a.name)));
    expect(row()).toContain(f.theme.getBgAnsi("selectedBg"));
    expect(row()).toBeDefined();
    expect(stripVTControlCharacters(row()!)).not.toContain("›");
    expect(f.panel.render(100).join("\n")).toContain(f.theme.fg("accent", f.theme.bold("› Search:")));
    expect(f.session.override(f.key)).toBe(true);
    f.panel.dispose();
  });

  it("keeps save failures safe and visible in narrow and short viewports", async () => {
    const f = defaultsSetup(themeName); await loaded(f.panel);
    f.setProjectDefault.mockRejectedValueOnce(new Error("Disk unavailable 中文😀\x1b[999C"));
    f.panel.handleInput(right); f.panel.handleInput(" "); await loaded(f.panel, "Project default not saved");
    for (const [width, rows] of [[100, 40], [40, 16], [20, 8], [12, 6], [1, 6], [100, 40]]) {
      f.terminal.rows = rows!; f.panel.invalidate();
      const lines = f.panel.render(width!);
      expect(lines).toHaveLength(panelLayout(width!, rows!).height);
      expect(lines.every((line) => visibleWidth(line) <= width!)).toBe(true);
      expect(lines.join("\n")).toContain(f.theme.fg("error", "⚠").split("⚠")[0] + "⚠");
      expect(lines.join("\n")).not.toContain("\x1b[999C");
    }
    expect(highlightedRow(f.panel)).toContain("Inherit");
    expect(f.updateSelection).not.toHaveBeenCalled();
    f.panel.dispose();
  });
});

it("keeps arrows local to Search and never opens Defaults from the entry reader or audit", async () => {
  const f = defaultsSetup("dark"); await loaded(f.panel);
  f.panel.handleInput(enter); f.panel.handleInput(right); f.panel.handleInput("c");
  expect(text(f.panel)).toContain("Full revision instruction");
  f.panel.handleInput(esc); f.panel.handleInput("/"); f.panel.handleInput("dc");
  f.panel.handleInput(left); f.panel.handleInput("G"); f.panel.handleInput(right);
  expect(text(f.panel)).toContain("Search: dGc");
  f.panel.handleInput(enter);
  expect(f.setProjectDefault).not.toHaveBeenCalled(); expect(f.updateSelection).not.toHaveBeenCalled();
  f.panel.dispose();

  const audit = defaultsSetup("dark", "audit"); await loaded(audit.panel);
  audit.panel.handleInput(right); audit.panel.handleInput("g"); audit.panel.handleInput("G"); audit.panel.handleInput(enter);
  expect(text(audit.panel)).toContain("Selected snapshot"); expect(text(audit.panel)).toContain("Global default");
  expect(audit.setProjectDefault).not.toHaveBeenCalled(); expect(audit.setGlobalDefault).not.toHaveBeenCalled();
  audit.panel.dispose();
});

it("can remove unavailable saved defaults without exposing them in the library", async () => {
  const f = defaultsSetup("dark"); await loaded(f.panel);
  f.library.entries = [];
  f.library.globalDefaults = ["global:missing"];
  f.library.projectOverrides = [{ key: "global:missing", enabled: false }];
  const panel = new PreferencePanel(f.tui, f.theme, f.keys, { ...f.repo, setProjectDefault: f.setProjectDefault, setGlobalDefault: f.setGlobalDefault },
    [], "", 16000, { back: f.close }, "manage");
  await loaded(panel); expect(text(panel)).not.toContain("Unavailable default");
  panel.handleInput(right); expect(text(panel)).toMatch(/Unavailable default · missing +› Off +On/);
  panel.handleInput(" "); await loaded(panel, "Project default saved: Inherit");
  expect(f.setProjectDefault).toHaveBeenCalledWith(expect.objectContaining({ id: "missing", scope: "global" }), undefined, { explicit: true });
  expect(highlightedRow(panel)).toContain("› On");
  panel.handleInput(" "); await loaded(panel, "Global default saved: Off");
  expect(f.setGlobalDefault).toHaveBeenCalledWith(expect.objectContaining({ id: "missing", scope: "global" }), false);
  expect(text(panel)).not.toContain("Unavailable default");
  panel.handleInput(esc); expect(f.close).not.toHaveBeenCalled();
  panel.handleInput(esc); expect(f.close).toHaveBeenCalledOnce();
  panel.dispose(); f.panel.dispose();
});
