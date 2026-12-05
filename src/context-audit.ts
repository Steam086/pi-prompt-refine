import type { RefineRequestInput } from "./request-types.js";
import type { ProjectSource } from "./project-context.js";

interface ContextGroup { summary: string; entries: string[] }

export function contextAudit({ history, project, projectDiagnostics, budget, sentInput, requestStage, revision }: RefineRequestInput) {
  const stage = requestStage === "responded" ? "Provider returned an HTTP response"
    : requestStage === "attempted" ? "Provider client call attempted"
    : budget?.status === "blocked" ? "Preflight blocked the request"
    : sentInput !== undefined ? "Prepared · awaiting Provider call" : "Provider call not attempted";
  const retained = requestStage ? "Included" : sentInput !== undefined ? "Prepared" : "Captured";
  const dropped = new Set(budget?.removedHistoryIndices);
  const describe = (source: ProjectSource, removed: boolean) => {
    const sections = source.startLines?.length ? ` · section lines ${source.startLines.join(", ")}` : "";
    const status = source.status === "omitted" ? "Omitted at selection"
      : `${removed ? "Omitted by window budget" : retained}${source.status === "excerpted" ? " (partial)" : ""}`;
    return `${source.name} · ${status}${sections}`;
  };
  const groups: ContextGroup[] = [];
  const add = (summary: string, entries: string[] = []) =>
    groups.push({ summary, entries: entries.length > 24 ? [...entries.slice(0, 24), `${entries.length - 24} more`] : entries });

  if (history.status === "disabled_by_policy") add("Conversation · off");
  else {
    const summary = history.totalMessageCount ? `Conversation · ${history.omittedMessageCount} omitted at selection · ${dropped.size} omitted by window budget`
      : "Conversation · no visible user or assistant text in the projection";
    add(summary, [
      ...history.items.map(({ id, role, ranges }, index) => {
        const offsets = ranges?.map(({ start, end }) => `${start}–${end}`).join(", ");
        return `${role} ${id} · ${dropped.has(index) ? "Omitted by window budget" : retained}${offsets ? ` (excerpt ranges ${offsets})` : ""}`;
      }),
      ...history.omittedItems?.map(({ id, role }) => `${role} ${id} · Omitted at selection`) ?? [],
    ]);
  }

  if (!project) add("Project context · off");
  else {
    const { config, snapshot } = project;
    const removed = budget?.removedProjectParts ?? [];
    const allRemoved = removed.includes("remaining project context (including rules)");
    const rulesOff = config && (!config.instructionsEnabled || (!!revision && !config.instructionsOnFollowUp));
    const rules = snapshot.sources?.rules ?? [];
    const skills = snapshot.sources?.skills ?? [];
    add(rulesOff ? "Project rules · off for this request"
      : rules.length ? "Project rules" : "Project rules · none available",
      rulesOff ? [] : rules.map((rule) => describe(rule, allRemoved)));
    add(config?.skillsEnabled === false ? "Skill metadata · off"
      : skills.length ? "Skill metadata" : "Skill metadata · none available",
      skills.map((skill) => describe(skill, allRemoved || removed.includes("skill metadata"))));
    const directories = projectDiagnostics?.directories;
    add(config && !config.tree.enabled && !config.referencedDirectories.enabled ? "Directory listings · off"
      : !directories ? "Directory listings · not prepared" : directories.sources.length ? "Directory listings" : "Directory listings · none selected",
      directories?.sources.map((source) => describe(directories.included ? source : { ...source, status: "omitted" },
        allRemoved || removed.includes("project tree"))));
  }
  return { stage, groups };
}
