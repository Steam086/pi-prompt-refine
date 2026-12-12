import { sliceByColumn, visibleWidth } from "@earendil-works/pi-tui";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { stripVTControlCharacters as strip } from "node:util";
import { describe, expect, it, vi } from "vitest";
import { READING_WIDTH } from "../../src/presentation.js";
import { PreferenceStore } from "../../src/preference-store.js";
import { quickPanelHeight, workspaceOverlayWidth, workspaceHeight } from "../../src/workspace-overlay.js";
import { extensionHarnessEnvironment, refinement, shortcut } from "../support/extension-harness.js";
import { deferred } from "../support/helpers.js";
import { getThemeByName } from "../support/pi-theme.js";

const { makeHarness } = extensionHarnessEnvironment();
const sizes = [[80, 24], [100, 30], [120, 36], [160, 45], [200, 50]] as const;
const themes = ["dark", "light"] as const;
const capturePath = process.env.REFINE_PANEL_DESIGN_CAPTURE;
const keys = { esc: "\x1b", left: "\x1b[D", right: "\x1b[C", down: "\x1b[B", home: "\x1b[H", end: "\x1b[F", enter: "\r", save: "\x13" };

const draft = "Check cache behavior · 检查缓存 👩‍💻";
const longPrompt = ["Compare the cache paths · 比较缓存路径 👩‍💻", ...Array.from({ length: 42 }, (_, i) =>
  `Record observation ${i + 1} · 核对记录 and keep the public API stable.`), "Report the last observation."].join("\n");
const instructionTail = "Keep the last measurement.";
const preference = "Cache checks · 缓存验证 across supported environments";
const revised = "Check only the cache hit path · 仅检查命中路径";

