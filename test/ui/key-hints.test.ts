import { visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import { confirmationKeyHints, compactKey, fittingKeyHints, footerKeyHints, formatBindingKey, formatKeyHint, hintSeparator, keyHelpSections, keyHintGrid, keyHintRank, orderKeyHints, passiveHeaderHints, type KeyHint } from "../../src/key-hints.js";

const theme = { fg: (_color: string, text: string) => text, bold: (text: string) => text };
const hints: KeyHint[] = [["r", "Refine"], ["m", "Model"], ["x", "Cancel"]];

it.each([
  ["ctrl+\\", "Ctrl+\\"], ["alt+p", "Alt+P"], ["shift+tab", "Shift+Tab"],
  ["ALT+CTRL+pageDown", "Alt+Ctrl+PageDown"], ["super+left", "Super+Left"],
  ["ctrl+esc", "Ctrl+Esc"], ["ctrl+escape", "Ctrl+Esc"], ["ctrl+return", "Ctrl+Enter"],
  ["ctrl++", "Ctrl++"], ["+", "+"], ["alt+/", "Alt+/"],
])("formats the key ID %s as %s without changing punctuation or modifier order", (key, label) => {
  expect(formatBindingKey(key)).toBe(label);
});

describe("fixed-column key hints", () => {
  it("uses neutral bold keys and muted descriptions", () => {
    const styled = {
      fg: (color: string, text: string) => `\x1b[${color === "muted" ? 90 : 37}m${text}\x1b[39m`,
      bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
    };
    const save = "\x1b[37m\x1b[1mEnter\x1b[22m\x1b[39m \x1b[90mSave\x1b[39m";
    expect(formatKeyHint(["Enter", "Save"], styled)).toBe(save);
    expect(fittingKeyHints([["Enter", "Save"], ["Space", "Toggle"]], 10, styled)).toBe(save);
    expect(formatKeyHint(["", "Send pending"], styled)).toBe(styled.fg("muted", "Send pending"));
    expect(formatKeyHint(["↑↓", ""], styled)).toBe(styled.fg("text", styled.bold("↑↓")));
    const pair: KeyHint[] = [["a", "Accept"], ["s", "Send to Pi"]];
    const joined = pair.map((hint) => formatKeyHint(hint, styled)).join(styled.fg("muted", " · "));
    expect(fittingKeyHints(pair, 23, styled)).toBe(joined);
    expect(fittingKeyHints(pair, 22, styled)).toBe(formatKeyHint(pair[0]!, styled));
  });

  it("keeps passive shortcuts on one line and omits whole secondary pairs", () => {
    const styled = {
      fg: (_color: string, text: string) => `\x1b[90m${text}\x1b[39m`,
      bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
    };
    const pairs: KeyHint[] = [["Esc", "Back"], ["Enter", "Optimize"], ["Tab", "Preferences"]];
    const compact: KeyHint[] = [["Esc", "Back"], ["↵", "Optimize"], ["Tab", "Preferences"]];
    const wide = passiveHeaderHints(pairs, compact, 60, styled);
    expect(stripVTControlCharacters(wide)).toBe("Enter Optimize · Tab Preferences · Esc Back");
    expect(wide).toContain("\x1b[1m");
    expect(stripVTControlCharacters(passiveHeaderHints(pairs, compact, 20, styled))).toBe("↵ Optimize  Esc Back");
    expect(passiveHeaderHints(pairs, compact, 0, styled)).toBe("");
  });

  it("measures Unicode and keeps both confirmation keys at narrow widths", () => {
    const styled = { fg: (_color: string, text: string) => `\x1b[90m${text}\x1b[39m`, bold: theme.bold };
    const cancel = ["Esc", "继续编辑"] as const;
    const confirm = ["y", "丢弃😀"] as const;
    for (const width of [5, 8, 12, 20, 30]) {
      const line = confirmationKeyHints(cancel, confirm, width, styled);
      expect(visibleWidth(line)).toBeLessThanOrEqual(width);
      expect(stripVTControlCharacters(line)).toMatch(/^y.*Esc/);
    }
    expect(stripVTControlCharacters(confirmationKeyHints(["Esc", "Back"], ["y", "Delete"], 5, styled))).toBe("y Esc");
  });

  it("ranks Unicode navigation arrows, compacts keys, and builds Pi-ordered footers", () => {
    for (const key of ["↑↓", "←→", "→", "↑↓ / PgUp / PgDn", "PgUp/PgDn", "Home/End"]) {
      expect(keyHintRank(key), key).toBe(2);
    }
    expect(keyHintRank("Esc")).toBe(3);
    expect(keyHintRank("v/Esc")).toBe(3);
    expect(keyHintRank("←")).toBe(3);
    expect(keyHintRank("?")).toBe(4);
    expect(orderKeyHints(["?", "Esc", "←→", "a", "→"], (key) => key)).toEqual(["a", "←→", "→", "Esc", "?"]);
    expect(compactKey("Enter", true)).toBe("↵");
    expect(compactKey("Ctrl+S", true)).toBe("^S");
    expect(compactKey("Ctrl+X", true)).toBe("^X");
    expect(compactKey("Enter", false)).toBe("Enter");
    expect(hintSeparator(true)).toBe("  ");
    expect(hintSeparator(false)).toBe(" · ");
    const footer = [
      { key: "Enter", label: "Refine", role: "primary" as const },
      { key: "Ctrl+S", label: "Save", role: "action" as const },
      { key: "Esc", label: "Back", role: "back" as const },
      { key: "↑↓", label: "Move", shortLabel: "", role: "navigation" as const },
      { key: "?", label: "Help", shortLabel: "", role: "help" as const },
    ];
    expect(stripVTControlCharacters(footerKeyHints(footer, 60, theme))).toBe("Enter Refine · Ctrl+S Save · ↑↓ Move · Esc Back · ? Help");
    expect(stripVTControlCharacters(footerKeyHints(footer, 39, theme))).toBe("↵ Refine · ^S Save · ↑↓ · Esc Back · ?");
    expect(stripVTControlCharacters(footerKeyHints(footer, 29, theme))).toBe("↵ Refine  ^S Save  Esc Back");
  });

  it("wraps whole cells at fixed tab stops when resized", () => {
    expect(keyHintGrid(hints, 64, theme)).toEqual(["r Refine              m Model               x Cancel"]);
    expect(keyHintGrid(hints, 42, theme)).toEqual(["r Refine              m Model", "x Cancel"]);
    expect(keyHintGrid(hints, 20, theme)).toEqual(["r Refine", "m Model", "x Cancel"]);
    expect(keyHintGrid(hints, 0, theme)).toEqual([]);
  });

  it("aligns context key and action columns", () => {
    expect(keyHintGrid([["↑↓", "Select"], ["Space", "Toggle"], ["Enter", "Save"], ["←/q/Esc", "Back (discard)"]], 60, theme, 7, 30)).toEqual([
      "↑↓      Select                Space   Toggle",
      "Enter   Save                  ←/q/Esc Back (discard)",
    ]);
  });

  it("hangs wrapped help at the description column and stacks at narrow widths", () => {
    const sections = [{ title: "Browse", hints: [["中文😀", "One two three four five six seven"], ["↑↓", "Second\x1b[31m"]] as const },
      { title: "Hidden", hints: [] }];
    expect(keyHelpSections(sections, 36, theme)).toEqual([
      "Browse", "中文😀   One two three four five six", "         seven", "↑↓       Second�[31m",
    ]);
    expect(keyHelpSections(sections, 21, theme)).toEqual([
      "Browse", "中文😀", "  One two three four", "  five six seven", "↑↓", "  Second�[31m",
    ]);
    for (const width of [1, 2, 8]) expect(keyHelpSections(sections, width, theme).every(line => visibleWidth(line) <= width)).toBe(true);
  });

  it("measures visible columns rather than ANSI or Unicode string lengths", () => {
    const styled = { fg: (_color: string, text: string) => `\x1b[31m${text}\x1b[39m`, bold: theme.bold };
    const lines = keyHintGrid([["→", "中文"], ["?", "Help"]], 42, styled);
    expect(lines[0]).toContain(styled.fg("text", "中文") + " ".repeat(16) + "\x1b[31m?");
    expect(visibleWidth(lines[0]!)).toBe(28);
    expect(lines.join("\n")).not.toContain("\t");
  });
});
