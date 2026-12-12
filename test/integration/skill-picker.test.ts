import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { expect, it, vi } from "vitest";
import { extensionHarnessEnvironment, openQuickRun, refinement, shortcut, type Harness } from "../support/extension-harness.js";
import { getThemeByName } from "../support/pi-theme.js";

const { makeHarness } = extensionHarnessEnvironment();
type Command = ReturnType<ExtensionAPI["getCommands"]>[number];
const enter = "\r", esc = "\x1b", tab = "\t", clear = "\x18", nextPage = "\x1b[6~", end = "\x1b[F", apply = "\x13";
const open = (h: Harness) => shortcut(h, "ctrl+\\")(h.context);
const plain = (lines: string[]) => lines.map(stripTerminalSequences).join("\n");
const frame = (h: Harness) => plain(h.panelLines(100));
const usageFile = (h: Harness) => join(h.agentDir, "prompt-refine-skill-usage.json");
const expectCounts = (h: Harness, counts: number[]) => vi.waitFor(async () => {
  const data = JSON.parse(await readFile(usageFile(h), "utf8"));
  expect(Object.values(data.counts).sort()).toEqual(counts);
});
async function addSkill(h: Harness, name: string, description: string, body = "Original SKILL.md body", scope: Command["sourceInfo"]["scope"] = "user"): Promise<Command> {
  const path = join(h.agentDir, `${name}.md`);
  await writeFile(path, `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`);
  return { name: `skill:${name}`, source: "skill", description, sourceInfo: { path, scope, origin: "top-level", source: "local" } };
}
async function pick(h: Harness, query: string) {
  h.panelInput("s"); h.panelInput(query);
  await vi.waitFor(() => expect(frame(h)).toContain("1 match"));
  h.panelInput(enter);
  expect(frame(h)).not.toContain("Skill picker");
}

it.each([false, true])("keeps selection out of rewrite/revise and accepts the full result (note=%s)", async withNote => {
  const commands: Command[] = [];
  const h = await makeHarness({ skillCommands: () => commands });
  commands.push(await addSkill(h, "verify-results", "Validate the completed work", "ONLY IN SKILL BODY"),
    await addSkill(h, "review-later", "Review a draft", "OTHER SKILL BODY", "project"));
  const draft = 'Draft task with attachment @"files/原图.png"';
  const note = "Complete note 中文\n" + "More explanation.\n".repeat(28) + "Tail of note.";
  const prompt = "Refined body 第一行\n" + "  Middle line.\n".repeat(40) + "Tail of full result.";
  const output = refinement(prompt);
  output.content[0]!.text = JSON.stringify({ prompt, additional: [{ id: "r1", text: note }] });
  h.complete.mockResolvedValue(output);
  h.setEditorText(draft); h.holdPanel();
  const view = open(h);
  expect(frame(h)).toMatch(/Skill +None(?: selected)?/);
  await vi.waitFor(() => expect(frame(h)).toContain("Domain Terminology"));
  h.panelInput("/"); h.panelInput("Domain Terminology"); h.panelInput(enter); h.panelInput(" ");
  expect(frame(h)).toContain("[x] Domain Terminology");
  await pick(h, "verify-results");
  expect(frame(h)).toContain("[x] Domain Terminology");
  expect(frame(h)).toMatch(/Skill +verify-results/);
  expect(h.complete).not.toHaveBeenCalled();
  await expect(readFile(usageFile(h))).rejects.toMatchObject({ code: "ENOENT" });
  h.panelInput(enter);
  await vi.waitFor(() => expect(frame(h)).toContain("Refined body 第一行"));
  expect(frame(h)).toMatch(/Skill +verify-results/);
  expect(frame(h)).not.toContain("Tail of full result.");
  h.complete.mockResolvedValueOnce(refinement("Distinct revised candidate"));
  h.panelInput("f"); h.panelInput("Clarify the second line"); h.panelInput("\x13");
  await vi.waitFor(() => expect(frame(h)).toContain("Distinct revised candidate"));
  expect(h.complete).toHaveBeenCalledTimes(2);
  expect(frame(h)).toMatch(/Skill +verify-results/);
  h.panelInput("\x1b[D");
  expect(frame(h)).toContain("Refined body 第一行");
  for (const [, input] of h.complete.mock.calls) {
    expect(JSON.stringify(input)).not.toMatch(/verify-results|review-later|ONLY IN SKILL BODY|OTHER SKILL BODY|\/skill:/);
  }
  await pick(h, "review-later");
  expect(frame(h)).toContain("s Skill  review-later");
  if (withNote) { h.panelInput("1"); expect(frame(h)).toContain("Complete note 中文"); }
  h.panelInput("s"); await vi.waitFor(() => expect(frame(h)).toContain("Ctrl+X Clear skill"));
  h.panelInput("verify-results"); h.panelInput(esc);
  expect(frame(h)).toContain("s Skill  review-later");
  if (withNote) expect(frame(h)).toContain("Complete note 中文");
  expect(frame(h)).toContain(withNote ? "a Accept + skill + note" : "a Accept + skill");
  expect(h.complete).toHaveBeenCalledTimes(2);
  await expect(readFile(usageFile(h))).rejects.toMatchObject({ code: "ENOENT" });
  h.panelInput("a"); await view;
  expect(h.editorWrites).toEqual([`/skill:review-later ${prompt}${withNote ? `\n\n${note}` : ""}\n\n@"files/原图.png"`]);
  expect(h.sent).toEqual([]);
  expect(h.sendUserMessage).not.toHaveBeenCalled();
  await expectCounts(h, [1]);
  const reopened = open(h);
  expect(frame(h)).toContain("In editor");
  expect(frame(h)).toContain("s Skill  review-later");
  h.panelInput("s"); await vi.waitFor(() => expect(frame(h)).toMatch(/›✓\s+review-later/));
  h.panelInput(clear);
  expect(frame(h)).not.toContain("None selected");
  expect(frame(h)).toContain("s Skill");
  h.panelInput(esc); await reopened;
  await shortcut(h, "alt+z")(h.context);
  expect(h.getEditor()).toBe(draft);
  h.setEditorText("An independent draft");
  const independent = open(h);
  expect(frame(h)).toMatch(/Skill +None/);
  h.panelInput(esc); await independent;
  await expectCounts(h, [1]);
});