async function exercisePanels(themeName: typeof themes[number], columns: number, rows: number, capturePath?: string) {
  if (capturePath) vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
  const h = await makeHarness({ widgetHost: true, renderer: { mode: "fullscreen", theme: themeName }, reasoning: true });
  const { tui, terminal, input } = h.renderer!;
  const theme = getThemeByName(themeName)!;
  const hostEditor = tui.getFocusedComponent();
  const store = new PreferenceStore(h.agentDir, h.context.cwd);
  const entry = await store.save("global", { name: preference, body: "Measure the baseline · 测量基线\n".repeat(38) + instructionTail });
  await store.setGlobalDefault(entry, true);
  for (let i = 1; i <= 15; i++) await store.save("global", { name: `Limit ${i}`, body: `Check option ${i}.` });
  const model = h.context.modelRegistry.getAvailable()[0]!;
  const alternate = { ...model, provider: "fixture-lab", id: `context-model-${"long-name-".repeat(12)}suffix`, name: "Context model 中文" };
  const models = [model, alternate, { ...model, id: "local-reviewer", name: "Local reviewer" }];
  vi.mocked(h.context.modelRegistry.getAvailable).mockReturnValue(models);
  vi.mocked(h.context.modelRegistry.find).mockImplementation((provider, id) =>
    models.find((item) => item.provider === provider && item.id === id));
  const setSize = (width: number, height: number) => { Object.assign(terminal, { columns: width, rows: height }); };
  setSize(columns, rows);

  const captures: string[] = [];
  function screen() {
    tui.renderNow();
    if (tui.mode !== "fullscreen") throw new Error("Expected Pi fullscreen renderer");
    return tui.getScreenLines();
  }
  const plainScreen = () => screen().map(strip).join("\n");
  const waitFor = (text: string | RegExp) => vi.waitFor(() => {
    const output = plainScreen();
    if (typeof text === "string") expect(output).toContain(text);
    else expect(output).toMatch(text);
  });
  const press = (...sequence: string[]) => { sequence.forEach(input); tui.renderNow(); };
  function frame(label: string, capture = false) {
    const lines = screen();
    const plain = lines.map(strip);
    const top = plain.findIndex((line) => /╭─+╮/.test(line));
    expect(top, label).toBeGreaterThanOrEqual(0);
    const edge = /╭─+╮/.exec(plain[top]!)!;
    const x = visibleWidth(plain[top]!.slice(0, edge.index));
    const width = visibleWidth(edge[0]);
    const bottomEdge = `╰${"─".repeat(width - 2)}╯`;
    const bottom = lines.findIndex((line, i) => i > top && strip(sliceByColumn(line, x, width)) === bottomEdge);
    expect(bottom, label).toBeGreaterThan(top);
    const height = bottom - top + 1;
    expect(lines.length, label).toBeLessThanOrEqual(terminal.rows);
    expect(lines.every((line) => visibleWidth(line) <= terminal.columns), label).toBe(true);
    expect(lines.slice(top + 1, bottom).every((line) => {
      const inside = strip(sliceByColumn(line, x, width));
      return inside.startsWith("│") && inside.endsWith("│") && visibleWidth(inside) === width;
    }), label).toBe(true);
    expect(tui.getFocusedComponent(), label).not.toBe(hostEditor);
    if (capturePath && capture) {
      captures.push(`## ${label}\n\n\`\`\`text\n${plain.map((line) => line.trimEnd()).join("\n").trimEnd()}\n\`\`\``);
    }
    return { x, y: top, width, height };
  }
  function stable(actual: ReturnType<typeof frame>, expected: ReturnType<typeof frame>) {
    if (!capturePath) expect.soft(actual).toEqual(expected);
  }

  h.setEditorText("");
  const workspace = h.command("", h.context);
  await waitFor(/No (?:current )?prompts(?: yet)?/i);
  const workspaceFrame = frame("Empty Prompts", true);
  const width = workspaceOverlayWidth(columns), height = workspaceHeight(rows);
  expect(workspaceFrame).toEqual({ x: Math.floor((columns - width) / 2), y: Math.floor((rows - height) / 2), width, height });
  press(keys.right);
  await waitFor("Project instructions");
  stable(frame("Settings", true), workspaceFrame);
  const readSettings = () => readFile(join(h.agentDir, "prompt-refine.json"), "utf8");
  const originalSettings = await readSettings();
  press(" ");
  await waitFor("Unsaved settings changes");
  expect(screen().join("\n")).toContain(theme.getFgAnsi("warning"));
  expect(await readSettings()).toBe(originalSettings);
  press(keys.save);
  await waitFor("Settings saved");
  const savedSettings = await readSettings();
  const config = JSON.parse(savedSettings);
  expect(config.projectContext).toMatchObject({ instructionsEnabled: true, instructionsOnFollowUp: false });
  press(keys.left, keys.right, keys.left, "p");
  await waitFor("Cache checks");
  stable(frame("Preferences Library", true), workspaceFrame);
  const libraryDivider = () => {
    const row = plainScreen().split("\n").find((line) => /│.*│.*│/.test(line));
    if (!row) return undefined;
    return visibleWidth(row.slice(0, row.indexOf("│", row.indexOf("│") + 1)));
  };
  const split = libraryDivider();
  if (columns >= 120) expect(split).toBeDefined();
  press(keys.down);
  stable(frame("Library focus moved"), workspaceFrame);
  expect(libraryDivider()).toBe(split);
  press("/", ..."Cache", keys.enter);
  await waitFor("Cache checks");
  press(keys.enter, keys.end);
  await waitFor(instructionTail);
  stable(frame("Long Preference instructions"), workspaceFrame);
  press(keys.esc, keys.right);
  await waitFor("Inherit");
  stable(frame("Preferences Defaults", true), workspaceFrame);
  expect(plainScreen()).toMatch(/Inherit\s+On/);
  press(keys.left, keys.esc, "n");
  await waitFor("Edit original prompt");
  press("Temporary draft 中文");
  await waitFor("Temporary draft 中文");
  stable(frame("Prompt Editor"), workspaceFrame);
  press(keys.esc);
  await waitFor(/No (?:current )?prompts(?: yet)?/i);
  press(keys.esc);
  await workspace;
  expect(h.complete).not.toHaveBeenCalled();
  expect(h.getEditor()).toBe("");
  expect(tui.getFocusedComponent()).toBe(hostEditor);

  h.setEditorText(draft);
  const choices = shortcut(h, "ctrl+\\")(h.context);
  await waitFor("› [ ] Domain Terminology");
  const compactDraft = frame("Quick draft", true);
  const rowWidth = (label: string, action: string) => {
    const row = screen().map(strip).find(line => line.includes(label) && line.includes(action))!;
    return visibleWidth(row.slice(row.indexOf(label), row.indexOf(action) + action.length));
  };
  const skillWidth = rowWidth("Skill", "s Select");
  expect(skillWidth).toBe(rowWidth("Requirements", "r Saved"));
  expect(skillWidth).toBeLessThanOrEqual(READING_WIDTH);
  if (columns >= 160) expect(skillWidth).toBe(READING_WIDTH);
  press(keys.down, " ");
  await waitFor("› [x] Review Points");
  stable(frame("Quick draft with a selected note"), compactDraft);
  press("r");
  await waitFor("[x] Cache checks");
  const saved = frame("Quick saved requirements");
  expect(saved.width).toBe(compactDraft.width);
  expect(saved.x).toBe(compactDraft.x);
  press("/", ..."Cache", keys.enter);
  await waitFor("Cache checks");
  stable(frame("Quick saved requirements filtered"), saved);
  press(keys.esc);
  await waitFor("› [x] Review Points");
  stable(frame("Returned Quick draft"), compactDraft);
  press(keys.esc);
  await choices;
  expect(h.complete).not.toHaveBeenCalled();
  expect(h.getEditor()).toBe(draft);

  const completion = deferred<ReturnType<typeof refinement>>();
  h.complete.mockReturnValueOnce(completion.promise);
  const quick = shortcut(h, "ctrl+\\")(h.context);
  await waitFor("› [x] Review Points");
  const editorRow = () => screen().findIndex((line) => strip(line).includes(draft));
  const dock = editorRow();
  press(keys.enter);
  await waitFor("Refining");
  const refining = frame("Refining", true);
  expect(dock).toBeGreaterThan(refining.y + refining.height - 1);
  expect(editorRow()).toBe(dock);
  expect(refining.height).toBe(compactDraft.height);
  expect(refining.width).toBe(compactDraft.width);
  expect(refining.x).toBe(compactDraft.x);
  expect(plainScreen()).toContain("Underlying Pi conversation");
  completion.resolve(refinement(longPrompt));
  await waitFor("Compare the cache paths");
  const ready = frame("Ready", true);
  expect(ready.height).toBe(quickPanelHeight(rows));
  expect(ready.width).toBe(refining.width);
  expect(editorRow()).toBeGreaterThan(ready.y + ready.height - 1);
  expect(plainScreen()).not.toContain("Report the last observation.");
  press("v", keys.end);
  await waitFor("Report the last observation.");
  frame("Expanded result at End");
  press(keys.down);
  expect(plainScreen()).toContain("Report the last observation.");
  const [otherColumns, otherRows] = columns === 80 ? sizes[4] : sizes[0];
  setSize(otherColumns, otherRows);
  frame("Expanded after resize");
  setSize(columns, rows);
  press(keys.home, "v", "m");
  await waitFor("Run original with another model");
  frame("Model picker", true);
  press(..."context");
  await waitFor("Context model 中文");
  frame("Model picker with long ID");
  press("\x1b[Z"); // Pi's thinking-level binding.
  await waitFor(/Thinking(?: level)?:/);
  press(keys.esc);
  await waitFor("Compare the cache paths");
  expect(await readSettings()).toBe(savedSettings);
  press("f");
  await waitFor("Additional requirements");
  stable(frame("Revise"), ready);
  press("Cancel this edit", keys.esc);
  expect(h.complete).toHaveBeenCalledTimes(1);
  press("f", "Try a synthetic failure");
  h.complete.mockResolvedValueOnce(refinement(""));
  press(keys.save);
  await waitFor("Failed");
  frame("Failed revision");
  expect(screen().join("\n")).toContain(theme.getFgAnsi("error"));
  press(keys.left);
  await waitFor("Compare the cache paths");
  press("f", "Focus only on cache hits");
  h.complete.mockResolvedValueOnce(refinement(revised));
  press(keys.save);
  await waitFor(revised);
  stable(frame("Short revised result"), ready);
  expect(h.complete).toHaveBeenCalledTimes(3);
  expect(h.editorWrites).toEqual([]);
  press("a");
  await quick;
  expect(h.editorWrites).toEqual([revised]);
  expect(h.getEditor()).toBe(revised);
  expect(h.sent).toEqual([]);
  expect(tui.getFocusedComponent()).toBe(hostEditor);

  const populated = h.command("", h.context);
  await waitFor(/fake-chat|cache behavior/);
  stable(frame("Populated Prompts"), workspaceFrame);
  press(keys.esc);
  await populated;
  expect(h.complete).toHaveBeenCalledTimes(3);

  if (capturePath) {
    await writeFile(capturePath, `# Pi renderer output · ${columns}×${rows} · ${themeName}\n\n${captures.join("\n\n")}\n`);
  }
}

describe.each(themes)("panel design · %s", (name) => {
  it.skipIf(!!capturePath).each(sizes)("keeps the quick and workspace flows usable at %i×%i", (columns, rows) =>
    exercisePanels(name, columns, rows));
});

// The historical baseline is expected to violate the new stability assertions.
it.runIf(!!capturePath)("captures dark Pi renderer output at 100×30", () => exercisePanels("dark", ...sizes[1], capturePath));
