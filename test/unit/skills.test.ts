import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, it } from "vitest";
import { createSkillSelections, discoverSkills, prepareSkillWrite, rankSkills, readSkill } from "../../src/app/skills.js";

type Command = ReturnType<ExtensionAPI["getCommands"]>[number];
const cmd = (name: string, description = "", origin: Command["sourceInfo"]["origin"] = "top-level"): Command => ({
  name: `skill:${name}`, description, source: "skill", sourceInfo: { path: `/local/${name}/SKILL.md`, source: "local", origin, scope: "project" },
});
const folders: string[] = [];
const temp = async () => { const dir = await mkdtemp(join(tmpdir(), "refine-skill-test-")); folders.push(dir); return dir; };
afterEach(async () => { await Promise.all(folders.splice(0).map(dir => rm(dir, { force: true, recursive: true }))); });

it("uses native invocation names and provenance, ignores non-skills and shadowed names, and tolerates legacy metadata", () => {
  expect(discoverSkills()).toEqual([]);
  const native = cmd("native-name", "Review output", "package");
  const collision = cmd("shadowed");
  const legacy = { name: "skill:manual", source: "skill" } as Command;
  expect(discoverSkills(() => [native, { ...native, sourceInfo: { ...native.sourceInfo, scope: "user" } }, collision,
    { ...collision, source: "extension" }, { ...cmd("template"), source: "prompt" }, cmd("bad name"), legacy])).toEqual([
    { key: expect.any(String), command: "/skill:native-name", name: "native-name", description: "Review output", source: "Project package", path: native.sourceInfo.path },
    { key: expect.any(String), command: "/skill:manual", name: "manual", description: "", source: "Unknown source", path: undefined },
  ]);
});

it("ranks name relevance above frequent usage and orders ties independently of host enumeration", () => {
  const list = discoverSkills(() => [cmd("z-last"), cmd("verify-results"), cmd("verify"), cmd("v-clean-er-if-y"),
    cmd("review", "Verify every line · 核对结果"), cmd("a-first"), cmd("verifier")]);
  const usage = new Map([[list[4]!.key, 999], [list[1]!.key, 1]]);
  const order = (query: string) => rankSkills(list, query, usage).map(skill => skill.name);
  expect(order(" Ｖｅｒｉｆｙ ")).toEqual(["verify", "verify-results", "v-clean-er-if-y", "review"]);
  expect(order("vrfy")).toContain("verify");
  expect(order("核对")).toEqual(["review"]);
  expect(order("nonexistent")).toEqual([]);
  expect(order("").slice(0, 3)).toEqual(["review", "verify-results", "a-first"]);
  expect(rankSkills(list.toReversed(), "", usage).map(skill => skill.name)).toEqual(order(""));
});

it("only reads body for preview, rechecks stale resources, and persists counts independently across writers", async () => {
  const dir = await temp();
  const one = cmd("verify");
  one.sourceInfo.path = join(dir, "SKILL.md");
  const raw = "---\r\nname: verify\r\n---\r\n\r\n```sh\r\nprintf '原稿'\r\n```\r\n";
  await writeFile(one.sourceInfo.path, raw);
  let commands = [one, cmd("missing")];
  const a = createSkillSelections(dir, () => commands), b = createSkillSelections(dir, () => commands);
  const [skill, ...others] = await a.list();
  expect(others).toEqual([]);
  expect(await readSkill(skill!)).toBe(raw);
  expect(await a.usage()).toEqual(new Map());
  await Promise.all([a.recordAcceptance(skill!), b.recordAcceptance(skill!)]);
  expect(await createSkillSelections(dir).usage()).toEqual(new Map([[skill!.key, 2]]));
  const usage = await readFile(join(dir, "prompt-refine-skill-usage.json"), "utf8");
  expect(usage).not.toMatch(/verify|SKILL\.md/);
  await expect(readFile(join(dir, "prompt-refine-preference-usage.json"))).rejects.toMatchObject({ code: "ENOENT" });
  commands = [{ ...one, sourceInfo: { ...one.sourceInfo, scope: "user" } }];
  expect(a.check(skill!)).toContain("no longer available");
  const [replacement] = await a.list();
  expect((await a.usage()).has(replacement!.key)).toBe(false);
  await rm(one.sourceInfo.path);
  expect(await a.list()).toEqual([]);
  await expect(readSkill(skill!)).rejects.toMatchObject({ code: "ENOENT" });
});

it("uses a literal space, preserves complete text and recognized attachment references, and blocks slash nesting", () => {
  const [skill] = discoverSkills(() => [cmd("verify")]);
  const draft = 'Read @"sample data/input.json" and @src/index.ts\n/tmp/pi-clipboard-123.png';
  const full = "  Review 中文.\n\n  Keep indented context and /skill:literal in the middle.\n\nFull note\n  last line  ";
  const write = prepareSkillWrite(skill!, draft, draft + "\n/tmp/pasted/extra.txt", full);
  expect("format" in write && write.format(full)).toBe(`/skill:verify ${full}\n\n@"sample data/input.json"\n@src/index.ts\n/tmp/pi-clipboard-123.png\n/tmp/pasted/extra.txt`);
  const blank = " \t\n  ";
  const noArgs = prepareSkillWrite(skill!, blank, blank, blank);
  expect("format" in noArgs && noArgs.format(blank)).toBe("/skill:verify");
  const already = "Review @src/index.ts and /tmp/pi-clipboard-123.png";
  const noDuplicates = prepareSkillWrite(skill!, already, already, already);
  expect("format" in noDuplicates && noDuplicates.format(already)).toBe(`/skill:verify ${already}`);
  for (const values of [["\n/skill:verify\nargs", "draft", full], ["draft", " \t/model name", full], ["draft", "draft", "/template\nargs"]]) {
    expect(prepareSkillWrite(skill!, values[0]!, values[1]!, values[2]!)).toMatchObject({ error: expect.stringContaining("Editor unchanged") });
  }
});