it("doesn't overwrite the editor on stale selection, cancellation, or slash conflicts", async () => {
  const commands: Command[] = [];
  const h = await makeHarness({ skillCommands: () => commands });
  h.holdPanel(); h.setEditorText("Draft task");
  const view = openQuickRun(h);
  await vi.waitFor(() => expect(frame(h)).toContain("Ready"));
  h.panelInput("s");
  await vi.waitFor(() => expect(frame(h)).toContain("No native skill commands"));
  h.panelInput(enter); expect(frame(h)).toContain("Skill picker");
  h.panelInput(esc);
  commands.push(await addSkill(h, "verify", "Verify results"));
  await pick(h, "verify");
  h.setEditorText("/skill:already-here another task");
  frame(h); h.panelInput("a");
  expect(frame(h)).toContain("Replace editor?");
  h.panelInput(esc); expect(h.editorWrites).toEqual([]);
  frame(h); h.panelInput("a"); frame(h); h.panelInput("y");
  expect(h.notifications.at(-1)).toContain("a leading slash command");
  h.setEditorText("Draft task");
  h.panelInput("s"); await vi.waitFor(() => expect(frame(h)).toContain("Verify results"));
  await rm(commands[0]!.sourceInfo.path);
  h.panelInput(tab);
  expect(frame(h)).toMatch(/Skill preview[\s\S]*no longer available/);
  h.panelInput(esc); frame(h); h.panelInput(enter);
  expect(frame(h)).toContain("no longer available");
  h.panelInput(esc); frame(h); h.panelInput("a");
  expect(h.notifications.at(-1)).toContain("no longer available");
  expect(h.editorWrites).toEqual([]);
  h.panelInput("s"); await vi.waitFor(() => expect(frame(h)).toContain("No native skill commands"));
  h.panelInput(clear); expect(frame(h)).not.toContain("None selected");
  expect(frame(h)).toContain("s Skill");
  h.panelInput("a"); await view;
  expect(h.editorWrites).toEqual(["Refined prompt"]);
  await expect(readFile(usageFile(h))).rejects.toMatchObject({ code: "ENOENT" });
});

