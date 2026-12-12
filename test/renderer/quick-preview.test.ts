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
    expect(inside(footer)).toBe("a Accept result · f Revise · v Expand · ←→ Switch · Esc Close · ? Help");
    expect(footer).toContain(theme.fg("accent", `${theme.bold("a")} Accept result`));
    expect(footer).toContain(theme.fg("text", `${theme.bold("v")} Expand`));
    for (const hint of [["f", "Revise"], ["Esc", "Close"], ["?", "Help"], ["←→", "Switch"]] as const) {
      expect(footer).toContain(formatKeyHint(hint, theme));
    }
    const secondary = ["←→ Switch", "m Model", "p Preferences", "n New draft", "w Workspace"];
    for (const hint of secondary.slice(2)) expect(strip(footer)).not.toContain(hint);
    expect(inside(render(27).at(-1)!)).toMatch(/^a Accept · Esc Close/);

    reader.expanded = true;
    const expanded = render().map(strip);
    expect(expanded[1]).toContain("Refine · ← Run 1/2 → · Ready");
    expect(expanded.at(-2)).toMatch(/a Accept result · f Revise · m Model · ←→ Switch · (?:v\/)?Esc Collapse · \? Help/);
    expect(expanded.at(-2)).not.toContain("Esc Close");
    reader.help = true;
    expect(render().join("\n")).toContain(theme.fg("accent", theme.bold("a")));
    const expandedHelp = render().map(strip).join("\n").replace(/ +/g, " ");
    expect(expandedHelp).not.toContain("Run 1/2");
    for (const hint of ["a Accept", "v Collapse", secondary[0]!, secondary[1]!, secondary[4]!, "PgUp/PgDn Page", "Home/End First"]) expect(expandedHelp).toContain(hint);
    for (const hint of secondary.slice(2, 4)) expect(expandedHelp).not.toContain(hint);
    reader.expanded = false;
    const compactHelp = render().map(strip).join("\n").replace(/ +/g, " ");
    expect(compactHelp).not.toMatch(/Esc Close|\? Help/);
    for (const hint of secondary) expect(compactHelp).toContain(hint);
    const narrowHelp = render(27).map(strip);
    expect(narrowHelp.at(-1)).toContain("Esc Back");
    reader.scroll("end");
    expect(render(27).map(strip).join("\n")).toContain("Home/End");
    reader.help = false;
    expect(render()).toEqual(compact);
  });

  it("keeps Help and the return path beside the actual Accept target on narrow screens", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.candidate!.text = "Long result\n".repeat(30);
    const reader = new QuickReader();
    const footer = (skill?: string) => reader.render(48, 18, run, undefined, false, 0, theme, "dock",
      { skill: { name: skill } }).map(strip).find(line => line.includes("Esc Close"));
    expect(footer()).toMatch(/a Accept result.*Esc Close.*\? Help/);
    expect(footer("review")).toMatch(/a Accept \+ skill.*Esc Close.*\? Help/);
    run.candidate!.additional = [{ name: "Notes", text: "One note" }];
    reader.noteIndex = 0;
    const note = reader.render(29, 18, run, undefined, false, 0, theme, "dock", { skill: { name: "review" } });
    expect(strip(note.at(-1)!)).toMatch(/a \+skill \+note.*v.*Result/);
    expect(reader.acceptVisible).toBe(true);
  });

  it("lays out the result and notes vertically and keeps literal Markdown when focusing a note", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.candidate!.text = "# Result\nRewrite **literally**";
    const reader = new QuickReader();
    const render = () => reader.render(82, 40, run, undefined, false, 2, theme);
    const plain = (frame: string[]) => {
      const body = frame.slice(1, -2).map(inside);
      while (body.at(-1) === "") body.pop();
      return [...body, inside(frame.at(-2)!)];
    };
    const withoutNotes = render();
    expect(withoutNotes.slice(3, 6).map(inside)).toEqual(["Refine result", "# Result", "Rewrite **literally**"]);
    expect(withoutNotes.map(inside)).not.toContain("Result notes");
    run.candidate!.additional = [{ name: "Terminology", text: "# Terminology\n术语 · terms" },
      { name: "English Reference", text: "English prompt" }];
    const result = render();
    expect(result.slice(4, 13).map(inside)).toEqual(["# Result", "Rewrite **literally**", "", "Result notes", "[1] Terminology",
      "# Terminology", "术语 · terms", "", "[2] English Reference"]);
    expect(result[7]).toContain(theme.fg("muted", theme.bold("Result notes")));
    expect(result[8]).toContain(theme.fg("text", theme.bold("[1]") + " Terminology"));
    expect(plain(result)).toMatchSnapshot("Result with notes below");
    expect(reader.acceptVisible).toBe(true);
    expect(reader.copyVisible).toBe(false);

    reader.noteIndex = 0;
    const note = render();
    expect(note).toHaveLength(result.length);
    expect(note.slice(3, 6).map(inside)).toEqual(["› [1] Terminology", "# Terminology", "术语 · terms"]);
    expect(note[3]).toContain(theme.fg("accent", theme.bold("› [1] Terminology")));
    expect(plain(note)).toMatchSnapshot("Focused note");
    expect(inside(note.at(-2)!)).toContain("a Accept result + note");
    expect(reader.copyVisible).toBe(true);
  });

  it("identifies the selected note even when its title doesn't fit, and honors Hidden in Compact", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.candidate!.text = "Short";
    run.candidate!.additional = Array.from({ length: 50 }, (_, i) => ({ name: `术语\n标题🧑‍💻 ${i + 1} \x1b[2J`, text: "Note body" }));
    const reader = new QuickReader();
    reader.noteIndex = 49;
    for (const [width, rows] of [[82, 40], [37, 18], [24, 11], [14, 10], [8, 9]] as const) {
      const lines = reader.render(width, rows, run, undefined, false, 2, theme);
      const text = lines.map(inside).join("\n");
      expect(text).toMatch(/50 · 术语|Note 50|#50/);
      expect(lines.every(line => visibleWidth(line) <= width && !line.includes("\x1b[2J"))).toBe(true);
      expect(text.split("\n").at(width >= 48 ? -2 : -1)).toContain("v");
    }
    const hidden = new QuickReader(false);
    const render = () => hidden.render(70, 40, run, undefined, false, 2, theme).map(inside);
    expect(render().join("\n")).not.toMatch(/术语|Result notes/);
    hidden.expanded = true;
    expect(render()).toContain("[1] 术语 标题🧑‍💻 1 �[2J");
    hidden.expanded = false;
    hidden.noteIndex = 0;
    expect(render()).toContain("Note body");
  });

  it("keeps result and focused-note positions independent through resize, Help and expansion", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    const lines = (label: string) => Array.from({ length: 34 }, (_, i) => `${label} ${i + 1}`).join("\n");
    run.candidate!.text = lines("Prompt line");
    run.candidate!.additional = [{ name: "Summary", text: lines("Note line") }, { name: "Unavailable" }];
    const reader = new QuickReader();
    const render = (width = 80, rows = 40) => reader.render(width, rows, run, undefined, false, 2, theme).map(inside);
    const result = render();
    expect(result[1]).toContain("Notes below");
    expect(result[3]).toMatch(/^Refine result +1–10 \/ 74 lines$/);
    reader.scroll("down");
    const scrolled = render();
    expect(scrolled[4]).toBe("Prompt line 2");
    reader.scroll("end");
    const end = render();
    expect(end).toContain("[2] Unavailable");
    expect(end.at(-2)).not.toContain("Accept result + note");
    expect(end.at(-2)).toContain("Accept result");
    reader.scroll("home"); reader.scroll("down");
    reader.noteIndex = 0;
    const top = render();
    expect(top[4]).toBe("Note line 1");
    expect(top).toHaveLength(result.length);
    expect(top.at(-2)).toContain("↑↓ Scroll");
    reader.scroll("pageDown");
    expect(render()[4]).toBe("Note line 10");
    reader.scroll("up");
    const note = render();
    expect(note[4]).toBe("Note line 9");

    reader.noteIndex = 1;
    const missing = render();
    expect(missing[4]).toBe("Note unavailable for this run.");
    expect(missing).toHaveLength(result.length);
    expect(reader.acceptVisible || reader.copyVisible).toBe(false);
    reader.noteIndex = undefined;
    expect(render()).toEqual(scrolled);
    reader.expanded = true;
    expect(render()[4]).toBe("Prompt line 2");
    reader.expanded = false;
    reader.noteIndex = 0;
    reader.help = true;
    expect(render().join("\n")).toMatch(/a +Accept result \+ note/);
    expect(render().join("\n")).toMatch(/Enter +Copy/);
    reader.help = false;
    expect(render()).toEqual(note);
    const narrow = render(36, 13);
    expect(narrow.join("\n")).toContain("Note line 9");
    expect(narrow.at(-1)).toMatch(/a Accept (?:result )?\+ note.*v(?:\/Esc)? Result/);
    reader.scroll("end");
    expect(render(36, 13).join("\n")).toContain("Note line 34");
    expect(render().join("\n")).toContain("Note line 34");
    reader.scroll("home");
    expect(render()).toEqual(top);
  });

  it("wraps long URLs without cutting off the last visible grapheme and keeps fenced code readable", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    const reader = new QuickReader();
    const exactLine = "文".repeat(24) + "😀";
    const url = "https://example.test/" + "x".repeat(108) + "/END";
    run.candidate!.text = ["Start", "", "```ts", "    const 范围 = '中文 🧑‍💻 é';", exactLine, url, "```", "Tail"].join("\n");
    const render = () => reader.render(56, 25, run, undefined, false, 0, theme);
    const first = render();
    expect(first[4]).toContain("Start");
    expect(first[6]).toContain("```ts");
    expect(first[7]).toContain("    const 范围 = '中文 🧑‍💻 é';");
    expect(first.at(-3)).toContain(exactLine);
    expect(first.join("\n")).not.toContain("…");
    expect(inside(first[3]!)).toContain("1–5 / 10 lines");
    const collected = [inside(first.at(-3)!)];
    for (let i = 0; i < 5; i++) {
      reader.scroll("down");
      const view = render();
      expect(view.every(line => visibleWidth(line) === 56)).toBe(true);
      collected.push(inside(view.at(-3)!));
    }
    expect(collected.slice(1, 4).join("")).toBe(url);
    expect(collected.slice(4)).toEqual(["```", "Tail"]);
  });

  it("allows acceptance on an all-blank page without modifying content or adding a continuation glyph", () => {
    const reader = new QuickReader();
    const run = record();
    run.candidate!.text = "\n\n\nX\nMore";
    const render = () => reader.render(22, 11, run, undefined, false, 0, getThemeByName(name)!).map(inside);
    expect(render()[2]).toBe("");
    expect(reader.acceptVisible).toBe(true);
    reader.scroll("end");
    expect(render()[2]).toBe("More");
  });

  it("starts a new result at the top after scrolling its pending revision source", () => {
    const reader = new QuickReader();
    const run = record(1);
    const long = Array.from({ length: 30 }, (_, i) => `Line ${i + 1}`).join("\n");
    run.candidate!.text = long;
    const pending = { ...run, status: "generating" as const, candidate: undefined,
      input: { ...run.input, revision: { instruction: "Revise", previousCandidate: long } } };
    const render = (target = run) => reader.render(82, 40, target, undefined, false, 0, getThemeByName(name)!).map(inside);
    render(pending);
    reader.scroll("end");
    expect(render(pending)).toContain("Line 30");
    expect(render()).toContain("Line 1");
    expect(render()).not.toContain("Line 30");
  });

  it("uses the border or frameless title to show keyboard focus without moving text", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    const reader = new QuickReader();
    const render = (width: number) => reader.render(width, 40, run, undefined, false, 0, theme);
    const active = render(80);
    const activeNarrow = render(40);
    expect(active[0]).toContain(theme.getFgAnsi("borderAccent"));
    expect(activeNarrow[0]).toContain(theme.fg("accent", theme.bold("▪ Refine")));
    expect(active[1]).toContain(theme.fg("accent", theme.bold("▪ Refine")));

    reader.focused = false;
    const inactive = render(80);
    const inactiveNarrow = render(40);
    expect(inactive[0]).toContain(theme.getFgAnsi("borderMuted"));
    expect(inactive.at(-2)).toContain(formatKeyHint(["a", "Accept result"], theme));
    expect(inactiveNarrow[0]).toContain(theme.fg("muted", theme.bold("  Refine")));
    expect(inactive.join("\n")).toContain(theme.fg("muted", run.candidate!.text.split("\n")[0]!));
    expect(inactive.map(strip)).toEqual(active.map(line => strip(line).replace("▪ Refine", "  Refine")));
    expect(inactiveNarrow.map(strip)).toEqual(activeNarrow.map(line => strip(line).replace("▪ Refine", "  Refine")));
  });

  it("right aligns safe muted run metadata and keeps status and navigation at narrow widths", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    run.input.model.id = "优化器\n模型\x1b[2J";
    run.candidate!.text = document;
    const render = (width: number) => new QuickReader().render(width, 40, run, { current: 2, total: 2 }, true, 2, theme);
    const wide = render(100);
    expect(wide.every(line => !line.includes("\n") && !line.includes("\x1b[2J") && visibleWidth(line) <= 100)).toBe(true);
    expect(strip(wide[1]!)).toMatch(/^│  ▪ Refine · ← Run 2\/2 → · Ready · Editor changed +优化器 模型�\[2J · xhigh · 2s {2}│$/);
    expect(inside(wide[3]!)).toMatch(/^Refine result +1–10 \/ \d+ lines$/);
    expect(wide[1]).toContain(theme.fg("muted", "优化器 模型�[2J · xhigh · 2s"));
    expect(strip(render(76)[1]!)).toMatch(/Editor changed +优化器 模型�\[2J · 2s {2}│$/);
    const narrow = inside(render(47)[0]!);
    expect(narrow).toBe("▪ Refine · ← Run 2/2 → · Ready · Changed");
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
      const prefix = "▪ Refine · ← Run 2/2 →";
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
    expect(finished[0]).toContain("▪ Refine · Ready");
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
    expect(header(pending)).toMatch(/^▪ Refine · ← Run 2\/2 → /);
    reader.expanded = true;
    expect(header()).toMatch(/^▪ Refine · ← Run 2\/2 → · Ready /);
  });

  it("shows a recorded off level and omits the level for unsent drafts or runs without one", () => {
    const theme = getThemeByName(name)!;
    const run = record(1);
    const header = (target = run) => strip(new QuickReader().render(80, 40, target, undefined, false, 0, theme)[1]!);
    run.input.thinkingLevel = "off";
    expect(header()).toMatch(/model-1 · off · 0s {2}│$/);
    expect(header({ ...run, status: "unsent", candidate: undefined })).toMatch(/model-1 · 0s {2}│$/);
    const modelHeader = (modelName: string) => strip(new QuickReader().render(80, 40, run, undefined, false, 0, theme, "dock", { modelName })[1]!);
    expect(modelHeader("模型")).toContain("模型 · off · 0s");
    expect(modelHeader("模型\x1b[2J")).toContain("模型�[2J · off · 0s");
    expect(modelHeader("模型".repeat(60))).toContain("model-1 · off · 0s");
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
    expect(refining[1]).toMatch(/^│  ▪ Refine +model-1 · xhigh · 0s {2}│$/);
    expect(refining[3]).toMatch(/^│  [\u2801-\u28ff] Refining +│$/);
    expect(refining.at(-2)).toContain("w Workspace · m Model · Esc Hide · ? Help");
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
    expect(failed[1]).toContain("Refine · Timed out");
    expect(inside(failed[3]!)).toBe("Model request timed out.");
    expect(failed.at(-2)).toContain("Enter Retry · m Model · w Workspace · Esc Close · ? Help");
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
      false, 0, theme, "dock", { draftBodyRows: 7 }).map(inside);
    const large = render();
    expect(large).toHaveLength(9);
    expect(large[3]).toContain("Refining");
    expect(large[4]).toBe("Preferences: Clear�[2J 🐙 intent · +2");
    expect(large.at(-2)).toMatch(/w Workspace · m Model · ←→ Switch · Esc Hide/);
    const narrow = render(pending, 24);
    expect(narrow).toContain("Prefs: 3");
    expect(narrow.at(-1)).toBe("x Stop · Esc Hide");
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
    expect(short.at(-1)).toMatch(/w · ←→ Switch · Esc Hide/);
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
    expect(ready[2]).toBe("Second line");
    expect(ready[3]).toContain("Esc Close");
    expect(reader.acceptVisible).toBe(true);
    const revising = render(pending);
    expect(revising[1]).toContain("Revising");
    expect(revising[2]).toBe("First line");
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
    b.candidate!.additional = [{ name: "Explanation", text: "A note after the result." }];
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
      expect(short[1]!.startsWith("│" + inset + "▪ Refine")).toBe(true);
      expect(short[2]!.trim()).toMatch(/^│ +─+ +│$/);
      const content = short.map(inside);
      expect(content).toContain("Short.");
      expect(short.join("\n")).not.toContain(getThemeByName(name)!.getBgAnsi("selectedBg"));
      expect(short.at(-2)!.startsWith("│" + inset + "a Accept")).toBe(true);
      expect(long[2]).toBe(short[2]);
    }
    reader.scroll("pageDown"); const page = render().join("\n");
    expect(page).not.toMatch(/(?:Lines | +)1–\d+\s*\//);
    expect(render(a).join("\n")).toContain("Short.");
    expect(render().join("\n")).toBe(page);
    reader.scroll("end"); expect(render().join("\n")).toContain("A note after the result.");
    expect(reader.copyVisible).toBe(false);
    for (let i = 0; i < 4; i++) reader.scroll("up");
    expect(render().join("\n")).toContain("END");
    reader.expanded = true;
    const expanded = render(); expect(expanded).toHaveLength(rows === 12 ? 5 : Math.floor(rows * .6));
    reader.noteIndex = 0;
    expect(render().join("\n")).toContain("A note after the result.");
    reader.noteIndex = undefined;
    reader.expanded = false; render(); reader.scroll("home");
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
