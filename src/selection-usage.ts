import { rename } from "node:fs/promises";
import { PREFERENCE_MAX_BYTES, readPreferenceText, withPreferenceFileLock, writePreferenceTemp } from "./preference-files.js";
import { t } from "./i18n/index.js";

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export class SelectionUsageFile<Group extends string> {
  constructor(private readonly path: string, private readonly group: (key: string) => Group | undefined,
    private readonly limits: Readonly<Record<Group, number>>) {}

  async load(): Promise<Map<string, number>> {
    const reset = `Original kept. To reset ranking, close Pi writers and move ${this.path} aside.`;
    const content = await readPreferenceText(this.path, PREFERENCE_MAX_BYTES, `Usage must be a regular file of at most 1 MiB. ${reset}`);
    const counts = new Map<string, number>();
    if (content === undefined) return counts;
    let data: unknown;
    try { data = JSON.parse(content); }
    catch { throw new Error(`Invalid usage JSON. ${reset}`); }
    if (!object(data) || data.version !== 1 || !object(data.counts)) {
      throw new Error(`Invalid or unsupported usage file. ${reset}`);
    }
    for (const [key, value] of Object.entries(data.counts)) {
      if (this.group(key) && typeof value === "number" && Number.isSafeInteger(value) && value > 0) counts.set(key, value);
    }
    return counts;
  }

  async increment(key: string): Promise<void> {
    if (!this.group(key)) throw new Error(t("Invalid identity for selection counts."));
    await withPreferenceFileLock(this.path, async (temp) => {
      const counts = await this.load();
      const next = Math.min(Number.MAX_SAFE_INTEGER, (counts.get(key) ?? 0) + 1);
      // v1 file order doubles as eviction order.
      counts.delete(key);
      counts.set(key, next);
      const groups = new Map<Group, string[]>();
      for (const id of counts.keys()) {
        const group = this.group(id)!;
        const keys = groups.get(group) ?? [];
        keys.push(id);
        groups.set(group, keys);
      }
      for (const [group, keys] of groups) {
        for (let i = 0; i < keys.length - this.limits[group]; i++) counts.delete(keys[i]!);
      }
      const content = JSON.stringify({ version: 1, counts: Object.fromEntries(counts) }, null, 2) + "\n";
      if (Buffer.byteLength(content) > PREFERENCE_MAX_BYTES) throw new Error(`Usage exceeds 1 MiB. Close Pi writers and move ${this.path} aside to reset ranking.`);
      await writePreferenceTemp(temp, content);
      await rename(temp, this.path);
    }, { label: t("Selection counts"), retries: 100 });
  }
}
