import { preferenceGroup, preferenceGroupOrder, preferenceSelectionLabel, uniquePreferences, type SelectedPreference } from "../revision-preferences.js";
import { t } from "../i18n/index.js";
import { PREFERENCE_SOURCE_LABELS } from "../preference-row.js";

export function requirementsDocument(selected: readonly SelectedPreference[], text: string, textLabel = t("Temporary editing requirements")): string {
  const entries = uniquePreferences(selected).sort((a, b) => preferenceGroupOrder(a) - preferenceGroupOrder(b));
  const sections: string[] = [];
  if (text.trim()) sections.push(`${textLabel}\n${text}`);
  let group: string | undefined;
  for (const entry of entries) {
    const nextGroup = preferenceGroup(entry);
    const heading = nextGroup !== group ? `${nextGroup}\n` : "";
    const source = PREFERENCE_SOURCE_LABELS[entry.scope];
    sections.push(`${heading}${entry.name} · ${source} v${entry.version} · ${preferenceSelectionLabel(entry)}\n${entry.body}`);
    group = nextGroup;
  }
  return sections.join("\n\n") || t("No editing requirements or result notes.");
}
