import { t } from "./i18n/index.js";
export type PreferenceScope = "project" | "global";
export interface PreferenceMetadata {
  description: string;
  kind: "rewrite" | "result";
  activation: "manual";
}
export interface PreferenceValue {
  name: string;
  body: string;
  metadata?: PreferenceMetadata;
}
export interface RevisionPreference {
  id: string;
  version: number;
  scope: PreferenceScope | "builtin";
  name: string;
  body: string;
  metadata?: PreferenceMetadata;
}
export type PreferenceDefaultSource = "project-default" | "global-default";
export interface SelectedPreference extends RevisionPreference {
  /** Immutable source body, for detecting edits local to this revision. */
  sourceBody: string;
  selectionSource?: PreferenceDefaultSource | "session-override";
}
export interface RevisionDraft {
  freeText: string;
  selected: SelectedPreference[];
}
export interface ProjectPreferenceOverride { key: string; enabled: boolean }
export interface PreferenceLibrary {
  entries: RevisionPreference[];
  errors: Partial<Record<RevisionPreference["scope"] | "projectDefaults" | "globalDefaults", string>>;
  usage?: Readonly<Record<string, number>>;
  usageError?: string;
  globalDefaults?: string[];
  projectOverrides?: ProjectPreferenceOverride[];
}
export interface PreferenceRepository {
  load(options?: { initializeStarters?: boolean }): Promise<PreferenceLibrary>;
  save(scope: PreferenceScope, value: PreferenceValue, expected?: RevisionPreference): Promise<RevisionPreference>;
  remove(expected: RevisionPreference): Promise<void>;
  recordSelection?(entry: RevisionPreference): Promise<void>;
  /** Explicit On/Off persists even when it matches Global; undefined always restores inheritance. */
  setProjectDefault?(entry: RevisionPreference, enabled: boolean | undefined, options?: { explicit?: boolean }): Promise<PreferenceLibrary>;
  setGlobalDefault?(entry: RevisionPreference, enabled: boolean): Promise<PreferenceLibrary>;
}
export const PREFERENCE_NAME_LIMIT = 120;
export const PREFERENCE_BODY_LIMIT = 16_000;
export const PREFERENCE_SELECTION_LIMIT = 50;

export const RESULT_NOTE_TEXT_LIMIT = 2000;
export const RESULT_NOTE_HINT = "Shown below the result. In Quick, open the note to copy it or accept it with the result.";
export function preferenceGroup(entry: Pick<RevisionPreference, "metadata">): string {
  switch (entry.metadata?.kind) {
    case "rewrite": return "Prompt rewriting";
    case "result": return "Result notes";
    default: return t("Unclassified");
  }
}
export function preferenceGroupOrder(entry: RevisionPreference): number {
  return ["rewrite", undefined, "result"].indexOf(entry.metadata?.kind);
}
export interface ResultNote { name: string; text?: string }
export interface ResultNoteRequest extends Pick<ResultNote, "name"> { body: string }
export function resultNoteRequests(selected: readonly SelectedPreference[] = []): ResultNoteRequest[] {
  return uniquePreferences(selected).filter(entry => entry.metadata?.kind === "result").map(({ name, body }) => ({ name, body }));
}
export function promptInstructions(selected: readonly SelectedPreference[], freeText: string): string {
  return composeRevision(selected.filter(entry => entry.metadata?.kind !== "result"), freeText);
}

export function preferenceKey(entry: Pick<RevisionPreference, "id" | "scope">): string {
  return `${entry.scope}:${entry.id}`;
}
const retiredBuiltinKeys = new Set([
  "builtin:minimal-changes", "builtin:verify-results", "builtin:plan-only", "builtin:long-running-task", "builtin:evidence-based",
]);
export function isRetiredBuiltinPreferenceKey(key: string): boolean {
  return retiredBuiltinKeys.has(key);
}

export function isPreferenceId(id: unknown): id is string {
  return typeof id === "string" && /^[a-zA-Z0-9-]{1,80}$/.test(id);
}
export function parsePreferenceKey(key: string): Pick<RevisionPreference, "scope" | "id"> | undefined {
  const separator = key.indexOf(":");
  if (separator < 0) return undefined;
  const scope = key.slice(0, separator), id = key.slice(separator + 1);
  if ((scope === "project" || scope === "global" || scope === "builtin") && isPreferenceId(id)) return { scope, id };
}
export function preferenceContentKey(entry: Pick<RevisionPreference, "body" | "metadata">): string {
  return JSON.stringify([entry.metadata?.kind, entry.body]);
}
export function selectPreference(entry: RevisionPreference): SelectedPreference {
  return { ...structuredClone(entry), sourceBody: entry.body };
}
export function preferenceSelectionLabel(entry: SelectedPreference): string {
  switch (entry.selectionSource) {
    case "project-default": return "Project default";
    case "global-default": return "Global default";
    case "session-override": return "Session override";
    default: return t("Manually selected");
  }
}

export function preferenceDefaultState(library: PreferenceLibrary, entry: RevisionPreference) {
  const key = preferenceKey(entry);
  return { global: library.globalDefaults?.includes(key) ?? false,
    project: library.projectOverrides?.find((override) => override.key === key)?.enabled };
}

export function effectivePreferenceDefaults(library: PreferenceLibrary) {
  const defaults = new Map<string, PreferenceDefaultSource>();
  for (const key of library.globalDefaults ?? []) defaults.set(key, "global-default");
  for (const { key, enabled } of library.projectOverrides ?? []) {
    if (enabled) defaults.set(key, "project-default");
    else defaults.delete(key);
  }
  return defaults;
}

