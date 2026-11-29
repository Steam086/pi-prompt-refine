import { describe, expect, it, vi } from "vitest";
import { stripVTControlCharacters as strip } from "node:util";
import { visibleWidth } from "@earendil-works/pi-tui";
import { QuickReader, quickTarget } from "../../src/quick-preview.js";
import { getThemeByName } from "../support/pi-theme.js";
import { record } from "../support/task-panel.js";

const sizes = [[80,24], [120,40], [160,50], [48,18], [240,60], [40,12]] as const;
const document = Array.from({length: 40}, (_, i) => `第${i}段 🧑‍💻 é\t\x1b[2J ` + "https://example.test/long-path/".repeat(4)).join("\n");

describe.each(["light", "dark"])("%s quick reader", name => {
  it("replaces a question that cannot fit with a non-confirmable resize prompt", () => {
    const reader = new QuickReader();
    const question = { action: "replace", text: "Replace editor? The current text differs from the original prompt." } as const;
    const render = (width: number, rows: number) =>
      reader.render(width, rows, record(1), "", false, true, 0, getThemeByName(name)!, undefined, { question }).map(strip).join("\n");
    const small = render(14, 6);
    expect(small).toContain("Resize");
    expect(small).not.toContain("y Replace");
    expect(reader.confirmationVisible).toBe(false);
    const large = render(80, 40);
    expect(large).toContain(question.text);
    expect(large).toContain("y Replace");
    expect(reader.confirmationVisible).toBe(true);
  });

  it("keeps core hints in the footer and moves the other keys into Help", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.candidate!.text = "One-line result";
    const reader = new QuickReader();
    const render = (width = 80) => reader.render(width, 40, run, "1/2", true, false, 2, theme);
    const compact = render();
    const footer = compact.at(-2)!;
    expect(strip(footer)).toContain("a Accept  f Revise  v Expand  Esc Close  ? Help");
    expect(footer).toContain(theme.fg("accent", "a Accept"));
    for (const hint of ["f Revise", "v Expand", "Esc Close", "? Help"]) expect(footer).toContain(theme.fg("muted", hint));
    const secondary = ["←→ Switch", "m Model", "p Preferences", "n New draft", "w Workspace", "↑↓ Scroll · PgUp/PgDn Page · Home/End"];
    for (const hint of secondary) expect(strip(footer)).not.toContain(hint);
    expect(strip(render(27).at(-1)!)).toBe("a Accept  Esc Close  ? Help");

    reader.expanded = true;
    const expanded = render().map(strip);
    expect(expanded[1]).toContain("Refine · Ready");
    expect(expanded.at(-2)).toContain("a Accept  f Revise  v Back  Esc Back  ? Help");
    reader.help = true;
    const expandedHelp = render().map(strip).join("\n");
    for (const hint of ["a Accept", "v Back", secondary[0]!, secondary[4]!, secondary[5]!]) expect(expandedHelp).toContain(hint);
    for (const hint of secondary.slice(1, 4)) expect(expandedHelp).not.toContain(hint);
    reader.expanded = false;
    const compactHelp = render().map(strip).join("\n");
    for (const hint of secondary) expect(compactHelp).toContain(hint);
    const narrowHelp = render(27).map(strip);
    expect(narrowHelp.at(-1)).toContain("↑↓ Scroll");
    reader.scroll("end");
    expect(render(27).map(strip).join("\n")).toContain("Home/End");
    reader.help = false;
    expect(render()).toEqual(compact);
  });

  it("shows the note count by Expand only when it fits without dropping hints or changing height", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    const reader = new QuickReader();
    const render = (width = 80) => reader.render(width, 40, run, "1/2", true, false, 2, theme);
    const withoutNotes = render();
    run.candidate!.additional = [{ name: "In Your Own Words", text: "Only in expanded notes." }];
    const compact = render();
    expect(compact.slice(0, -2)).toEqual(withoutNotes.slice(0, -2));
    expect(compact).toHaveLength(withoutNotes.length);
    expect(compact.at(-2)).toContain(theme.fg("muted", "v Expand (1 note)"));
    expect(strip(compact.at(-2)!)).toContain("v Expand (1 note)  Esc Close  ? Help");
    expect(strip(render(51).at(-2)!)).toBe("│ a Accept  f Revise  v Expand  Esc Close  ? Help │");
    expect(strip(render(27).at(-1)!)).toBe("a Accept  Esc Close  ? Help");

    run.candidate!.additional!.push({ name: "Summary", text: "Another note." });
    expect(strip(render().at(-2)!)).toContain("v Expand (2 notes)  Esc Close  ? Help");

    reader.expanded = true;
    const expanded = render().map(strip);
    expect(expanded.at(-2)).not.toContain("2 notes");
    expect(expanded.join("\n")).toContain("In Your Own Words");
    expect(expanded.join("\n")).toContain("Only in expanded notes.");
    expect(expanded.join("\n")).toContain("Another note.");
  });

  it("separates expanded notes from the prompt and preserves their styles when focus changes", () => {
    const theme = getThemeByName(name)!;
    const bold = vi.spyOn(theme, "bold").mockImplementation(text => `\x1b[1m${text}\x1b[22m`);
    const run = record(1);
    const prompt = "Rewrite **literally**";
    const longWord = "x".repeat(48);
    run.candidate!.text = prompt;
    run.candidate!.additional = [
      { name: "Intent\n**literal**\x1b[2J", text: `只讨论 **范围** <tag>\r\n\r\n${longWord} Wrapped\t😀` },
      { name: "Limits" },
    ];
    const reader = new QuickReader();
    reader.expanded = true;
    const render = () => reader.render(52, 40, run, "", false, false, 0, theme);
    try {
      const active = render();
      expect(active.join("\n")).not.toContain("\x1b[2J");
      expect(active.every(line => visibleWidth(line) === 52)).toBe(true);
      const body = active.map(line => strip(line).slice(1, -1).trim());
      const start = body.indexOf(prompt);
      expect(start).toBeGreaterThan(0);
      expect(body.slice(start, start + 12)).toEqual([
        prompt, "", "Result notes · preview only", "", "Intent **literal**�[2J", "只讨论 **范围** <tag>",
        "", longWord, "Wrapped    😀", "", "Limits", "Note unavailable for this run.",
      ]);
      expect(active[start]).toContain(theme.fg("text", prompt));
      expect(active[start + 2]).toContain(theme.fg("muted", "Result notes") + theme.fg("dim", " · preview only"));
      expect(active[start + 4]).toContain(theme.fg("accent", theme.bold("Intent **literal**�[2J")));
      expect(active[start + 5]).toContain(theme.fg("text", "只讨论 **范围** <tag>"));
      expect(active[start + 7]).toContain(theme.getFgAnsi("text") + longWord);
      expect(active[start + 8]).toContain(theme.getFgAnsi("text") + "Wrapped    😀");
      expect(active[start + 10]).toContain(theme.fg("accent", theme.bold("Limits")));
      expect(active[start + 11]).toContain(theme.fg("warning", "Note unavailable for this run."));
      reader.focused = false;
      const inactive = render();
      expect(inactive[start]).toContain(theme.fg("muted", prompt));
      expect(inactive.slice(start + 1, start + 12).map(line => line.replaceAll(theme.fg("borderMuted", "│"), "│")))
        .toEqual(active.slice(start + 1, start + 12).map(line => line.replaceAll(theme.fg("borderAccent", "│"), "│")));
    } finally { bold.mockRestore(); }
  });

  it("uses the border or frameless title to show keyboard focus without moving text", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    const reader = new QuickReader();
    const render = (width: number) => reader.render(width, 40, run, "", false, false, 0, theme);
    const active = render(80);
    const activeNarrow = render(40);
    expect(active[0]).toContain(theme.getFgAnsi("borderAccent"));
    expect(activeNarrow[0]).toContain(theme.fg("accent", theme.bold("● Refine")));
    expect(active[1]).toContain(theme.fg("accent", theme.bold("● Refine")));

    reader.focused = false;
    const inactive = render(80);
    const inactiveNarrow = render(40);
    expect(inactive[0]).toContain(theme.getFgAnsi("borderMuted"));
    expect(inactive.at(-2)).toContain(theme.fg("muted", "a Accept"));
    expect(inactiveNarrow[0]).toContain(theme.fg("muted", theme.bold("  Refine")));
    expect(inactive.join("\n")).toContain(theme.fg("muted", run.candidate!.text.split("\n")[0]!));
    expect(inactive.map(strip)).toEqual(active.map(line => strip(line).replace("● Refine", "  Refine")));
    expect(inactiveNarrow.map(strip)).toEqual(activeNarrow.map(line => strip(line).replace("● Refine", "  Refine")));
  });

  it("right aligns safe muted run metadata and keeps status and navigation at narrow widths", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.input.model.id = "优化器\n模型\x1b[2J";
    run.candidate!.text = document;
    const render = (width: number) => new QuickReader().render(width, 40, run, "2/2", true, true, 2, theme);
    const wide = render(96);
    expect(wide.every(line => !line.includes("\n") && !line.includes("\x1b[2J") && visibleWidth(line) <= 96)).toBe(true);
    expect(strip(wide[1]!)).toMatch(/^│ ● Refine · Ready · 2\/2 · Lines 1–5\/\d+ · Editor changed +优化器 模型�\[2J · xhigh · 2s │$/);
    expect(wide[1]).toContain(theme.fg("muted", "优化器 模型�[2J · xhigh · 2s"));
    expect(strip(render(84)[1]!)).toMatch(/Editor changed +优化器 模型�\[2J · 2s │$/);
    const narrow = strip(render(47)[0]!);
    expect(narrow).toMatch(/^● Refine · Ready · 2\/2 · Lines 1–5\/\d+ +2s$/);
    expect(narrow).not.toContain("优化器");
    expect(strip(render(10)[0]!)).toContain("Refine");
  });

  it("shows a recorded off level and omits the level for unsent drafts or runs without one", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    const header = (target = run) => strip(new QuickReader().render(80, 40, target, "", false, false, 0, theme)[1]!);
    run.input.thinkingLevel = "off";
    expect(header()).toMatch(/model-1 · off · 0s │$/);
    expect(header({ ...run, status: "unsent", candidate: undefined })).toMatch(/model-1 · 0s │$/);
    delete run.input.thinkingLevel;
    expect(header()).toMatch(/model-1 · 0s │$/);
  });

  it("does not lock the initial placeholder or Help height before the first Ready result", () => {
    const reader = new QuickReader();
    const theme = getThemeByName(name)!;
    const ready = record(1);
    ready.candidate!.text = "First line\nSecond line\nThird line\nFourth line";
    const pending = { ...ready, status: "generating" as const, candidate: undefined };
    const render = (run = ready) => reader.render(80, 40, run, "", false, false, 0, theme).map(strip);
    expect(render({ ...pending, status: "queued" }).join("\n")).toContain("Refine · Queued");
    const refining = render(pending);
    expect(refining).toHaveLength(6);
    expect(refining.join("\n")).toMatch(/Refine · [\u2801-\u28ff] Refining/);
    expect(refining.join("\n")).toContain("Optimizing your prompt…");
    expect(refining.at(-2)).toContain("Esc Cancel  ? Help");
    expect(refining.at(-2)).not.toMatch(/x Cancel|Esc Close/);
    reader.help = true;
    const help = render(pending);
    expect(help.join("\n")).toContain("Refine · Help");
    expect(render()).toHaveLength(8);
    reader.help = false;
    const result = render();
    expect(result).toHaveLength(9);
    expect(result[0]).toBe(refining[0]);
    expect(result[2]).toBe(refining[2]);
    expect(result.at(-1)).toBe(refining.at(-1));
    expect(result.join("\n")).toContain("Fourth line");

    for (const status of ["queued", "generating"] as const) {
      const revising = render({ ...pending, status, input: { ...pending.input, revision: {
        instruction: "Another pass", previousCandidate: "Frozen previous text",
      } } });
      expect(revising).toHaveLength(result.length);
      expect(revising.join("\n")).toMatch(/Refine · (?:[\u2801-\u28ff] )?Revising/);
      expect(revising.join("\n")).toContain("Frozen previous text");
      expect(revising.at(-2)).not.toMatch(/Accept|Revise/);
    }
  });

  it("animates generating without changing layout or treating status as focus", () => {
    const theme = getThemeByName(name)!;
    const run = { ...record(1), status: "generating" as const, candidate: undefined };
    const reader = new QuickReader();
    const clock = vi.spyOn(Date, "now").mockReturnValue(0);
    try {
      const first = reader.render(80, 40, run, "", false, false, 2, theme);
      clock.mockReturnValue(100);
      const next = reader.render(80, 40, run, "", false, false, 2, theme);
      expect(first[1]).toContain(theme.fg("text", "⠋ Refining"));
      expect(next[1]).toBe(first[1]!.replace("⠋", "⠙"));
      expect(next.slice(2)).toEqual(first.slice(2));
    } finally { clock.mockRestore(); }
  });

  it.each(sizes)("bounds and locks Ready at %i×%i and preserves independent reading positions", (cols, rows) => {
    const reader = new QuickReader();
    const a = record(1), b = record(2);
    a.candidate!.text = "Short.";
    b.candidate!.text = document + "\nEND";
    b.candidate!.additional = [{name:"Explanation", text: "Only in expanded notes."}];
    const render = (r = b) => {
      const lines = reader.render(cols, rows, r, "", true, false, 2, getThemeByName(name)!);
      expect(lines.every(line => visibleWidth(line) <= cols)).toBe(true);
      expect(lines.join("")).not.toContain("\x1b[2J");
      return lines.map(strip);
    };
    const height = render(a).length;
    expect(height).toBeLessThanOrEqual(Math.max(3, Math.floor(rows * .3)));
    expect(render()).toHaveLength(height);
    reader.scroll("pageDown"); const page = render().join("\n");
    expect(page).not.toMatch(/Lines 1–/);
    expect(render(a).join("\n")).toContain("Short.");
    expect(render().join("\n")).toBe(page);
    reader.scroll("end"); expect(render().join("\n")).toContain("END");
    reader.expanded = true;
    const expanded = render(); expect(expanded).toHaveLength(rows === 12 ? 5 : Math.floor(rows * .6));
    reader.scroll("end"); expect(render().join("\n")).toContain("Only in expanded notes.");
    reader.expanded = false; reader.scroll("home");
    expect(render().join("\n")).toContain("第0段");
  });
});

it("selects exact current-round snapshots and preserves whitespace and explicit candidate identity", () => {
  const a = record(1), b = record(2), c = record(3, 3);
  a.input.draft = b.input.draft = " A\n";
  b.acceptedAt = 1;
  c.archivedAt = 1;
  const rows = [a, b, c];
  expect(quickTarget(rows, 1, "A")).toBeUndefined();
  expect(quickTarget(rows, 2, " A\n")).toBeUndefined();
  expect(quickTarget(rows, 1, b.candidate!.text)?.id).toBe(2);
  expect(quickTarget(rows, 1, " A\n", undefined, new Map([[1,1]]))?.id).toBe(1);
  expect(quickTarget(rows, 1, "", 3)?.id).toBe(1);
  expect(quickTarget([b,c], 1, "")).toBeUndefined();
});
