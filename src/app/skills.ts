import { createHash } from "node:crypto";
import { accessSync, constants, existsSync, statSync } from "node:fs";
import { access, open, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { fuzzyMatch } from "@earendil-works/pi-tui";
import type { TaskDisplayRecord } from "../history.js";
import { SelectionUsageFile } from "../selection-usage.js";

export interface NativeSkill {
  key: string;
  command: string;
  name: string;
  description: string;
  source: string;
  path?: string;
}

type Commands = ExtensionAPI["getCommands"];
const SKILL_COMMAND = /^skill:[^\s\p{Cc}/]+$/u;
const UNAVAILABLE = "This skill is no longer available or its file cannot be read. Pick another skill or clear the selection.";

export function discoverSkills(getCommands?: Commands): NativeSkill[] {
  const commands = getCommands?.() ?? [];
  const extensions = new Set(commands.filter(command => command.source === "extension").map(command => command.name));
  const seen = new Set<string>();
  return commands.flatMap(({ name, description, source, sourceInfo }) => {
    if (source !== "skill" || !SKILL_COMMAND.test(name) || extensions.has(name) || seen.has(name)) return [];
    seen.add(name);
    const { scope, origin, source: provenance, path } = sourceInfo ?? {};
    const scopeLabel = scope === "user" ? "User" : scope === "project" ? "Project" : scope === "temporary" ? "Temporary" : "";
    const label = origin === "package" ? (scopeLabel ? `${scopeLabel} package` : "Package") : scopeLabel || "Unknown source";
    const key = createHash("sha256").update(JSON.stringify([name, scope, origin, provenance, path])).digest("hex");
    return [{ key, command: `/${name}`, name: name.slice("skill:".length), description: description ?? "", source: label,
      path: path && isAbsolute(path) ? path : undefined }];
  });
}

function compare(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
const searchText = (text: string) => text.normalize("NFKC").toLowerCase();

export function rankSkills(skills: readonly NativeSkill[], query: string, usage: ReadonlyMap<string, number>): NativeSkill[] {
  const term = searchText(query.trim());
  return skills.flatMap(skill => {
    const name = searchText(skill.name);
    if (!term || name === term) return [{ skill, tier: 0, score: 0, name }];
    if (name.startsWith(term)) return [{ skill, tier: 1, score: 0, name }];
    const match = fuzzyMatch(term, name);
    if (match.matches) return [{ skill, tier: 2, score: match.score, name }];
    const description = searchText(skill.description);
    if (description.includes(term)) return [{ skill, tier: 3, score: 0, name }];
    const details = fuzzyMatch(term, description);
    return details.matches ? [{ skill, tier: 4, score: details.score, name }] : [];
  }).sort((a, b) => a.tier - b.tier || a.score - b.score || (usage.get(b.skill.key) ?? 0) - (usage.get(a.skill.key) ?? 0)
    || compare(a.name, b.name) || compare(a.skill.command, b.skill.command)).map(({ skill }) => skill);
}

export async function readSkill(skill: NativeSkill): Promise<string> {
  if (!skill.path) throw new Error("Pi did not provide a local skill file for preview.");
  const file = await open(skill.path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) throw new Error(UNAVAILABLE);
    return await file.readFile("utf8");
  } finally { await file.close(); }
}

function leadingSlash(text: string): boolean {
  // Like Pi's slash completion, distinguish a command from a path such as /tmp/picture.png.
  const token = text.trimStart().split(/\s/, 1)[0] ?? "";
  return token.startsWith("/skill:") || /^\/[^/\s]+$/.test(token);
}

function inputReferences(text: string): string[] {
  // Pi's stock editor represents attachments as text: @ references and pasted local paths.
  const results: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const whole = line.trim();
    if (/^(?:\/[^/]|[a-z]:[\\/])/i.test(whole) && /\s/.test(whole) && existsSync(whole)) {
      results.push(whole);
      continue;
    }
    for (const match of line.matchAll(/(?:^|[\s`(])(@(?:"[^"\r\n]+"|[^\s`"()]+)|"(?:\/|[a-z]:[\\/])[^"\r\n]+"|(?:\/[^\s`"()/:]+\/|[a-z]:[\\/])[^\s`"()]+)/gi)) {
      results.push(match[1]!);
    }
  }
  return results;
}

export function prepareSkillWrite(skill: NativeSkill, draft: string, editor: string, result: string):
  { format(text: string): string } | { error: string } {
  if ([draft, editor, result].some(leadingSlash)) {
    return { error: "Skill not added: a leading slash command is already present. Remove the command, or clear the skill selection to accept without a skill. Editor unchanged." };
  }
  const originals = new Set([...inputReferences(draft), ...inputReferences(editor)]);
  return { format(text) {
    const retained = new Set(inputReferences(text));
    const missing = [...originals].filter(path => !retained.has(path));
    // Pi's parser splits on the first ASCII space, not on a tab or a newline.
    const args = text + (missing.length ? `\n\n${missing.join("\n")}` : "");
    return args.trim() ? `${skill.command} ${args}` : skill.command;
  } };
}

type Task = Pick<TaskDisplayRecord, "taskId" | "input" | "archivedAt">;

export function createSkillSelections(agentDir: string, getCommands?: Commands) {
  const file = new SelectionUsageFile(join(agentDir, "prompt-refine-skill-usage.json"),
    key => /^[a-f0-9]{64}$/.test(key) ? "skill" : undefined, { skill: 4096 });
  const pending = new Set<Promise<void>>();
  const choices = new Map<number, { skill: NativeSkill; draft: string }>();
  const commands = () => discoverSkills(getCommands);
  const flush = async () => { await Promise.allSettled(pending); };
  return {
    async list() {
      const checks = await Promise.all(commands().map(async skill => {
        if (!skill.path) return skill;
        try {
          if (!(await stat(skill.path)).isFile()) return undefined;
          await access(skill.path, constants.R_OK);
          return skill;
        } catch { return undefined; }
      }));
      return checks.filter(skill => skill !== undefined);
    },
    async usage() { await flush(); return file.load(); },
    flush,
    clear: () => choices.clear(),
    selected(task: Task) {
      const entry = task.archivedAt === undefined ? choices.get(task.taskId) : undefined;
      return entry?.draft === task.input.draft ? entry?.skill : undefined;
    },
    select(task: Task, skill?: NativeSkill) {
      choices.delete(task.taskId);
      if (!skill || task.archivedAt !== undefined) return;
      if (choices.size >= 100) choices.delete(choices.keys().next().value!);
      choices.set(task.taskId, { skill, draft: task.input.draft });
    },
    check(skill: NativeSkill): string | undefined {
      try {
        const current = commands().find(entry => entry.key === skill.key);
        if (current) {
          // Older command metadata can support invocation without a preview path.
          if (!current.path) return;
          if (statSync(current.path).isFile()) { accessSync(current.path, constants.R_OK); return; }
        }
      } catch { /* No longer a readable command in this session. */ }
      return UNAVAILABLE;
    },
    recordAcceptance(skill: NativeSkill) {
      const write = file.increment(skill.key);
      pending.add(write);
      void write.then(() => pending.delete(write), () => pending.delete(write));
      return write;
    },
  };
}
