import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CURSOR_MARKER, stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { expect, it, vi } from "vitest";
import { extensionHarnessEnvironment, openQuickRun, refinement, shortcut, type Harness } from "../support/extension-harness.js";

const { makeHarness } = extensionHarnessEnvironment();
type Command = ReturnType<ExtensionAPI["getCommands"]>[number];
const enter = "\r", esc = "\x1b", tab = "\t", clear = "\x18", nextPage = "\x1b[6~", end = "\x1b[F";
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
  await vi.waitFor(() => expect(frame(h)).toContain("1 matching skill"));
  h.panelInput(enter);
  expect(frame(h)).not.toContain("Skill Picker");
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
  expect(frame(h)).toContain("s Skill  None selected");
  h.panelInput("p");
  await vi.waitFor(() => expect(frame(h)).toContain("Domain Terminology"));
  h.panelInput("/"); h.panelInput("Domain Terminology"); h.panelInput(enter); h.panelInput(" ");
  expect(frame(h)).toContain("[x] Domain Terminology");
  await pick(h, "verify-results");
  expect(frame(h)).toContain("[x] Domain Terminology");
  expect(frame(h)).toContain("s Skill  verify-results");
  expect(h.complete).not.toHaveBeenCalled();
  await expect(readFile(usageFile(h))).rejects.toMatchObject({ code: "ENOENT" });
  h.panelInput(enter);
  await vi.waitFor(() => expect(frame(h)).toContain("Refined body 第一行"));
  expect(frame(h)).toContain("s Skill  verify-results");
  expect(frame(h)).not.toContain("Tail of full result.");
  h.complete.mockResolvedValueOnce(refinement("Distinct revised candidate"));
  h.panelInput("f"); h.panelInput("Clarify the second line"); h.panelInput("\x13");
  await vi.waitFor(() => expect(frame(h)).toContain("Distinct revised candidate"));
  expect(h.complete).toHaveBeenCalledTimes(2);
  expect(frame(h)).toContain("s Skill  verify-results");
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
  expect(h.complete).toHaveBeenCalledTimes(2);
  await expect(readFile(usageFile(h))).rejects.toMatchObject({ code: "ENOENT" });
  h.panelInput("a"); await view;
  expect(h.editorWrites).toEqual([`/skill:review-later ${prompt}${withNote ? `\n\n${note}` : ""}\n\n@"files/原图.png"`]);
  expect(h.sent).toEqual([]);
  expect(h.sendUserMessage).not.toHaveBeenCalled();
  await expectCounts(h, [1]);
  const reopened = open(h);
  expect(frame(h)).toContain("s Skill  review-later");
  h.panelInput("s"); await vi.waitFor(() => expect(frame(h)).toMatch(/›✓\s+review-later/));
  h.panelInput(clear);
  expect(frame(h)).toContain("s Skill  None selected");
  h.panelInput(esc); await reopened;
  await shortcut(h, "alt+z")(h.context);
  expect(h.getEditor()).toBe(draft);
  h.setEditorText("An independent draft");
  const independent = open(h);
  expect(frame(h)).toContain("s Skill  None selected");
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
  h.panelInput(enter); expect(frame(h)).toContain("Skill Picker");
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
  expect(frame(h)).toMatch(/Skill Preview[\s\S]*no longer available/);
  h.panelInput(esc); frame(h); h.panelInput(enter);
  expect(frame(h)).toContain("no longer available");
  h.panelInput(esc); frame(h); h.panelInput("a");
  expect(h.notifications.at(-1)).toContain("no longer available");
  expect(h.editorWrites).toEqual([]);
  h.panelInput("s"); await vi.waitFor(() => expect(frame(h)).toContain("No native skill commands"));
  h.panelInput(clear); expect(frame(h)).toContain("None selected");
  h.panelInput("a"); await view;
  expect(h.editorWrites).toEqual(["Refined prompt"]);
  await expect(readFile(usageFile(h))).rejects.toMatchObject({ code: "ENOENT" });
});

it.each(["dark", "light"] as const)("keeps query, focus and viewport through literal long preview and resize (%s)", async theme => {
  const commands: Command[] = [];
  const h = await makeHarness({ widgetHost: true, renderer: { mode: "fullscreen", theme }, skillCommands: () => commands });
  commands.push(...await Promise.all(Array.from({ length: 63 }, (_, i) => addSkill(h, `verify-${String(i).padStart(2, "0")}`,
    `核对本地结果 ${i} ` + "超长说明文本👩‍💻 ".repeat(45), `## Literal Markdown ${i}\n\n\`\`\`js\n  runNothing()\n\`\`\`\n${"正文内容 é.\n".repeat(55)}End of skill ${i}.`, i % 2 ? "user" : "project"))));
  const { terminal, tui, input } = h.renderer!;
  const rows = () => h.widgetLines(terminal.columns);
  const screen = () => plain(rows());
  h.setEditorText("Draft task");
  const view = open(h);
  input("s"); input("核对");
  await vi.waitFor(() => expect(screen()).toContain("63 matching skills"));
  expect(rows().some(row => row.includes(CURSOR_MARKER))).toBe(true);
  input(nextPage); input(nextPage);
  const list = screen(), height = rows().length;
  const target = Number(/›\s+verify-(\d+)/.exec(list)?.[1]);
  expect(target).toBeGreaterThan(0);
  expect(list).toMatch(/User|Project/);
  input(tab); await vi.waitFor(() => expect(screen()).toMatch(/Skill Preview[\s\S]*---[\s\S]*name:/));
  input(nextPage);
  expect(screen()).toContain(`## Literal Markdown ${target}`);
  expect(screen()).toContain("  runNothing()");
  expect(rows()).toHaveLength(height);
  expect(rows().some(row => row.includes(CURSOR_MARKER))).toBe(false);
  input(end); expect(screen()).toContain(`End of skill ${target}.`);
  input(esc); expect(screen()).toBe(list);
  Object.assign(terminal, { rows: 18, columns: 42 }); tui.renderNow();
  expect(screen()).toMatch(new RegExp(`›\\s+verify-${String(target).padStart(2, "0")}`));
  for (const row of rows()) expect(visibleWidth(row)).toBeLessThanOrEqual(42);
  input("xyz"); expect(screen()).toContain("No matching skills.");
  input(esc); expect(screen()).toContain("None selected");
  input(esc); await view;
  expect(h.complete).not.toHaveBeenCalled();
  expect(h.editorWrites).toEqual([]);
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
  expect(frame(h)).toContain("s Skill  None selected");
  h.panelInput(esc); await view;
  expect(h.complete).toHaveBeenCalledOnce();
  expect(h.editorWrites).toEqual([]);
});
