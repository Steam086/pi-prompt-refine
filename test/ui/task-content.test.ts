import { Text, visibleWidth } from "@earendil-works/pi-tui";
import { stripVTControlCharacters } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskContent } from "../../src/ui/task-content.js";
import { sanitizeTerminalText } from "../../src/presentation.js";
import { getThemeByName } from "../support/pi-theme.js";
import { record } from "../support/task-panel.js";

afterEach(() => vi.restoreAllMocks());

const previewOptions = { taskPreview: true, inline: false, preferences: true, inspecting: false,
  referenceOnly: false, original: false, usage: false, scroll: 0, referenceScroll: 0 };

function previewRecord() {
  const run = record();
  run.input.preferences = [
    { id: "tone", scope: "project", version: 1, name: "Neutral Prompt Tone", body: "Keep tone neutral.", sourceBody: "Keep tone neutral." },
    { id: "structure", scope: "project", version: 1, name: "Prompt Bullet Structure", body: "Use bullets.", sourceBody: "Use bullets." },
  ];
  return run;
}

describe("Tasks preview hierarchy", () => {
  it.each(["dark", "light"])("separates a prominent title, quiet metadata and literal body in %s", (name) => {
    const theme = getThemeByName(name)!;
    vi.spyOn(theme, "bold").mockImplementation((text) => `\x1b[1m${text}\x1b[22m`);
    const content = new TaskContent(theme);
    const run = previewRecord();
    run.input.draft = "# Literal heading 中文😀\n\nKeep **literal** text.\n\n```ts\n  const path = '/src/a.ts';\n```";
    const row = { record: run, original: true, records: [run] };
    const pane = content.pane(row, 105, 30, previewOptions);
    const plain = pane.lines.map(stripVTControlCharacters);
    expect(pane.lines[0]).toContain(theme.fg("text", theme.bold("Original prompt")));
    expect(pane.lines[0]).toContain(theme.fg("muted", "1 run · 0 active"));
    const queued = { ...record(2), status: "queued" as const };
    expect(content.paneHeader({ ...row, records: [run, queued] }, 105, previewOptions)[0])
      .toContain(theme.fg("muted", "2 runs · 1 active"));
    expect(visibleWidth(pane.lines[0]!)).toBe(105); // Statistics remain right aligned.
    expect(pane.lines[1]).toContain(theme.fg("muted", content.preferenceSummary(run)));
    expect(pane.lines[1]).not.toContain("\x1b[1m");
    expect(pane.lines[2]).toBe(theme.fg("muted", "─".repeat(88)));
    expect(plain[3]).toBe("");
    expect(plain.slice(4).map((line) => line.trimEnd()).join("\n")).toBe(run.input.draft);
    expect(pane.lines.join("\n")).toContain(theme.fg("text", "# Literal heading 中文😀").replace(/\x1b\[39m$/u, ""));
    expect(pane.lines.slice(4).join("\n")).not.toContain("\x1b[1m");
    const renderedRun = content.pane({ ...row, original: false }, 105, 30, previewOptions).lines.join("\n");
    expect(stripVTControlCharacters(renderedRun).split("\n").map(line => line.trimEnd())).toEqual([
      `Result · ${run.input.model.id}`, "", ...run.candidate!.text.split("\n"),
    ]);
    expect(renderedRun).not.toContain(theme.bold("23s"));
    expect(renderedRun).not.toContain(theme.fg("success", "✓ Ready"));
  });

  it.each(["dark", "light"])("uses the same document spacing and palette while running and after completion in %s", (name) => {
    const theme = getThemeByName(name)!;
    vi.spyOn(theme, "bold").mockImplementation((text) => `\x1b[1m${text}\x1b[22m`);
    const content = new TaskContent(theme);
    const run = record();
    run.input.draft = "第一段 中文😀 **literal**\n\n第二段\x1b[2J";
    run.candidate!.text = run.input.draft;
    const running = { ...run, status: "generating" as const, candidate: undefined };
    const plain = (line: string) => stripVTControlCharacters(line).trimEnd();
    for (const width of [40, 105]) {
      for (const current of [running, run]) {
        const row = { record: current, original: false, records: [current] };
        const { lines } = content.pane(row, width, 24, previewOptions);
        expect(lines[0]).toContain(theme.fg("text", run.input.model.id));
        expect(lines[0]).not.toContain(theme.bold(run.input.model.id));
        const start = lines.findIndex((line) => plain(line).startsWith("第一段"));
        expect(plain(lines[start - 1]!)).toBe("");
        expect(plain(lines[start - 2]!)).toBe(current === running ? "Original prompt" : `Result · ${run.input.model.id}`);
        expect(lines.slice(start).map(plain).join("\n")).toBe(sanitizeTerminalText(run.input.draft));
        expect(lines[start]).toContain(theme.getFgAnsi("text") + "第一段");
        expect(lines.at(-1)).toContain(theme.getFgAnsi("text") + "第二段");
        expect(lines.slice(start).join("\n")).not.toMatch(/\x1b\[(?:1m|2J)/u);
        expect(lines.map(plain).slice(0, start).join("\n")).not.toContain("─");
        if (current === running) {
          expect(lines[0]).toContain(theme.fg("accent", "◌ Refining"));
          expect(lines[1]).toContain(theme.fg("muted", "openai-codex · Thinking: xhigh"));
          expect(lines[2]).toContain(theme.fg("muted", "23s"));
        }
        const short = content.pane(row, width, start + 1, previewOptions);
        expect(short.lines[start - 1]).toContain(theme.getFgAnsi("text") + "第一段");
        expect(short.lines.every((line) => visibleWidth(line) <= width)).toBe(true);
      }
    }
  });

  it.each(["dark", "light"])("drops the result label and provider before shortening the selected model name in %s", (name) => {
    const theme = getThemeByName(name)!;
    const content = new TaskContent(theme);
    const run = record(); const other = record(2);
    run.input.model = { id: "模型-name", provider: "provider-a" };
    other.input.model = { id: run.input.model.id, provider: "provider-b" };
    const row = { record: run, original: false, records: [run, other] };
    const header = (width: number) => content.paneHeader(row, width, previewOptions)[0]!;
    expect(stripVTControlCharacters(header(50))).toBe("Result · 模型-name · provider-a");
    expect(header(9)).toBe(theme.fg("text", "模型-name"));
    expect(stripVTControlCharacters(header(8))).toBe("模型-na…");
  });

  it.each(["dark", "light"])("wraps without editing paragraphs, code, paths or long strings in %s", (name) => {
    const content = new TaskContent(getThemeByName(name)!);
    const run = previewRecord();
    run.input.draft = "中英文 mixed 😀 " + "readable prose with natural spacing. ".repeat(10)
      + "\n\n```ts\n    const path = '/example/repo/中文/path.ts';\n```\n\n"
      + "https://example.com/" + "long-path/".repeat(20) + "\n" + "Z".repeat(240)
      + "\n\nEND 中文😀 **literal**\x1b[2J";
    const frozen = structuredClone(run);
    const row = { record: run, original: true, records: [run] };
    for (const width of [28, 40, 60, 88, 105, 160, 28, 105]) {
      const pane = content.pane(row, width, 200, previewOptions);
      const plain = pane.lines.map(stripVTControlCharacters);
      const divider = plain.findIndex((line) => /^─+$/u.test(line));
      const columns = Math.min(width, 88);
      const expected = new Text(sanitizeTerminalText(run.input.draft), 0, 0).render(columns).map(stripVTControlCharacters);
      expect(divider).toBeGreaterThan(0);
      expect(plain.slice(divider + 2)).toEqual(expected);
      expect(pane.lines.every((line) => visibleWidth(line) <= width)).toBe(true);
      expect(plain.slice(divider + 2).every((line) => visibleWidth(line) <= columns)).toBe(true);
      expect(pane.lines.join("\n")).not.toContain("\x1b[2J");
      expect(pane.offsets).toEqual([{ reference: false, offset: 0 }]);
    }
    expect(run).toEqual(frozen);
    expect(content.originalHeight(row, 105, previewOptions)).toBe(content.paneHeader(row, 105, previewOptions).length
      + 2 + new Text(sanitizeTerminalText(run.input.draft), 0, 0).render(88).length);
  });

  it.each(["dark", "light"])("spends short-pane space on content and keeps overflowing warnings scrollable in %s", (name) => {
    const content = new TaskContent(getThemeByName(name)!);
    const run = record();
    run.input.draft = "Line 0\n\nLine 1\n" + Array.from({ length: 30 }, (_, i) => `Body ${i}`).join("\n");
    const row = { record: run, original: true, records: [run] };
    const options = { ...previewOptions, preferences: false };
    for (const height of [3, 4, 5]) {
      const pane = content.pane(row, 40, height, options);
      expect(pane.lines).toHaveLength(height);
      expect(pane.lines.map(stripVTControlCharacters).join("\n")).not.toContain("─");
      expect(pane.lines.map(stripVTControlCharacters).join("\n")).toContain("Line 0");
    }
    run.input.projectDiagnostics = { warnings: ["Context warning 中文😀 ".repeat(10)], referencedDirectoryCount: 0 };
    const header = content.paneHeader(row, 40, options);
    let seen = "";
    for (let scroll = 0; scroll < 40; scroll++) {
      const pane = content.pane(row, 40, 5, { ...options, scroll });
      expect(pane.lines.length).toBeLessThanOrEqual(5);
      seen += pane.lines.join("\n");
    }
    expect(seen).toContain(header.at(-1));
    expect(stripVTControlCharacters(seen)).toContain("Body 29");
  });
});

describe("TaskContent reading seam", () => {
  it.each([21, 40])("keeps run metadata in place when a queued run starts at %i columns", (width) => {
    const content = new TaskContent(getThemeByName("dark")!);
    const run = record();
    run.input.model = { id: "stub-model", provider: "test" };
    run.status = "queued"; run.candidate = undefined;
    const row = { record: run, original: false, records: [run] };
    const options = { ...previewOptions, taskPreview: false, inspecting: true };
    const render = () => content.paneHeader(row, width, options).map(stripVTControlCharacters);
    const queued = render();
    run.status = "generating";
    const running = render();
    const metadata = (frame: string[]) => frame.findIndex((line) => line.includes("test · Thinking"));
    expect(metadata(queued)).toBeGreaterThan(0);
    expect(metadata(running)).toBe(metadata(queued));
    expect(queued.join("\n")).toContain("▫ Queued");
    expect(running.join("\n")).toContain("◌ Refining");
    for (const [frame, badge] of [[queued, "▫ Queued"], [running, "◌ Refining"]] as const) {
      expect(frame[0]).toContain("stub-model");
      expect(frame[0]!.includes(badge)).toBe(width === 40);
      expect(frame.every((line) => visibleWidth(line) <= width)).toBe(true);
    }
  });

  it.each(["dark", "light"])("returns separate effective offsets without changing requested anchors in %s", (name) => {
    const theme = getThemeByName(name)!;
    vi.spyOn(theme, "bold").mockImplementation((text) => `\x1b[1m${text}\x1b[22m`);
    const content = new TaskContent(theme);
    const run = record();
    run.input.draft = "Original 中文😀 **literal**\n".repeat(80);
    run.candidate!.text = "Result 中文😀 **literal**\n".repeat(80);
    const row = { record: run, original: false, records: [run] };
    const options = Object.freeze({ inline: false, preferences: false, inspecting: true, referenceOnly: false,
      original: false, usage: false, scroll: 40, referenceScroll: 20 });
    const compact = content.pane(row, 100, 15, options, true);
    expect(compact.offsets).toEqual([{ reference: false, offset: 40 }, { reference: true, offset: 20 }]);
    expect(compact.lines.every((line) => visibleWidth(line) <= 100)).toBe(true);
    // Wrapped multiline documents carry their color across line boundaries.
    expect(compact.lines.join("\n")).toContain(theme.fg("text", "Result 中文😀 **literal**").replace(/\x1b\[39m$/u, ""));
    expect(compact.lines.join("\n")).toContain(theme.fg("text", "Original 中文😀 **literal**").replace(/\x1b\[39m$/u, ""));
    expect(compact.lines.join("\n")).not.toContain(theme.bold("Result 中文😀 **literal**"));
    expect(compact.lines.join("\n")).not.toContain(theme.bold("Original 中文😀 **literal**"));
    const tall = content.pane(row, 100, 100, options, true);
    expect(tall.offsets.every(({ offset }) => offset < 20)).toBe(true);
    expect(options.scroll).toBe(40);
    expect(options.referenceScroll).toBe(20);
    expect(content.pane(row, 100, 15, options, true)).toEqual(compact);
    const narrow = content.pane(row, 50, 15, { ...options, original: true }, true);
    expect(narrow.offsets).toEqual([{ reference: true, offset: 20 }]);
    expect(stripVTControlCharacters(narrow.lines.join("\n"))).toContain("Original 中文😀 **literal**");
    expect(stripVTControlCharacters(narrow.lines.join("\n"))).not.toContain("Result 中文😀 **literal**");
    content.invalidate();
    expect(content.pane(row, 100, 15, options, true)).toEqual(compact);
  });
});
