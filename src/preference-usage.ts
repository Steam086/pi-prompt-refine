import { rename } from "node:fs/promises";
import { isPreferenceId, isRetiredBuiltinPreferenceKey, parsePreferenceKey, type RevisionPreference } from "./revision-preferences.js";
import { PREFERENCE_MAX_BYTES, readPreferenceText, withPreferenceFileLock, writePreferenceTemp } from "./preference-files.js";
const SHARED_LIMIT = 1024;
const PROJECT_LIMIT = 3072;
const PROJECT_PREFIX = "project-";

export function projectUsageKey(partition: string, id: string): string {
  return `${PROJECT_PREFIX}${partition}:${id}`;
}

function usageScope(key: string): RevisionPreference["scope"] | undefined {
  if (key.startsWith(PROJECT_PREFIX)) {
    const separator = key.indexOf(":");
    if (separator >= 0 && /^[a-f0-9]{64}$/.test(key.slice(PROJECT_PREFIX.length, separator)) &&
        isPreferenceId(key.slice(separator + 1))) return "project";
    return undefined;
  }
  if (isRetiredBuiltinPreferenceKey(key)) return undefined;
  const identity = parsePreferenceKey(key);
  return identity?.scope === "project" ? undefined : identity?.scope;
}

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function trimCounts(counts: Map<string, number>): void {
  const projects: string[] = [], shared: string[] = [];
  for (const key of counts.keys()) (key.startsWith(PROJECT_PREFIX) ? projects : shared).push(key);
  for (const [keys, limit] of [[projects, PROJECT_LIMIT], [shared, SHARED_LIMIT]] as const) {
    for (let i = 0; i < keys.length - limit; i++) counts.delete(keys[i]!);
  }
}

export class PreferenceUsageFile {
  constructor(private readonly path: string) {}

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
      if (usageScope(key) && typeof value === "number" && Number.isSafeInteger(value) && value > 0) counts.set(key, value);
    }
    return counts;
  }

  async increment(key: string): Promise<void> {
    if (!usageScope(key)) throw new Error("Invalid preference identity for usage.");
    await withPreferenceFileLock(this.path, async (temp) => {
      const counts = await this.load();
      const next = Math.min(Number.MAX_SAFE_INTEGER, (counts.get(key) ?? 0) + 1);
      // Keep v1 readable by older versions; key order is the eviction order.
      counts.delete(key);
      counts.set(key, next);
      trimCounts(counts);
      const content = JSON.stringify({ version: 1, counts: Object.fromEntries(counts) }, null, 2) + "\n";
      if (Buffer.byteLength(content) > PREFERENCE_MAX_BYTES) throw new Error(`Usage exceeds 1 MiB. Close Pi writers and move ${this.path} aside to reset ranking.`);
      await writePreferenceTemp(temp, content);
      await rename(temp, this.path);
    }, { label: "Selection counts", retries: 100 });
  }
}
