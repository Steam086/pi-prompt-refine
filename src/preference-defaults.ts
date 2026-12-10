import { rename } from "node:fs/promises";
import { isRetiredBuiltinPreferenceKey, parsePreferenceKey, PREFERENCE_SELECTION_LIMIT, type PreferenceScope } from "./revision-preferences.js";
import { readPreferenceText, withPreferenceFileLock, writePreferenceTemp } from "./preference-files.js";
import { t } from "./i18n/index.js";

const MAX_BYTES = 16_384;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export class PreferenceDefaultsFile {
  constructor(private readonly path: string, private readonly scope: PreferenceScope) {}

  private validKey(key: unknown): key is string {
    const identity = typeof key === "string" ? parsePreferenceKey(key) : undefined;
    return !!identity && (this.scope === "project" || identity.scope !== "project");
  }

  private decode(data: unknown): Map<string, boolean> {
    const invalid = new Error(`Invalid or unsupported ${this.scope} defaults; original file kept.`);
    if (!object(data)) throw invalid;
    const keyList = data.version === 1;
    const rows = keyList ? data.preferences : this.scope === "project" && data.version === 2 ? data.overrides : undefined;
    if (!Array.isArray(rows) || rows.length > PREFERENCE_SELECTION_LIMIT) throw invalid;
    const defaults = new Map<string, boolean>();
    for (const row of rows) {
      const value = keyList ? { key: row, enabled: true } : row;
      if (!object(value) || !this.validKey(value.key) || typeof value.enabled !== "boolean" || defaults.has(value.key)) throw invalid;
      defaults.set(value.key, value.enabled);
    }
    for (const key of defaults.keys()) if (isRetiredBuiltinPreferenceKey(key)) defaults.delete(key);
    return defaults;
  }

  async load(): Promise<Map<string, boolean>> {
    const content = await readPreferenceText(this.path, MAX_BYTES, "Defaults must be a regular file of at most 16 KiB.");
    return content === undefined ? new Map() : this.decode(JSON.parse(content));
  }

  async set(key: string, enabled: boolean | undefined): Promise<void> {
    if (!this.validKey(key) || isRetiredBuiltinPreferenceKey(key)) throw new Error(t("Invalid preference identity for this scope."));
    const path = this.path;
    await withPreferenceFileLock(path, async (temp) => {
      const defaults = await this.load();
      if (enabled === undefined || (this.scope === "global" && !enabled)) defaults.delete(key);
      else defaults.set(key, enabled);
      if (defaults.size > PREFERENCE_SELECTION_LIMIT) throw new Error(`Select at most ${PREFERENCE_SELECTION_LIMIT} ${this.scope} defaults.`);
      const data = this.scope === "global" ? { version: 1, preferences: [...defaults.keys()] }
        : { version: 2, overrides: [...defaults].map(([key, enabled]) => ({ key, enabled })) };
      await writePreferenceTemp(temp, JSON.stringify(data, null, 2) + "\n");
      await rename(temp, path);
    }, { label: t("Defaults") });
  }
}