it.each([[5, "dark"], [70, "light"], [200, "dark"], [200, "light"]] as const)(
  "keeps a dense, stable viewport for %i skills (%s)", async (size, theme) => {
    const commands: Command[] = [];
    const h = await makeHarness({ widgetHost: true, renderer: { mode: "fullscreen", theme }, skillCommands: () => commands });
    const id = (i: number) => String(i).padStart(3, "0");
    const longName = `verify-002-${"混排名称".repeat(6)}-distinct`;
    const longDescription = "Read the original evidence before checking each reported finding. 核对验收依据及每项结论。 ".repeat(5).trim();
    commands.push(...await Promise.all(Array.from({ length: size }, (_, i) => addSkill(h, i === 2 ? longName : `verify-${id(i)}`,
      `核对 ${id(i)} · ${i === 1 ? "Short description." : longDescription}`,
      `## Literal Markdown ${i}\n\n\`\`\`js\n  runNothing()\n\`\`\`\n${"正文内容 é.\n".repeat(55)}End of skill ${i}.`, i % 2 ? "project" : "user"))));
    commands[0]!.sourceInfo.origin = "package";
    const { terminal, tui, input } = h.renderer!;
    const sizeTo = (columns: number, rows: number) => { Object.assign(terminal, { columns, rows }); tui.renderNow(); };
    sizeTo(120, 40);
    const rows = () => h.widgetLines(terminal.columns);
    const screen = () => plain(rows());
    const listRows = () => rows().filter(line => /^│ {2}[› ][✓ ] verify-\d{3}/.test(stripTerminalSequences(line)));
    const detailIndex = () => rows().findIndex(line => /^│ {2}│ verify-/.test(stripTerminalSequences(line)));
    const focusedId = () => Number(/›\s+verify-(\d+)/.exec(screen())?.[1]);
    h.setEditorText("Draft task");
    const view = open(h);
    input("s");
    await vi.waitFor(() => expect(screen()).toContain(size === 5 ? "5 skills" : `1–7 / ${size}`));
    expect(rows().some(row => row.includes(CURSOR_MARKER))).toBe(true);
    expect(rows().find(row => row.includes("Enter Select"))).toContain(getThemeByName(theme)!.getFgAnsi("accent"));
    expect(listRows()).toHaveLength(Math.min(size, 7));
    const [first, second, third] = listRows().map(stripTerminalSequences);
    expect(first).toMatch(/verify-000\s+核对 000.*User pkg\s+│$/);
    expect(second).toMatch(/verify-001\s+核对 001.*Project\s+│$/);
    expect(third).toMatch(/verify-002.*….*distinct/);
    expect(visibleWidth(first!.split("核对")[0]!)).toBe(visibleWidth(second!.split("核对")[0]!));
    expect(visibleWidth(first!.split("User pkg")[0]! + "User pkg")).toBe(visibleWidth(second!.split("Project")[0]! + "Project"));
    expect(listRows()[0]).toContain(getThemeByName(theme)!.getBgAnsi("selectedBg") + getThemeByName(theme)!.fg("accent", "›"));
    const detail = detailIndex(), height = rows().length;
    expect(detail).toBeGreaterThan(0);
    expect(stripTerminalSequences(rows()[detail + 2]!)).toMatch(/│ {2}│ \S/);
    input("\x1b[B");
    expect(focusedId()).toBe(1);
    expect(detailIndex()).toBe(detail);
    expect(stripTerminalSequences(rows()[detail + 1]!)).toContain("Short description.");
    expect(stripTerminalSequences(rows()[detail + 2]!)).toMatch(/^│ {2}│ +│$/);
    expect(rows()).toHaveLength(height);

    input("核对");
    expect(screen()).toContain(size === 5 ? "5 matches" : `1–7 / ${size}`);
    input(nextPage); input(nextPage);
    const list = screen();
    const target = focusedId();
    expect(target).toBe(Math.min(size - 1, 14));
    expect(detailIndex()).toBe(detail);
    input(tab); await vi.waitFor(() => expect(screen()).toMatch(/Skill preview[\s\S]*---[\s\S]*name:/));
    if (!screen().includes(`## Literal Markdown ${target}`)) input(nextPage);
    expect(screen()).toContain(`## Literal Markdown ${target}`);
    if (!screen().includes("  runNothing()")) input(nextPage);
    expect(screen()).toContain("  runNothing()");
    expect(rows()).toHaveLength(height);
    expect(rows().some(row => row.includes(CURSOR_MARKER))).toBe(false);
    input(end); expect(screen()).toContain(`End of skill ${target}.`);
    input(esc); expect(screen()).toBe(list);

    sizeTo(48, 18);
    expect(focusedId()).toBe(target);
    expect(listRows()).toHaveLength(2);
    expect(detailIndex()).toBe(-1);
    expect(screen()).not.toMatch(/核对 \d{3} ·/);
    for (const row of rows()) expect(visibleWidth(row)).toBeLessThanOrEqual(48);
    sizeTo(42, 10);
    expect(rows()).toHaveLength(3);
    expect(focusedId()).toBe(target);
    expect(screen()).toMatch(/Search:[\s\S]*↵ Select.*Esc Back/);
    input("xyz"); expect(screen()).toContain("No matching skills.");
    expect(screen()).not.toContain("Select");
    input("\x15"); input("verify-002");
    expect(screen()).toContain("1 match");
    const narrow = screen().split("\n").find(line => /›\s+verify-002/.test(line));
    expect(narrow).toMatch(/›\s+verify-002-.+….*distinct/);
    expect(narrow).not.toContain("User");
    for (const narrowWidth of [32, 24]) {
      sizeTo(narrowWidth, 10);
      expect(screen()).toContain("Esc");
      expect(rows().every(r => visibleWidth(r) <= narrowWidth)).toBe(true);
    }
    sizeTo(100, 30);
    input(esc); expect(screen()).toMatch(/Skill +None/);
    input(esc); await view;
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.editorWrites).toEqual([]);
  });

