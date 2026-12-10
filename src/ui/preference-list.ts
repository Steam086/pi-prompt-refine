import { preferenceGroup, preferenceGroupOrder, preferenceKey,
  type PreferenceLibrary, type PreferenceRepository, type RevisionPreference } from "../revision-preferences.js";

import { t } from "../i18n/index.js";
export function rankPreferenceChoices(entries: readonly RevisionPreference[], usage: PreferenceLibrary["usage"]): RevisionPreference[] {
  return [...entries].sort((a, b) => (usage?.[preferenceKey(b)] ?? 0) - (usage?.[preferenceKey(a)] ?? 0) ||
    preferenceGroupOrder(a) - preferenceGroupOrder(b));
}

export function preferenceListGrouping(entries: readonly RevisionPreference[], usage: PreferenceLibrary["usage"], flat: boolean) {
  const group = flat || Object.keys(usage ?? {}).length ? undefined : (index: number) => preferenceGroup(entries[index]!);
  return { group, count: group ? new Set(entries.map(preferenceGroup)).size : 0 };
}

export function preferenceRankingWarning(library: PreferenceLibrary): string {
  return library.usageError ? t("Ranking counts unavailable: {error}", { error: library.usageError }) : "";
}

export async function recordPreferenceSelection(repository: PreferenceRepository, entry: RevisionPreference, warn: (message: string) => void): Promise<void> {
  try { await repository.recordSelection?.(entry); }
  catch (error) { warn(`Selection count not saved: ${error instanceof Error ? error.message : t("Storage error")}`); }
}
