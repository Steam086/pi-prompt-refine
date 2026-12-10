import type { RefineRequestInput } from "./request-types.js";
import { t } from "./i18n/index.js";
import type { ProjectSource } from "./project-context.js";

interface ContextGroup { summary: string; entries: string[] }

export function contextAudit({ history, project, projectDiagnostics, budget, sentInput, requestStage, revision }: RefineRequestInput) {
  const stage = requestStage === "responded" ? t("Provider returned an HTTP response") : requestStage === "attempted" ? t("Provider client call attempted") : budget?.status === "blocked" ? t("Preflight blocked the request") : sentInput !== undefined ? t("Prepared · awaiting Provider call") : t("Provider call not attempted");
  const retained = requestStage ? t("Included") : sentInput !== undefined ? t("Prepared") : t("Captured");
  const dropped = new Set(budget?.removedHistoryIndices);
  const describe = (source: ProjectSource, removed: boolean) => {
    const sections = source.startLines?.length ? t(" · section lines {lines}", { lines: source.startLines.join(", ") }) : "";
    const status = source.status === "omitted" ? t("Omitted at selection") : `${removed ? t("Omitted by window budget") : retained}${source.status === "excerpted" ? " (partial)": ""}`;
    return `${source.name} · ${status}${sections}`;
  };
  const groups: ContextGroup[] = [];
  const add = (summary: string, entries: string[] = []) =>
    groups.push({ summary, entries: entries.length > 24 ? [...entries.slice(0, 24), t("{count} more", { count: entries.length - 24 })] : entries });

  if (history.status === "disabled_by_policy") add(t("Conversation · off"));
  else {
    const summary = history.totalMessageCount ? t("Conversation · {omitted} omitted at selection · {dropped} omitted by window budget", { omitted: history.omittedMessageCount, dropped: dropped.size })
      : t("Conversation · no visible user or assistant text in the projection");
    add(summary, [
      ...history.items.map(({ id, role, ranges }, index) => {
        const offsets = ranges?.map(({ start, end }) => `${start}–${end}`).join(", ");
        return t("{role} {id} · {status}{offsets}", { role, id, status: dropped.has(index) ? t("Omitted by window budget") : retained, offsets: offsets ? t(" (excerpt ranges {offsets})", { offsets }) : "" });
      }),
      ...history.omittedItems?.map(({ id, role }) => `${role} ${id} · Omitted at selection`) ?? [],
    ]);
  }

  if (!project) add(t("Project context · off"));
  else {
    const { config, snapshot } = project;
    const removed = budget?.removedProjectParts ?? [];
    const allRemoved = removed.includes("remaining project context (including rules)");
    const rulesOff = config && (!config.instructionsEnabled || (!!revision && !config.instructionsOnFollowUp));
    const rules = snapshot.sources?.rules ?? [];
    const skills = snapshot.sources?.skills ?? [];
    add(rulesOff ? t("Project rules · off for this request") : rules.length ? t("Project rules") : t("Project rules · none available"),
      rulesOff ? [] : rules.map((rule) => describe(rule, allRemoved)));
    add(config?.skillsEnabled === false ? t("Skill metadata · off") : skills.length ? t("Skill metadata") : t("Skill metadata · none available"),
      skills.map((skill) => describe(skill, allRemoved || removed.includes("skill metadata"))));
    const directories = projectDiagnostics?.directories;
    add(config && !config.tree.enabled && !config.referencedDirectories.enabled ? t("Directory listings · off") : !directories ? t("Directory listings · not prepared") : directories.sources.length ? t("Directory listings") : t("Directory listings · none selected"),
      directories?.sources.map((source) => describe(directories.included ? source : { ...source, status: "omitted" },
        allRemoved || removed.includes("project tree"))));
  }
  return { stage, groups };
}