it("accepts the real command when the highlighted name was clipped", async () => {
  const commands: Command[] = [];
  const h = await makeHarness({ skillCommands: () => commands });
  const name = `verify-${"复核方案".repeat(9)}-final-check`;
  commands.push(await addSkill(h, name, "Check the original evidence"));
  h.holdPanel(); h.setEditorText("Draft task");
  const view = openQuickRun(h);
  await vi.waitFor(() => expect(frame(h)).toContain("Ready"));
  h.panelInput("s");
  await vi.waitFor(() => expect(plain(h.panelLines(42))).toMatch(/›\s+verify-.*….*nal-check/));
  h.panelInput(enter);
  expect(frame(h)).toContain("Ready");
  h.panelInput("a"); await view;
  expect(h.editorWrites).toEqual([`/skill:${name} Refined prompt`]);
  expect(h.complete).toHaveBeenCalledOnce();
  expect(h.sendUserMessage).not.toHaveBeenCalled();
});

it.each(["", " \t", 'Check @src/index.ts and @"files/原图.png"\n/tmp/pasted.txt'])(
  "applies the native command only after confirmation, without requiring a model (draft=%j)", async draft => {
    const commands: Command[] = [];
    const h = await makeHarness({ configureModel: false, noAvailableModels: true, skillCommands: () => commands });
    commands.push(await addSkill(h, "verify", "Check the original evidence"));
    h.holdPanel(); h.setEditorText(draft);
    const view = open(h);
    h.panelInput("s");
    await vi.waitFor(() => expect(frame(h)).toContain("Ctrl+S Apply"));
    h.panelInput("ver"); h.panelInput(tab);
    await vi.waitFor(() => expect(frame(h)).toContain("Original SKILL.md body"));
    expect(h.editorWrites).toEqual([]);
    h.panelInput(esc); frame(h); h.panelInput(apply);
    const confirm = plain(h.panelLines(36));
    expect(confirm).toContain("Apply skill to editor?");
    expect(confirm).toContain("/skill:verify");
    expect(confirm).toContain("y Apply");
    h.panelInput(enter);
    expect(h.editorWrites).toEqual([]);
    h.panelInput(esc);
    expect(frame(h)).toMatch(/Search:[^\n]*ver/);
    await expect(readFile(usageFile(h))).rejects.toMatchObject({ code: "ENOENT" });
    h.panelInput(apply); frame(h); h.panelInput("y"); await view;
    expect(h.editorWrites).toEqual([draft.trim() ? `/skill:verify ${draft}` : "/skill:verify"]);
    expect(h.complete).not.toHaveBeenCalled();
    expect(h.sendUserMessage).not.toHaveBeenCalled();
    expect(h.sent).toEqual([]);
    await expectCounts(h, [1]);
  });

it.each(["slash conflict", "editor change", "missing file", "shadowed command"] as const)(
  "rechecks %s when confirming Direct Skill", async condition => {
    const commands: Command[] = [];
    const h = await makeHarness({ skillCommands: () => commands });
    commands.push(await addSkill(h, "verify", "Verify results"));
    h.holdPanel();
    h.setEditorText(condition === "slash conflict" ? "  /model other" : "Original draft");
    const view = open(h);
    h.panelInput("s");
    await vi.waitFor(() => expect(frame(h)).toContain("Ctrl+S Apply"));
    h.panelInput(apply);
    expect(frame(h)).toContain("y Apply");
    if (condition === "editor change") h.setEditorText("New draft");
    else if (condition === "missing file") await rm(commands[0]!.sourceInfo.path);
    else if (condition === "shadowed command") commands.push({ ...commands[0]!, source: "extension" });
    h.panelInput("y");
    expect(frame(h)).toContain(condition === "slash conflict" ? "leading slash command" : condition === "editor change"
      ? "editor or conversation changed" : "no longer available");
    expect(h.editorWrites).toEqual([]);
    expect(h.complete).not.toHaveBeenCalled();
    h.panelInput(esc); h.panelInput(esc); await view;
    await expect(readFile(usageFile(h))).rejects.toMatchObject({ code: "ENOENT" });
  });