export function resolvePreferenceSelection(library: PreferenceLibrary, overrides?: ReadonlyMap<string, boolean>): SelectedPreference[] {
  const entries = new Map(library.entries.filter((entry) => !library.errors[entry.scope]).map((entry) => [preferenceKey(entry), entry]));
  const choices = new Map<string, SelectedPreference["selectionSource"]>(effectivePreferenceDefaults(library));
  for (const [key, enabled] of overrides ?? []) {
    if (enabled) choices.set(key, "session-override");
    else choices.delete(key);
  }
  const seen = new Set<string>();
  const explicitContent = new Set([...choices].flatMap(([key, source]) => {
    const entry = entries.get(key);
    return entry && source === "session-override" ? [preferenceContentKey(entry)] : [];
  }));
  const selected: SelectedPreference[] = [];
  for (const [key, source] of choices) {
    const entry = entries.get(key);
    if (!entry) continue;
    const content = preferenceContentKey(entry);
    if (seen.has(content) || (source !== "session-override" && explicitContent.has(content))) continue;
    seen.add(content);
    selected.push({ ...selectPreference(entry), selectionSource: source });
  }
  return selected;
}
/** Deduplicate literal content, not names, retaining the user's selection order. */
export function uniquePreferences(selected: readonly SelectedPreference[]): SelectedPreference[] {
  const result: SelectedPreference[] = [];
  const seen = new Set<string>();
  for (const entry of selected) {
    const key = preferenceContentKey(entry);
    if (!seen.has(key)) { seen.add(key); result.push(entry); }
  }
  return result;
}
/** Preserve bodies literally, with explicit purpose and provenance boundaries. */
export function composeRevision(selected: readonly SelectedPreference[], freeText: string): string {
  const entries = uniquePreferences(selected);
  const blocks = entries.map((entry) => {
    const purpose = !entry.metadata ? t("Saved editing requirements") : entry.metadata.kind === "result" ? "Result note instructions" : "Prompt rewriting instructions";
    const adoption = entry.selectionSource === "project-default" || entry.selectionSource === "global-default"
      ? preferenceSelectionLabel(entry).toLowerCase() : t("manually selected");
    return `${purpose} (${adoption}):\n${entry.body}`;
  });
  if (freeText.trim()) blocks.push(entries.length ? `Current user instructions:\n${freeText}` : freeText);
  return blocks.join("\n\n");
}
type PreferenceValidationIssue = { field: "name" | "instruction" | "type" | "description"; message: string };

function metadataIssue(value: unknown, legacy: boolean): PreferenceValidationIssue | undefined {
  const typeIssue = (message: string): PreferenceValidationIssue => ({ field: "type", message });
  if (!value || typeof value !== "object" || Array.isArray(value)) return typeIssue("Metadata must be a JSON object.");
  const data = value as Record<string, unknown>;
  if (typeof data.description !== "string" || !data.description.trim() || data.description.length > 2000) {
    return { field: "description", message: t("Description must contain 1–2000 characters.") };
  }
  if (data.kind !== "rewrite" && data.kind !== "result" && !(legacy && data.kind === "task")) {
    return typeIssue(t("Preference type must be rewrite or result."));
  }
  if (data.activation !== "manual" && !(legacy && data.activation === "auto")) return typeIssue("Preferences must be selected manually.");
  if (legacy) {
    if (data.match !== undefined && !["always", "parallel", "sequence"].includes(data.match as string)) return typeIssue("Unknown legacy adoption condition.");
    if (data.activation === "auto" && (data.kind !== "rewrite" || data.match === undefined)) return typeIssue("Invalid legacy automatic preference.");
  }
  if (Object.keys(data).some((key) => !["description", "kind", "activation", ...(legacy ? ["match"] : [])].includes(key))) return typeIssue("Unknown preference metadata field.");
  return undefined;
}

/** Only the storage reader accepts retired types and legacy adoption fields. */
export function metadataValidation(value: unknown, legacy = false): string | undefined {
  return metadataIssue(value, legacy)?.message;
}

export function preferenceValidationIssue(value: PreferenceValue): PreferenceValidationIssue | undefined {
  if (!value.name.trim() || value.name.length > PREFERENCE_NAME_LIMIT) return { field: "name", message: `Name must contain 1–${PREFERENCE_NAME_LIMIT} characters.` };
  if (!value.body.trim() || value.body.length > PREFERENCE_BODY_LIMIT) return { field: "instruction", message: `Instruction must contain 1–${PREFERENCE_BODY_LIMIT} characters.` };
  return value.metadata === undefined ? undefined : metadataIssue(value.metadata, false);
}

export function preferenceValidation(value: PreferenceValue): string | undefined {
  return preferenceValidationIssue(value)?.message;
}
export function searchPreferences(entries: readonly RevisionPreference[], query: string): RevisionPreference[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...entries];
  const tokens = needle.split(/\s+/u);
  return entries.map((entry, index) => {
    const name = entry.name.toLowerCase();
    const description = entry.metadata?.description.toLowerCase() ?? "";
    const body = entry.body.toLowerCase();
    const matches = tokens.every((token) => [name, description, body].some((field) => field.includes(token)));
    const rank = name === needle ? 0 : name.includes(needle) || tokens.every((token) => name.includes(token)) ? 1
      : tokens.every((token) => name.includes(token) || description.includes(token)) ? 2 : 3;
    return { entry, index, matches, rank };
  }).filter((item) => item.matches).sort((a, b) => a.rank - b.rank || a.index - b.index).map((item) => item.entry);
}
