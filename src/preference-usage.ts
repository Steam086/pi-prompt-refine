import { isPreferenceId, isRetiredBuiltinPreferenceKey, parsePreferenceKey, type RevisionPreference } from "./revision-preferences.js";
import { SelectionUsageFile } from "./selection-usage.js";

const PROJECT_PREFIX = "project-";

export function projectUsageKey(partition: string, id: string): string {
  return `${PROJECT_PREFIX}${partition}:${id}`;
}

function usageGroup(key: string): "project" | "shared" | undefined {
  if (key.startsWith(PROJECT_PREFIX)) {
    const separator = key.indexOf(":");
    if (separator >= 0 && /^[a-f0-9]{64}$/.test(key.slice(PROJECT_PREFIX.length, separator)) &&
        isPreferenceId(key.slice(separator + 1))) return "project";
    return undefined;
  }
  if (isRetiredBuiltinPreferenceKey(key)) return undefined;
  const scope: RevisionPreference["scope"] | undefined = parsePreferenceKey(key)?.scope;
  return scope && scope !== "project" ? "shared" : undefined;
}

export class PreferenceUsageFile extends SelectionUsageFile<"project" | "shared"> {
  constructor(path: string) { super(path, usageGroup, { project: 3072, shared: 1024 }); }
}