it("carries a skill from Quick Empty to Accept, or applies directly from Preview without using the result", async () => {
  const commands: Command[] = [];
  const h = await makeHarness({ skillCommands: () => commands });
  commands.push(await addSkill(h, "verify", "Verify results"));
  h.holdPanel(); h.setEditorText("");
  let view = open(h);
  await pick(h, "verify");
  h.panelInput(esc); await view;
  h.setEditorText("Original draft");
  view = open(h);
  expect(frame(h)).toMatch(/Skill +verify/);
  h.panelInput(enter);
  await vi.waitFor(() => expect(frame(h)).toContain("s Skill  verify"));
  expect(JSON.stringify(h.complete.mock.calls)).not.toContain("/skill:verify");
  h.panelInput("a"); await view;
  expect(h.editorWrites).toEqual(["/skill:verify Refined prompt"]);

  h.setEditorText("Original draft");
  view = open(h);
  expect(frame(h)).toContain("Refined prompt");
  h.panelInput("s");
  await vi.waitFor(() => expect(frame(h)).toContain("Ctrl+S Apply"));
  h.panelInput(apply); frame(h); h.panelInput("y"); await view;
  expect(h.editorWrites).toEqual(["/skill:verify Refined prompt", "/skill:verify Original draft"]);
  expect(h.complete).toHaveBeenCalledOnce();
  expect(h.sendUserMessage).not.toHaveBeenCalled();
  await expectCounts(h, [2]);
});

it("discards a picker and its draft choice on a session transition", async () => {
  const commands: Command[] = [];
  const h = await makeHarness({ skillCommands: () => commands });
  commands.push(await addSkill(h, "verify", "Verify results"));
  h.setEditorText("Draft"); h.holdPanel();
  let view = openQuickRun(h);
  await vi.waitFor(() => expect(frame(h)).toContain("Ready"));
  await pick(h, "verify");
  h.panelInput("s");
  await h.handlers.get("session_before_switch")![0]!({}, h.context);
  await view;
  await h.reload("resume");
  view = open(h);
  expect(frame(h)).toMatch(/Skill +None(?: selected)?/);
  h.panelInput(esc); await view;
  expect(h.complete).toHaveBeenCalledOnce();
  expect(h.editorWrites).toEqual([]);
});

it("shows the editor prefix through a short draft, comparison and reference before accepting", async () => {
  const commands: Command[] = [];
  const h = await makeHarness({ skillCommands: () => commands, widgetHost: true,
    renderer: { mode: "fullscreen", theme: "light" } });
  commands.push(await addSkill(h, "verify", "Verify results"));
  const { terminal, tui, input } = h.renderer!;
  const resize = (columns: number, rows: number) => { Object.assign(terminal, { columns, rows }); tui.renderNow(); };
  if (tui.mode !== "fullscreen") throw new Error("Expected fullscreen renderer");
  const screen = () => { tui.renderNow(); return plain([...tui.getScreenLines()]); };
  h.setEditorText("Test draft");
  const view = open(h);
  input("s");
  await vi.waitFor(() => expect(screen()).toContain("›  verify"));
  input(enter);
  resize(48, 18);
  expect(screen()).toMatch(/Skill +verify/);
  expect(screen()).not.toMatch(/Requirements +None/);
  resize(44, 10);
  expect(screen()).toMatch(/s Skill +verify +Fake Chat · off/);
  resize(48, 18);
  input(enter);
  await vi.waitFor(() => expect(screen()).toContain("a Accept + skill"));
  resize(100, 30);
  input("f"); input("Revise this"); input(apply);
  await vi.waitFor(() => expect(screen()).toContain("Run 2/2 → · Revised"));
  input("w");
  expect(screen()).toMatch(/Skill +verify[\s\S]*a Accept \+ skill/);
  input(enter); input("c");
  expect(screen()).toMatch(/Skill +verify[\s\S]*a Accept #2 \+ skill/);
  input(tab);
  expect(screen()).toContain("a Accept #1 + skill");
  input(esc); input("o");
  expect(screen()).toMatch(/› Reference[\s\S]*a Accept result \+ skill/);
  input("a"); await view;
  expect(h.editorWrites).toEqual(["/skill:verify Refined prompt"]);
  expect(h.notifications.at(-1)).toMatch(/Result in editor, not sent\. .* to undo/);
  expect(h.sent).toEqual([]);
});
