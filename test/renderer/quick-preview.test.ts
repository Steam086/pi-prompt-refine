import { describe, expect, it, vi } from "vitest";
import { stripVTControlCharacters as strip } from "node:util";
import { visibleWidth } from "@earendil-works/pi-tui";
import { formatKeyHint } from "../../src/key-hints.js";
import { QuickReader, quickTarget } from "../../src/quick-preview.js";
import { selectPreference } from "../../src/revision-preferences.js";
import { getThemeByName } from "../support/pi-theme.js";
import { record } from "../support/task-panel.js";

const sizes = [[80,24,10], [100,30,13], [120,36,16], [160,45,16], [200,50,16], [48,18,8], [40,12,5]] as const;
const inside = (line: string) => strip(line).replace(/^│|│$/g, "").trim();
const document = Array.from({length: 40}, (_, i) => `第${i}段 🧑‍💻 é\t\x1b[2J ` + "https://example.test/long-path/".repeat(4)).join("\n");

describe.each(["light", "dark"])("%s quick reader", name => {
  it("replaces a question that cannot fit with a non-confirmable resize prompt", () => {
    const reader = new QuickReader();
    const question = { action: "replace", text: "Replace editor? The current text differs from the original prompt." } as const;
    const render = (width: number, rows: number) =>
      reader.render(width, rows, record(1), { current: 2, total: 3 }, true, 0, getThemeByName(name)!, undefined, { question }).map(strip).join("\n");
    const small = render(14, 6);
    expect(small).toContain("Resize");
    expect(small).not.toContain("y Replace");
    expect(reader.confirmationVisible).toBe(false);
    const large = render(80, 40);
    expect(large).toContain(question.text);
    expect(large).not.toContain("Run 2/3");
    expect(large).toContain("y Replace");
    expect(reader.confirmationVisible).toBe(true);
  });

  it("keeps core hints and Switch in the footer and moves the other keys into Help", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.candidate!.text = "One-line result";
    const reader = new QuickReader();
    const render = (width = 80) => reader.render(width, 40, run, { current: 1, total: 2 }, false, 2, theme);
    const compact = render();
    const footer = compact.at(-2)!;
    expect(inside(footer)).toBe("a Accept · f Revise · v Expand · Esc Close · ? Help · ←→ Switch · m Model");
    expect(footer).toContain(theme.fg("accent", `${theme.bold("a")} Accept`));
    expect(footer).toContain(theme.fg("text", `${theme.bold("v")} Expand`));
    for (const hint of [["f", "Revise"], ["Esc", "Close"], ["?", "Help"], ["←→", "Switch"], ["m", "Model"]] as const) {
      expect(footer).toContain(formatKeyHint(hint, theme));
    }
    const secondary = ["←→ Switch", "m Model", "p Preferences", "n New draft", "w Workspace", "↑↓ Scroll · PgUp/PgDn Page · Home/End"];
    for (const hint of secondary.slice(2)) expect(strip(footer)).not.toContain(hint);
    expect(inside(render(27).at(-1)!)).toBe("a Accept · Esc Close");

    reader.expanded = true;
    const expanded = render().map(strip);
    expect(expanded[1]).toContain("Refine · ← Run 1/2 → · Ready");
    expect(expanded.at(-2)).toContain("a Accept · f Revise · v Back · Esc Back · ? Help");
    reader.help = true;
    const expandedHelp = render().map(strip).join("\n");
    expect(expandedHelp).not.toContain("Run 1/2");
    for (const hint of ["a Accept", "v Back", secondary[0]!, secondary[1]!, secondary[4]!, secondary[5]!]) expect(expandedHelp).toContain(hint);
    for (const hint of secondary.slice(2, 4)) expect(expandedHelp).not.toContain(hint);
    reader.expanded = false;
    const compactHelp = render().map(strip).join("\n");
    for (const hint of secondary) expect(compactHelp).toContain(hint);
    const narrowHelp = render(27).map(strip);
    expect(narrowHelp.at(-1)).toContain("Esc Back");
    reader.scroll("end");
    expect(render(27).map(strip).join("\n")).toContain("Home/End");
    reader.help = false;
    expect(render()).toEqual(compact);
  });

  it("groups the bold note count with Expand without taking a content row or displacing core hints", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    const reader = new QuickReader();
    const render = (width = 80, multiple = true) =>
      reader.render(width, 40, run, multiple ? { current: 1, total: 2 } : undefined, false, 2, theme);
    const footer = (width: number, multiple = true) => inside(render(width, multiple).at(width >= 48 ? -2 : -1)!);
    run.candidate!.text = Array.from({ length: 11 }, (_, i) => `Prompt line ${i + 1}`).join("\n");
    const withoutNotes = render();
    run.candidate!.additional = [{ name: "In Your Own Words", text: "Only in expanded notes." }];
    const bold = vi.spyOn(theme, "bold").mockImplementation(text => `\x1b[1m${text}\x1b[22m`);
    try {
      const styled = render().at(-2)!;
      expect(styled).toContain(theme.fg("text", `${theme.bold("v")} Expand ${theme.bold("[1 note]")}`));
      expect(styled).toContain(theme.fg("accent", `${theme.bold("a")} Accept`));
    } finally { bold.mockRestore(); }
    const compact = render();
    expect(compact.slice(0, -2)).toEqual(withoutNotes.slice(0, -2));
    expect(compact).toHaveLength(withoutNotes.length);
    expect(footer(62)).toBe("a Accept · v Expand [1 note] · Esc Close · ←→ Switch");
    expect(footer(55)).toBe("a Accept · v Expand · Esc Close · ←→ Switch");
    expect(footer(36)).toBe("a Accept · Esc Close · ←→ Switch");
    expect(footer(27)).toBe("a Accept · Esc Close");

    run.candidate!.additional!.push({ name: "Summary", text: "Another note." });
    expect(footer(82, false)).toBe("a Accept · f Revise · v Expand [2 notes] · 1–2 Notes · Esc Close · m Model");
    expect(footer(70, false)).toBe("a Accept · v Expand [2 notes] · 1–2 Notes · Esc Close · m Model");
    expect(footer(80)).toMatch(/v Expand \[2 notes\] · 1–2 Notes · Esc Close .*←→ Switch/);

    reader.expanded = true;
    const expanded = render().map(strip).join("\n");
    expect(expanded).not.toMatch(/\[2 notes\]|Result notes below/);
    expect(expanded).toContain("Result notes");
    expect(expanded).toContain("1. In Your Own Words");
    expect(expanded).toContain("Only in expanded notes.");
    expect(expanded).toContain("Another note.");
  });

  it("previews whole custom and built-in notes in order, skipping notes that do not fit or are unavailable", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.candidate!.text = "Rewrite **literally**";
    run.candidate!.additional = [
      { name: "Missing note" },
      { name: "Full rationale", text: "Rationale line\n".repeat(11) + "Rationale end" },
      { name: "Project checklist", text: "- Keep tests\n- Track changes" },
      { name: "Review Points", text: "Confirm the target." },
      { name: "In Your Own Words", text: "Keep the exact task." },
    ];
    const reader = new QuickReader();
    const render = (question?: { action: "replace"; text: string }) =>
      reader.render(80, 40, run, undefined, false, 0, theme, undefined, { question });
    const result = render();
    expect(result).toHaveLength(16);
    expect(result[3]).toContain(theme.fg("text", "Rewrite **literally**"));
    expect(result[4]).toContain(theme.fg("muted", theme.bold("3. Project checklist:")));
    expect(result.slice(5, 9).map(line => strip(line).slice(1, -1).trim())).toEqual([
      "- Keep tests", "- Track changes", "4. Review Points: Confirm the target.", "In Your Own Words: Keep the exact task.",
    ]);
    expect(strip(result.at(-2)!)).toContain("v Expand [2 more notes]");
    expect(result.map(strip).join("\n")).not.toMatch(/Missing note|Rationale|Lines \d|…/);
    expect(reader.acceptVisible).toBe(true);
    reader.scroll("end");
    expect(render()).toEqual(result);
    const confirm = render({ action: "replace", text: "Replace editor?" }).map(strip).join("\n");
    expect(confirm).toContain("Rewrite **literally**");
    expect(confirm).toContain("y Replace");
    expect(confirm).not.toMatch(/Project checklist|Review Points|In Your Own Words/);
    reader.help = true;
    expect(render().map(strip).join("\n")).not.toMatch(/Project checklist|Review Points|In Your Own Words/);
    reader.help = false;
    expect(render()).toEqual(result);

    reader.expanded = true;
    const expanded = render().map(strip).join("\n");
    expect(expanded).toContain("Note unavailable for this run.");
    reader.scroll("end");
    const end = render().map(strip).join("\n");
    expect(end).toContain("Rationale end");
    expect(end).toContain("Keep the exact task.");
    reader.expanded = false;
    expect(render()).toEqual(result);
  });

  it.each([[160, 40, true, 16], [38, 20, true, 9], [80, 20, true, 9], [80, 19, false, 8], [16, 12, false, 5]] as const)(
    "shows a sanitized multiline note at %i×%i only if it fits (%s)", (width, rows, fits, height) => {
      const theme = getThemeByName(name)!;
      const run = record(1);
      run.candidate!.text = "Prompt";
      run.candidate!.additional = [{ name: "Scope\ncheck", text: "中文 🧑‍💻\t\x1b[2J\r\nTail" }];
      const frame = new QuickReader().render(width, rows, run, undefined, false, 0, theme);
      expect(frame).toHaveLength(height);
      expect(frame.every(line => !line.includes("\x1b[2J") && visibleWidth(line) <= width)).toBe(true);
      const content = frame.map(inside);
      const start = content.indexOf("1. Scope check:");
      if (fits) {
        expect(start).toBeGreaterThan(0);
        expect(content.slice(start, start + 3)).toEqual(["1. Scope check:", "中文 🧑‍💻    �[2J", "Tail"]);
        expect(frame[start + 1]).toContain(theme.fg("muted", "中文 🧑‍💻    �[2J"));
      } else expect(content.join("\n")).not.toMatch(/Scope check|中文|Tail|…/);
    });

  it("fits one short note beside its label using the last row of a 24-line terminal", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.candidate!.text = "First\nSecond\nThird\nFourth";
    const wideText = "界".repeat(38);
    run.candidate!.additional = [{ name: "Wide", text: wideText }, { name: "Short", text: "Fits." }];
    const reader = new QuickReader();
    const render = (cols: number) => reader.render(cols, 24, run, undefined, false, 0, theme).map(strip);
    const narrow = render(80);
    expect(narrow).toHaveLength(10);
    expect(narrow[6]).toContain("Fourth");
    expect(narrow[7]).toContain("Short: Fits.");
    expect(narrow[8]).toContain("v Expand [1 more note]");
    expect(narrow.join("\n")).not.toMatch(/Wide:|界|…/);
    const wide = render(120);
    expect(wide).toHaveLength(10);
    expect(wide[7]).toContain(`Wide: ${wideText}`);
    expect(wide[8]).toContain("v Expand [1 more note]");
    expect(wide.join("\n")).not.toContain("Short: Fits.");
    expect(render(80)).toEqual(narrow);
  });

  it.each(["Help", "Expanded"])("preserves Compact geometry and run scroll after resize in %s", mode => {
    const theme = getThemeByName(name)!;
    const short = record(1), other = record(2), long = record(3);
    short.candidate!.text = "Short prompt";
    other.candidate!.text = "Prompt first\nPrompt second";
    long.candidate!.text = Array.from({ length: 13 }, (_, i) => "Prompt line " + (i + 1)).join("\n");
    for (const run of [other, long]) run.candidate!.additional = [{ name: "Short note", text: "First sentence." }];
    const reader = new QuickReader();
    const render = (run = short, width = 80, rows = 40) => reader.render(width, rows, run, { current: run.id, total: 3 }, false, 0, theme).map(strip);
    expect(render()).toHaveLength(16);
    const switched = render(other);
    expect(switched).toHaveLength(16);
    expect(switched.join("\n")).toMatch(/Prompt second[\s\S]*Short note: First sentence\./);
    const overflow = render(long);
    expect(overflow).toHaveLength(16);
    expect(overflow.join("\n")).toContain("Lines 1–11/13");
    expect(overflow.join("\n")).not.toContain("Short note");
    reader.scroll("end");
    expect(render(long).join("\n")).toContain("Lines 3–13/13");

    reader.help = mode === "Help";
    reader.expanded = mode === "Expanded";
    expect(render(other, 52, 20)).toHaveLength(mode === "Help" ? 9 : 12);
    expect(render(other)).toHaveLength(mode === "Help" ? 16 : 24);
    reader.help = reader.expanded = false;
    expect(render(other)).toEqual(switched);
    expect(render()).toHaveLength(16);
    expect(render(long).join("\n")).toContain("Lines 3–13/13");
  });

  it("marks only the last Compact line when more prompt text is below it", () => {
    const theme = getThemeByName(name)!;
    const reader = new QuickReader();
    const exactLine = "文".repeat(24) + "😀";
    const full = record(1), long = record(2);
    full.candidate!.text = ["First", "Second", "Third", "Fourth", exactLine].join("\n");
    long.candidate!.text = full.candidate!.text + "\nSixth\nSeventh";
    const render = (run: typeof full, width = 56) => {
      const lines = reader.render(width, 24, run, undefined, false, 0, theme);
      expect(lines.every(line => visibleWidth(line) <= width)).toBe(true);
      return lines.map(strip);
    };

    const fit = render(full);
    expect(fit.at(-3)).toContain(exactLine);
    expect(fit.join("\n")).not.toContain("…");

    const clipped = render(long);
    expect(clipped).toHaveLength(fit.length);
    expect(clipped.at(-3)).toContain("文".repeat(24) + "…");
    expect(clipped.filter(line => line.includes("…"))).toEqual([clipped.at(-3)]);
    expect(clipped.join("\n")).not.toContain("Sixth");
    expect(reader.acceptVisible).toBe(true);

    reader.scroll("end");
    const end = render(long).join("\n");
    expect(end).toContain(exactLine);
    expect(end).toContain("Seventh");
    expect(end).not.toContain("…");

    reader.scroll("home");
    const narrow = render(long, 22);
    expect(narrow[0]).not.toContain("Lines");
    expect(inside(narrow.at(-2)!)).toMatch(/…$/);
  });

  it("does not count a continuation mark as readable result text", () => {
    const reader = new QuickReader();
    const run = record();
    run.candidate!.text = "\n       X\nMore";
    const render = () => reader.render(8, 11, run, undefined, false, 0, getThemeByName(name)!).map(inside);
    expect(render()[2]).toBe("…");
    expect(reader.acceptVisible).toBe(false);

    reader.scroll("end");
    expect(render()[2]).toBe("More");
    expect(reader.acceptVisible).toBe(true);
  });

  it("uses the full Compact budget for a prompt before allocating even a single row to notes", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.candidate!.text = "First\nSecond\nThird\nFourth\nFifth\nSixth";
    run.candidate!.additional = [{ name: "Project summary", text: "One line." }];
    const reader = new QuickReader();
    const render = (rows: number) => reader.render(80, rows, run, undefined, false, 0, theme).map(strip).join("\n");
    const withRoom = render(27);
    expect(withRoom).toMatch(/Sixth[\s\S]*Project summary: One line\./);
    expect(withRoom).toContain("v Expand · 1 View note · Esc Close");
    expect(withRoom).not.toMatch(/Lines \d|…|1 note/);
    const promptOnly = render(25);
    expect(promptOnly).toContain("Sixth");
    expect(promptOnly).toContain("v Expand [1 note]");
    expect(promptOnly).not.toMatch(/Project summary|Lines \d|…/);
    const overflow = render(24);
    expect(overflow).toContain("Lines 1–5/6");
    expect(overflow).toContain("Fifth…");
    expect(overflow).not.toMatch(/Sixth|Project summary/);
  });

  it("preserves the prompt position on expand and signals notes only until their section is visible", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.candidate!.text = Array.from({ length: 22 }, (_, i) => `Prompt line ${i + 1}`).join("\n");
    run.candidate!.additional = [{ name: "Summary", text: "Review the result." }];
    const reader = new QuickReader();
    const render = (width = 80) => reader.render(width, 40, run, { current: 1, total: 2 }, false, 0, theme);
    render();
    reader.scroll("down");
    const compact = render().map(strip);
    expect(compact[3]).toContain("Prompt line 2");
    expect(compact.at(-2)).toContain("v Expand [1 note]");
    reader.expanded = true;
    const expanded = render();
    expect(strip(expanded[3]!)).toBe(compact[3]);
    expect(expanded[1]).toContain(theme.fg("muted", "Result notes below"));
    expect(expanded.map(strip).join("\n")).not.toContain("1. Summary");
    const narrow = render(40).map(strip);
    expect(narrow[0]).toContain("← Run 1/2 → · Ready");
    expect(narrow[0]).not.toContain("Result notes below");
    expect(narrow.at(-1)).toMatch(/a Accept .*Esc Back .*←→ Switch/);
    expect(narrow.every(line => visibleWidth(line) <= 40)).toBe(true);

    render();
    reader.scroll("end");
    const end = render().map(strip);
    expect(end).toHaveLength(expanded.length);
    expect(end.join("\n")).toMatch(/Prompt line 22\s+│\n│\s+│\n│  Result notes\s+│/);
    expect(end.join("\n")).toContain("Review the result.");
    expect(end.join("\n")).not.toContain("Result notes below");
    reader.scroll("home");
    expect(strip(render()[1]!)).toContain("Result notes below");
  });

  it("separates expanded notes from the prompt and preserves their styles when focus changes", () => {
    const theme = getThemeByName(name)!;
    const bold = vi.spyOn(theme, "bold").mockImplementation(text => `\x1b[1m${text}\x1b[22m`);
    const run = record(1);
    const prompt = "Rewrite **literally**";
    const longWord = "x".repeat(46);
    run.candidate!.text = prompt;
    run.candidate!.additional = [
      { name: "Intent\n**literal**\x1b[2J", text: `只讨论 **范围** <tag>\r\n\r\n${longWord} Wrapped\t😀` },
      { name: "Limits" },
    ];
    const reader = new QuickReader();
    reader.expanded = true;
    const render = () => reader.render(52, 40, run, undefined, false, 0, theme);
    try {
      const active = render();
      expect(active.join("\n")).not.toContain("\x1b[2J");
      expect(active.every(line => visibleWidth(line) === 52)).toBe(true);
      const body = active.map(line => strip(line).slice(1, -1).trim());
      const start = body.indexOf(prompt);
      expect(start).toBeGreaterThan(0);
      expect(body.slice(start, start + 12)).toEqual([
        prompt, "", "Result notes", "", "1. Intent **literal**�[2J", "只讨论 **范围** <tag>",
        "", longWord, "Wrapped    😀", "", "2. Limits", "Note unavailable for this run.",
      ]);
      expect(active[start]).toContain(theme.fg("text", prompt));
      expect(active[start + 2]).toContain(theme.fg("muted", "Result notes"));
      expect(active[start + 4]).toContain(theme.fg("accent", theme.bold("1. Intent **literal**�[2J")));
      expect(active[start + 5]).toContain(theme.fg("text", "只讨论 **范围** <tag>"));
      expect(active[start + 7]).toContain(theme.getFgAnsi("text") + longWord);
      expect(active[start + 8]).toContain(theme.getFgAnsi("text") + "Wrapped    😀");
      expect(active[start + 10]).toContain(theme.fg("accent", theme.bold("2. Limits")));
      expect(active[start + 11]).toContain(theme.fg("warning", "Note unavailable for this run."));
      reader.focused = false;
      const inactive = render();
      expect(inactive[start]).toContain(theme.fg("muted", prompt));
      expect(inactive.slice(start + 1, start + 12).map(line => line.replaceAll(theme.fg("borderMuted", "│"), "│")))
        .toEqual(active.slice(start + 1, start + 12).map(line => line.replaceAll(theme.fg("borderAccent", "│"), "│")));
      run.candidate!.additional.push({ name: "Long note", text: "Note line\n".repeat(24) });
      render();
      reader.scroll("end");
      expect(render().map(strip).join("\n")).toContain("Note line");
      expect(reader.acceptVisible).toBe(true);
    } finally { bold.mockRestore(); }
  });

  it("keeps note reading within the current frame and prioritizes Use as Draft at narrow widths", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.candidate!.text = Array.from({ length: 20 }, (_, index) => `Prompt line ${index + 1}`).join("\n");
    const payload = "核对 🧑‍💻\n" + "Follow-up details\n".repeat(15) + "Last line";
    run.candidate!.additional = [{ name: "Follow-up", text: payload }];
    const reader = new QuickReader();
    const render = (width = 52, rows = 18) => reader.render(width, rows, run, undefined, false, 0, theme);
    render(); reader.scroll("down");
    const prompt = render();
    reader.noteIndex = 0;
    expect(render(36).map(strip).join("\n")).toContain("a Use as Draft Esc Enter Copy");
    const note = render();
    expect(note).toHaveLength(prompt.length);
    expect(note.map(strip).join("\n")).toContain("核对 🧑‍💻");
    expect(note.at(-2)).toContain(theme.fg("accent", `${theme.bold("a")} Use as Draft`));
    expect(note.at(-2)).toContain(formatKeyHint(["Enter", "Copy"], theme));
    expect(reader.acceptVisible).toBe(true);
    expect(reader.noteText).toBe(payload);
    reader.scroll("end");
    const resized = render(28, 15);
    expect(resized.map(strip).join("\n")).toContain("Last line");
    expect(resized.every(line => visibleWidth(line) <= 28)).toBe(true);
    expect(reader.acceptVisible).toBe(true);
    expect(resized.map(strip).join("\n")).toContain("a Use as Draft");
    expect(resized.map(strip).join("\n")).not.toContain("Enter Copy");
    expect(reader.noteText).toBe(payload);
    expect(render(11, 12).map(strip).join("\n")).toContain("a Draft Esc");
    expect(reader.noteText).toBe(payload);
    expect(render(10, 12).map(strip).join("\n")).not.toMatch(/a (?:Use as Draft|Draft)|Enter Copy/);
    expect(reader.noteText).toBeUndefined();
    reader.noteIndex = undefined;
    expect(render()).toEqual(prompt);
  });

  it("uses the border or frameless title to show keyboard focus without moving text", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    const reader = new QuickReader();
    const render = (width: number) => reader.render(width, 40, run, undefined, false, 0, theme);
    const active = render(80);
    const activeNarrow = render(40);
    expect(active[0]).toContain(theme.getFgAnsi("borderAccent"));
    expect(activeNarrow[0]).toContain(theme.fg("accent", theme.bold("● Refine")));
    expect(active[1]).toContain(theme.fg("accent", theme.bold("● Refine")));

    reader.focused = false;
    const inactive = render(80);
    const inactiveNarrow = render(40);
    expect(inactive[0]).toContain(theme.getFgAnsi("borderMuted"));
    expect(inactive.at(-2)).toContain(formatKeyHint(["a", "Accept"], theme));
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
    const render = (width: number) => new QuickReader().render(width, 40, run, { current: 2, total: 2 }, true, 2, theme);
    const wide = render(100);
    expect(wide.every(line => !line.includes("\n") && !line.includes("\x1b[2J") && visibleWidth(line) <= 100)).toBe(true);
    expect(strip(wide[1]!)).toMatch(/^│  ● Refine · ← Run 2\/2 → · Ready · Lines 1–11\/\d+ · Editor changed +优化器 模型�\[2J · xhigh · 2s {2}│$/);
    expect(wide[1]).toContain(theme.fg("muted", "优化器 模型�[2J · xhigh · 2s"));
    expect(strip(render(92)[1]!)).toMatch(/Editor changed +优化器 模型�\[2J · 2s {2}│$/);
    const narrow = inside(render(47)[0]!);
    expect(narrow).toBe("● Refine · ← Run 2/2 → · Ready · Changed");
    expect(narrow).not.toContain("优化器");
    expect(strip(render(10)[0]!)).toContain("Refine");
    run.input.model.id = "很长的模型名称".repeat(20);
    const longModelHeader = render(100)[1]!;
    expect(longModelHeader).toContain(theme.fg("success", "Ready"));
    expect(longModelHeader).toContain(theme.fg("muted", "2s"));
    expect(longModelHeader).not.toContain("很长的模型名称");
  });

  it("anchors run navigation before status through completion and keeps Switch in the footer", () => {
    const theme = getThemeByName(name)!;
    const reader = new QuickReader();
    const ready = record(2);
    const pending = { ...ready, status: "generating" as const, candidate: undefined };
    const render = (width: number, run = ready, position = { current: 2, total: 2 }) =>
      reader.render(width, 40, run, position, false, 2, theme);
    const navigation = `${theme.fg("text", theme.bold("←"))} ${theme.fg("muted", "Run 2/2")} ${theme.fg("text", theme.bold("→"))}`;

    for (const width of [80, 40, 37]) {
      const framed = width >= 48;
      const running = render(width, pending);
      const finished = render(width);
      const titleRow = framed ? 1 : 0;
      const prefix = "● Refine · ← Run 2/2 →";
      expect(inside(running[titleRow]!).startsWith(prefix)).toBe(true);
      expect(inside(finished[titleRow]!).startsWith(prefix + " · Ready")).toBe(true);
      expect(finished[titleRow]).toContain(navigation);
      for (const lines of [running, finished]) {
        expect(lines.at(framed ? -2 : -1)).toContain(formatKeyHint(["←→", "Switch"], theme));
      }
    }

    const position = { current: 100, total: 100 };
    const running = render(37, pending, position).map(strip);
    const finished = render(37, ready, position).map(strip);
    expect(finished[0]).toContain("● Refine · Ready");
    for (const lines of [running, finished]) {
      expect(lines[0]).not.toMatch(/Run|←|→/);
      expect(lines.at(-1)).toContain("←→ Switch");
    }
  });

  it("keeps the navigation column when completion opens Expanded in a short terminal", () => {
    const theme = getThemeByName(name)!;
    const reader = new QuickReader();
    const ready = record(2);
    const pending = { ...ready, status: "generating" as const, candidate: undefined };
    const header = (run = ready) => inside(reader.render(80, 18, run, { current: 2, total: 2 }, false, 2, theme)[1]!);
    expect(header(pending)).toMatch(/^● Refine · ← Run 2\/2 → /);
    reader.expanded = true;
    expect(header()).toMatch(/^● Refine · ← Run 2\/2 → · Ready /);
  });

  it("shows a recorded off level and omits the level for unsent drafts or runs without one", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    const header = (target = run) => strip(new QuickReader().render(80, 40, target, undefined, false, 0, theme)[1]!);
    run.input.thinkingLevel = "off";
    expect(header()).toMatch(/model-1 · off · 0s {2}│$/);
    expect(header({ ...run, status: "unsent", candidate: undefined })).toMatch(/model-1 · 0s {2}│$/);
    delete run.input.thinkingLevel;
    expect(header()).toMatch(/model-1 · 0s {2}│$/);
  });

  it("keeps the same shell around queue, progress, Help, and errors as around Ready", () => {
    const reader = new QuickReader();
    const theme = getThemeByName(name)!;
    const ready = record(1);
    ready.candidate!.text = "First line\nSecond line\nThird line\nFourth line";
    const pending = { ...ready, status: "generating" as const, candidate: undefined };
    const render = (run = ready) => reader.render(80, 40, run, undefined, false, 0, theme).map(strip);
    const queued = render({ ...pending, status: "queued" });
    const refining = render(pending);
    expect(refining).toHaveLength(16);
    expect(queued[3]).toMatch(/^│  Queued +│$/);
    expect(refining[1]).toBe(queued[1]);
    expect(refining[1]).toMatch(/^│  ● Refine +model-1 · xhigh · 0s {2}│$/);
    expect(refining[3]).toMatch(/^│  [\u2801-\u28ff] Refining +│$/);
    expect(refining.at(-2)).toContain("Esc Cancel · w Workspace · ? Help");
    expect(refining.at(-2)).not.toMatch(/x Cancel|Esc Close/);
    reader.help = true;
    const help = render(pending);
    expect(help.join("\n")).toContain("Refine · Help");
    reader.help = false;
    const result = render();
    const failed = render({ ...pending, status: "error", error: "timeout" });
    const unsent = render({ ...pending, status: "unsent" });
    expect(result.join("\n")).toContain("Fourth line");
    expect(unsent[3]).toContain(ready.input.draft);
    expect(unsent.at(-2)).toContain("Enter Start");
    expect(inside(failed[3]!)).toBe("Model request timed out.");
    expect(failed.at(-2)).toContain("r Retry · Esc Close");
    for (const lines of [queued, help, result, failed, unsent]) {
      expect(lines).toHaveLength(16);
      expect(lines[0]).toBe(refining[0]);
      expect(lines[2]).toBe(refining[2]);
      expect(lines.at(-1)).toBe(refining.at(-1));
    }

    for (const status of ["queued", "generating"] as const) {
      const revising = render({ ...pending, status, input: { ...pending.input, revision: {
        instruction: "Another pass", previousCandidate: "Frozen previous text",
      } } });
      expect(revising).toHaveLength(result.length);
      expect(revising[1]).toBe(refining[1]);
      expect(revising[3]).toMatch(status === "queued" ? /^│  Queued +│$/ : /^│  [\u2801-\u28ff] Revising +│$/);
      expect(revising[4]).toContain("Revision preferences: Not recorded");
      expect(revising[5]).toContain("Frozen previous text");
      expect(revising.at(-2)).not.toMatch(/Accept|Revise/);
    }
  });

  it("summarizes the selected run's submitted preferences without taking space from essential progress and actions", () => {
    const reader = new QuickReader();
    const theme = getThemeByName(name)!;
    const pref = (name: string, id: string) => selectPreference({ scope: "project", version: 1, id, name, body: "Instruction" });
    const run = record(1);
    const pending = { ...run, status: "generating" as const, candidate: undefined, input: { ...run.input, preferences: [
      pref("Clear\x1b[2J 🐙\nintent", "a"), pref("很长的名称".repeat(20), "b"), pref("Third", "c"),
    ] } };
    const render = (target = pending, width = 80, rows = 40) => reader.render(width, rows, target, { current: 1, total: 2 },
      false, 0, theme, "dock", { useDraftHeight: true }).map(inside);
    const large = render();
    expect(large).toHaveLength(9);
    expect(large[3]).toContain("Refining");
    expect(large[4]).toBe("Preferences: Clear�[2J 🐙 intent · +2");
    expect(large.at(-2)).toMatch(/Esc Cancel · ←→ Switch · w Workspace .*m Model/);
    const narrow = render(pending, 24);
    expect(narrow).toContain("Prefs: 3");
    expect(narrow.at(-1)).toBe("Esc Cancel · w");
    const revised = { ...pending, input: { ...pending.input, revision: { instruction: "Correct it", previousCandidate: "Earlier result" },
      revisionPreferences: [pref("Keep examples", "revision")] } };
    const revision = render(revised);
    expect(revision[3]).toContain("Revising");
    expect(revision[4]).toBe("Revision preferences: Keep examples");
    expect(revision[5]).toBe("Earlier result");
    expect(revision.join("\n")).not.toContain("Preferences: Clear");
    const short = render(revised, 40, 11);
    expect(short[1]).toContain("Revising");
    expect(short[2]).toBe("Earlier result");
    expect(short.at(-1)).toMatch(/Esc Cancel revision.* · w/);
  });

  it("animates generating without changing layout or treating status as focus", () => {
    const theme = getThemeByName(name)!;
    const run = { ...record(1), status: "generating" as const, candidate: undefined };
    const reader = new QuickReader();
    const clock = vi.spyOn(Date, "now").mockReturnValue(0);
    try {
      const first = reader.render(80, 40, run, undefined, false, 2, theme);
      clock.mockReturnValue(100);
      const next = reader.render(80, 40, run, undefined, false, 2, theme);
      expect(first[3]).toContain(theme.fg("text", "⠋ Refining"));
      expect(next).toEqual(first.map((line, index) => index === 3 ? line.replace("⠋", "⠙") : line));
    } finally { clock.mockRestore(); }
  });

  it.each(["dock", "overlay"] as const)("keeps the short %s fallback scrollable and disables an unreadable confirmation", placement => {
    const reader = new QuickReader();
    const run = record(1);
    run.candidate!.text = "First line\nSecond line\nLast line";
    const pending = { ...run, status: "generating" as const, candidate: undefined,
      input: { ...run.input, revision: { instruction: "Another pass", previousCandidate: run.candidate!.text } } };
    const theme = getThemeByName(name)!;
    const render = (target = run, question?: { action: "replace"; text: string }) =>
      reader.render(40, 11, target, undefined, false, 0, theme, placement, { question }).map(inside);
    const ready = render();
    expect(ready).toHaveLength(4);
    expect(ready[0]).toContain("Refine · Ready");
    expect(ready[1]).toBe("First line");
    expect(ready[2]).toBe("Second line…");
    expect(ready[3]).toContain("Esc Close");
    expect(reader.acceptVisible).toBe(true);
    const revising = render(pending);
    expect(revising[1]).toContain("Revising");
    expect(revising[2]).toBe("First line…");
    reader.scroll("end");
    expect(render(pending)[2]).toBe("Last line");
    const confirmation = render(run, { action: "replace", text: "Replace editor? The current text differs from the original prompt." });
    expect(confirmation).toHaveLength(4);
    expect(confirmation.slice(1)).toEqual(["Resize to confirm", "", "Esc Back"]);
    expect(reader.confirmationVisible).toBe(false);
    expect(reader.acceptVisible).toBe(false);
  });

  it.each(sizes)("bounds Ready at %i×%i and preserves independent reading positions", (cols, rows, budget) => {
    const reader = new QuickReader();
    const a = record(1), b = record(2);
    a.candidate!.text = "Short.";
    b.candidate!.text = document + "\nEND";
    b.candidate!.additional = [{name:"Explanation", text: "Only in expanded notes."}];
    const render = (r = b) => {
      const lines = reader.render(cols, rows, r, { current: r.id, total: 2 }, false, 2, getThemeByName(name)!);
      expect(lines.every(line => visibleWidth(line) <= cols)).toBe(true);
      expect(lines.join("")).not.toContain("\x1b[2J");
      return lines.map(strip);
    };
    const short = render(a);
    const long = render();
    expect(short).toHaveLength(budget);
    expect(long).toHaveLength(budget);
    if (cols >= 48) {
      const inset = " ".repeat(2 + Math.max(0, Math.floor((cols - 2 - 160) / 2)));
      expect(short[1]!.startsWith("│" + inset + "● Refine")).toBe(true);
      expect(short[2]!.trim()).toMatch(/^│ +─+ +│$/);
      expect(short[3]!.startsWith("│" + inset + "Short.")).toBe(true);
      expect(short.at(-2)!.startsWith("│" + inset + "a Accept")).toBe(true);
      expect(long[2]).toBe(short[2]);
    }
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
  expect(quickTarget(rows, 1, "", 1)).toBeUndefined();
  expect(quickTarget(rows, 1, " \t\n", 1)).toBeUndefined();
});
