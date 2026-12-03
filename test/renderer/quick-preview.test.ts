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
    expect(strip(footer)).toContain("a Accept  f Revise  v Expand  Esc Close  ? Help");
    expect(footer).toContain(theme.fg("accent", "a Accept"));
    expect(footer).toContain(theme.fg("text", "v Expand"));
    for (const hint of ["f Revise", "Esc Close", "? Help"]) expect(footer).toContain(theme.fg("muted", hint));
    expect(footer).toContain(theme.fg("muted", "←→ Switch"));
    const secondary = ["←→ Switch", "m Model", "p Preferences", "n New draft", "w Workspace", "↑↓ Scroll · PgUp/PgDn Page · Home/End"];
    for (const hint of secondary.slice(1)) expect(strip(footer)).not.toContain(hint);
    expect(strip(render(27).at(-1)!)).toBe("a Accept  Esc Close  ? Help");

    reader.expanded = true;
    const expanded = render().map(strip);
    expect(expanded[1]).toContain("Refine · ← Run 1/2 → · Ready");
    expect(expanded.at(-2)).toContain("a Accept  f Revise  v Back  Esc Back  ? Help");
    reader.help = true;
    const expandedHelp = render().map(strip).join("\n");
    expect(expandedHelp).not.toContain("Run 1/2");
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

  it("groups the bold note count with Expand without taking a content row or displacing core hints", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    const reader = new QuickReader();
    const render = (width = 80, multiple = true) =>
      reader.render(width, 40, run, multiple ? { current: 1, total: 2 } : undefined, false, 2, theme);
    const footer = (width: number, multiple = true) => strip(render(width, multiple).at(width >= 48 ? -2 : -1)!).replace(/^│ | │$/g, "").trimEnd();
    run.candidate!.text = Array.from({ length: 7 }, (_, i) => `Prompt line ${i + 1}`).join("\n");
    const withoutNotes = render();
    run.candidate!.additional = [{ name: "In Your Own Words", text: "Only in expanded notes." }];
    const bold = vi.spyOn(theme, "bold").mockImplementation(text => `\x1b[1m${text}\x1b[22m`);
    try {
      const styled = render().at(-2)!;
      expect(styled).toContain(theme.fg("text", "v Expand \x1b[1m[1 note]\x1b[22m"));
      expect(styled).toContain(theme.fg("accent", "a Accept"));
    } finally { bold.mockRestore(); }
    const compact = render();
    expect(compact.slice(0, -2)).toEqual(withoutNotes.slice(0, -2));
    expect(compact).toHaveLength(withoutNotes.length);
    expect(footer(62)).toBe("a Accept  v Expand [1 note]  Esc Close  ? Help  ←→ Switch");
    expect(footer(55)).toBe("a Accept  v Expand [1 note]  Esc Close  ←→ Switch");
    expect(footer(51)).toBe("a Accept  v Expand  Esc Close  ←→ Switch");
    expect(footer(30)).toBe("a Accept  Esc Close  ←→ Switch");
    expect(footer(27)).toBe("a Accept  Esc Close  ? Help");

    run.candidate!.additional!.push({ name: "Summary", text: "Another note." });
    expect(footer(74, false)).toBe("a Accept  f Revise  v Expand [2 notes]  Esc Close  ? Help  w Workspace");
    expect(footer(73, false)).toBe("a Accept  f Revise  v Expand [2 notes]  Esc Close  ? Help");
    expect(footer(80)).toContain("v Expand [2 notes]  Esc Close  ? Help  ←→ Switch");

    reader.expanded = true;
    const expanded = render().map(strip).join("\n");
    expect(expanded).not.toMatch(/\[2 notes\]|Result notes below/);
    expect(expanded).toContain("Result notes · preview only");
    expect(expanded).toContain("In Your Own Words");
    expect(expanded).toContain("Only in expanded notes.");
    expect(expanded).toContain("Another note.");
  });

  it("previews whole custom and built-in notes in order, skipping notes that do not fit or are unavailable", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.candidate!.text = "Rewrite **literally**";
    run.candidate!.additional = [
      { name: "Missing note" },
      { name: "Full rationale", text: "Rationale line\n".repeat(7) + "Rationale end" },
      { name: "Project checklist", text: "- Keep tests\n- Track changes" },
      { name: "Review Points", text: "Confirm the target." },
      { name: "In Your Own Words", text: "Keep the exact task." },
    ];
    const reader = new QuickReader();
    const render = (question?: { action: "replace"; text: string }) =>
      reader.render(80, 40, run, undefined, false, 0, theme, undefined, { question });
    const result = render();
    expect(result).toHaveLength(11);
    expect(result[3]).toContain(theme.fg("text", "Rewrite **literally**"));
    expect(result[4]).toContain(theme.fg("muted", theme.bold("Project checklist:")));
    expect(result.slice(5, 9).map(line => strip(line).slice(1, -1).trim())).toEqual([
      "- Keep tests", "- Track changes", "Review Points: Confirm the target.", "In Your Own Words: Keep the exact task.",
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
    expect(expanded).toContain("Rationale end");
    reader.scroll("end");
    expect(render().map(strip).join("\n")).toContain("Keep the exact task.");
    reader.expanded = false;
    expect(render()).toEqual(result);
  });

  it.each([[160, 40, true], [38, 20, true], [80, 30, true], [80, 29, false], [16, 12, false]] as const)(
    "shows a sanitized multiline note at %i×%i only if it fits (%s)", (width, rows, fits) => {
      const theme = getThemeByName(name)!;
      const run = record(1);
      run.candidate!.text = "Prompt";
      run.candidate!.additional = [{ name: "Scope\ncheck", text: "中文 🧑‍💻\t\x1b[2J\r\nTail" }];
      const frame = new QuickReader().render(width, rows, run, undefined, false, 0, theme);
      expect(frame).toHaveLength((width >= 48 ? 6 : 3) + (fits ? 3 : 0));
      expect(frame.every(line => !line.includes("\x1b[2J") && visibleWidth(line) <= width)).toBe(true);
      const content = frame.map(line => strip(line).replace(/^│ | │$/g, "").trimEnd());
      const start = content.indexOf("Scope check:");
      if (fits) {
        expect(start).toBeGreaterThan(0);
        expect(content.slice(start, start + 3)).toEqual(["Scope check:", "中文 🧑‍💻    �[2J", "Tail"]);
        expect(frame[start + 1]).toContain(theme.fg("muted", "中文 🧑‍💻    �[2J"));
      } else expect(content.join("\n")).not.toMatch(/Scope check|中文|Tail|…/);
    });

  it("fits one short note beside its label using the last row of a 24-line terminal", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.candidate!.text = "Prompt";
    const wideText = "界".repeat(38);
    run.candidate!.additional = [{ name: "Wide", text: wideText }, { name: "Short", text: "Fits." }];
    const reader = new QuickReader();
    const render = (cols: number) => reader.render(cols, 24, run, undefined, false, 0, theme).map(strip);
    const narrow = render(80);
    expect(narrow).toHaveLength(7);
    expect(narrow[3]).toContain("Prompt");
    expect(narrow[4]).toContain("Short: Fits.");
    expect(narrow[5]).toContain("v Expand [1 more note]");
    expect(narrow.join("\n")).not.toMatch(/Wide:|界|…/);
    const wide = render(120);
    expect(wide).toHaveLength(7);
    expect(wide[4]).toContain(`Wide: ${wideText}`);
    expect(wide[5]).toContain("v Expand [1 more note]");
    expect(wide.join("\n")).not.toContain("Short: Fits.");
    expect(render(80)).toEqual(narrow);
  });

  it.each(["Help", "Expanded"])("grows Compact without shrinking across runs and refits after resize in %s", mode => {
    const theme = getThemeByName(name)!;
    const short = record(1), other = record(2), long = record(3);
    short.candidate!.text = "Short prompt";
    other.candidate!.text = "Prompt first\nPrompt second";
    long.candidate!.text = Array.from({ length: 8 }, (_, i) => "Prompt line " + (i + 1)).join("\n");
    for (const run of [other, long]) run.candidate!.additional = [{ name: "Short note", text: "First sentence." }];
    const reader = new QuickReader();
    const render = (run = short, width = 80, rows = 40) => reader.render(width, rows, run, { current: run.id, total: 3 }, false, 0, theme).map(strip);
    expect(render()).toHaveLength(6);
    const switched = render(other);
    expect(switched).toHaveLength(8);
    expect(switched.join("\n")).toMatch(/Prompt second[\s\S]*Short note: First sentence\./);
    const overflow = render(long);
    expect(overflow).toHaveLength(12);
    expect(overflow.join("\n")).toContain("Lines 1–7/8");
    expect(overflow.join("\n")).not.toContain("Short note");
    reader.scroll("end");
    expect(render(long).join("\n")).toContain("Lines 2–8/8");
    expect(render()).toHaveLength(12);
    expect(render(other)).toHaveLength(12);

    reader.help = mode === "Help";
    reader.expanded = mode === "Expanded";
    render(other, 52, 20);
    render(other);
    reader.help = reader.expanded = false;
    const refit = render(other);
    expect(refit).toEqual(switched);
    expect(render()).toHaveLength(refit.length);
    expect(render(long).join("\n")).toContain("Lines 2–8/8");
  });

  it("sizes the comparison from wrapped results and refits only when the terminal changes", () => {
    const theme = getThemeByName(name)!;
    const short = record(1), long = record(2);
    short.candidate!.text = "Short result";
    long.candidate!.text = "Wrapped result ".repeat(18).trim();
    const reader = new QuickReader();
    const render = (run: typeof short, width: number, rows: number) =>
      reader.render(width, rows, run, { current: run.id, total: 2 }, false, 0, theme, "dock", { comparison: [short, long] });
    const wide = render(short, 100, 40).length;
    expect(wide).toBeGreaterThan(6);
    expect(wide).toBeLessThan(12);
    expect(render(long, 100, 40)).toHaveLength(wide);
    expect(render(short, 100, 40)).toHaveLength(wide);
    expect(render(short, 48, 30)).toHaveLength(9);
    expect(render(long, 48, 30)).toHaveLength(9);
    expect(render(short, 100, 40)).toHaveLength(wide);
  });

  it("marks only the last Compact line when more prompt text is below it", () => {
    const theme = getThemeByName(name)!;
    const reader = new QuickReader();
    const exactLine = "文".repeat(24) + "😀";
    const full = record(1), long = record(2);
    full.candidate!.text = ["First", "Second", "Third", "Fourth", exactLine].join("\n");
    long.candidate!.text = full.candidate!.text + "\nSixth\nSeventh";
    const render = (run: typeof full, width = 54) => {
      const lines = reader.render(width, 34, run, undefined, false, 0, theme);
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
    expect(narrow.at(-2)).toMatch(/…$/);
  });

  it("does not count a continuation mark as readable result text", () => {
    const reader = new QuickReader();
    const run = record();
    run.candidate!.text = "       X\nMore";
    const render = () => reader.render(8, 12, run, undefined, false, 0, getThemeByName(name)!).map(strip);
    expect(render()[1]).toBe("…");
    expect(reader.acceptVisible).toBe(false);

    reader.scroll("end");
    expect(render()[1]).toBe("More");
    expect(reader.acceptVisible).toBe(true);
  });

  it("uses the full Compact budget for a prompt before allocating even a single row to notes", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.candidate!.text = "First\nSecond\nThird\nFourth\nFifth\nSixth";
    run.candidate!.additional = [{ name: "Project summary", text: "One line." }];
    const reader = new QuickReader();
    const render = (rows: number) => reader.render(80, rows, run, undefined, false, 0, theme).map(strip).join("\n");
    const withRoom = render(40);
    expect(withRoom).toMatch(/Sixth[\s\S]*Project summary: One line\./);
    expect(withRoom).toContain("v Expand  Esc Close");
    expect(withRoom).not.toMatch(/Lines \d|…|1 note/);
    const promptOnly = render(37);
    expect(promptOnly).toContain("Sixth");
    expect(promptOnly).toContain("v Expand [1 note]");
    expect(promptOnly).not.toMatch(/Project summary|Lines \d|…/);
    const overflow = render(34);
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
    expect(expanded.map(strip).join("\n")).not.toContain("Result notes · preview only");
    const narrow = render(40).map(strip);
    expect(narrow[0]).toContain("← Run 1/2 → · Ready");
    expect(narrow[0]).not.toContain("Result notes below");
    expect(narrow.at(-1)).toMatch(/a Accept .*Esc Back .*←→ Switch/);
    expect(narrow.every(line => visibleWidth(line) <= 40)).toBe(true);

    render();
    reader.scroll("end");
    const end = render().map(strip);
    expect(end).toHaveLength(expanded.length);
    expect(end.join("\n")).toMatch(/Prompt line 22\s+│\n│\s+│\n│ Result notes · preview only/);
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
    const longWord = "x".repeat(48);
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
      run.candidate!.additional.push({ name: "Long note", text: "Note line\n".repeat(24) });
      render();
      reader.scroll("end");
      expect(render().map(strip).join("\n")).toContain("Note line");
      expect(reader.acceptVisible).toBe(true);
    } finally { bold.mockRestore(); }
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
    const render = (width: number) => new QuickReader().render(width, 40, run, { current: 2, total: 2 }, true, 2, theme);
    const wide = render(100);
    expect(wide.every(line => !line.includes("\n") && !line.includes("\x1b[2J") && visibleWidth(line) <= 100)).toBe(true);
    expect(strip(wide[1]!)).toMatch(/^│ ● Refine · ← Run 2\/2 → · Ready · Lines 1–7\/\d+ · Editor changed +优化器 模型�\[2J · xhigh · 2s │$/);
    expect(wide[1]).toContain(theme.fg("muted", "优化器 模型�[2J · xhigh · 2s"));
    expect(strip(render(96)[1]!)).toMatch(/Editor changed +优化器 模型�\[2J · 2s │$/);
    const narrow = strip(render(47)[0]!);
    expect(narrow).toMatch(/^● Refine · ← Run 2\/2 → · Ready · Lines 1–10\/\d+ *$/);
    expect(narrow).not.toContain("优化器");
    expect(strip(render(10)[0]!)).toContain("Refine");
  });

  it("anchors run navigation before status through completion and keeps Switch in the footer", () => {
    const theme = getThemeByName(name)!;
    const reader = new QuickReader();
    const ready = record(2);
    const pending = { ...ready, status: "generating" as const, candidate: undefined };
    const render = (width: number, run = ready, position = { current: 2, total: 2 }) =>
      reader.render(width, 40, run, position, false, 2, theme);
    const navigation = `${theme.fg("text", theme.bold("←"))} ${theme.fg("muted", "Run 2/2")} ${theme.fg("text", theme.bold("→"))}`;

    for (const width of [80, 40, 30]) {
      const framed = width >= 48;
      const running = render(width, pending);
      const finished = render(width);
      const titleRow = framed ? 1 : 0;
      const prefix = (framed ? "│ " : "") + "● Refine · ← Run 2/2 →";
      expect(strip(running[titleRow]!).startsWith(prefix)).toBe(true);
      expect(strip(finished[titleRow]!).startsWith(prefix + " · Ready")).toBe(true);
      expect(finished[titleRow]).toContain(navigation);
      for (const lines of [running, finished]) {
        expect(lines.at(framed ? -2 : -1)).toContain(theme.fg("muted", "←→ Switch"));
      }
    }

    const position = { current: 10, total: 10 };
    const running = render(30, pending, position).map(strip);
    const finished = render(30, ready, position).map(strip);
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
    const header = (run = ready) => strip(reader.render(80, 18, run, { current: 2, total: 2 }, false, 2, theme)[0]!);
    expect(header(pending)).toMatch(/^● Refine · ← Run 2\/2 → /);
    reader.expanded = true;
    expect(header()).toMatch(/^● Refine · ← Run 2\/2 → · Ready /);
  });

  it("shows a recorded off level and omits the level for unsent drafts or runs without one", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    const header = (target = run) => strip(new QuickReader().render(80, 40, target, undefined, false, 0, theme)[1]!);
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
    const render = (run = ready) => reader.render(80, 40, run, undefined, false, 0, theme).map(strip);
    const queued = render({ ...pending, status: "queued" });
    const refining = render(pending);
    expect(refining).toHaveLength(6);
    expect(queued[3]).toMatch(/^│ Queued +│$/);
    expect(refining[1]).toBe(queued[1]);
    expect(refining[1]).toMatch(/^│ ● Refine +model-1 · xhigh · 0s │$/);
    expect(refining[3]).toMatch(/^│ [\u2801-\u28ff] Refining +│$/);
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
      expect(revising[1]).toBe(refining[1]);
      expect(revising[3]).toMatch(status === "queued" ? /^│ Queued +│$/ : /^│ [\u2801-\u28ff] Revising +│$/);
      expect(revising[4]).toContain("Frozen previous text");
      expect(revising.at(-2)).not.toMatch(/Accept|Revise/);
    }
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

  it.each(sizes)("bounds Ready at %i×%i and preserves independent reading positions", (cols, rows) => {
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
    const budget = Math.max(3, Math.floor(rows * .3));
    expect(render(a).length).toBeLessThanOrEqual(budget);
    expect(render()).toHaveLength(budget);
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
