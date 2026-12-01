import { constants } from "node:fs";
import { mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { PREFERENCE_SELECTION_LIMIT, type PreferenceScope } from "./revision-preferences.js";

const MAX_BYTES = 16_384;
const code = (error: unknown) => (error as NodeJS.ErrnoException)?.code;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

export class PreferenceDefaultsFile {
  constructor(private readonly path: string, private readonly scope: PreferenceScope) {}

  private validKey(key: unknown): key is string {
    return typeof key === "string" && /^(project|global|builtin):[a-zA-Z0-9-]{1,80}$/.test(key) &&
      (this.scope === "project" || !key.startsWith("project:"));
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
    return defaults;
  }

  async load(): Promise<Map<string, boolean>> {
    let file;
    try { file = await open(this.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
    catch (error) { if (code(error) === "ENOENT") return new Map(); throw error; }
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error("Defaults must be a regular file of at most 16 KiB.");
      const buffer = Buffer.alloc(MAX_BYTES + 1);
      let size = 0;
      while (size < buffer.length) {
        const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size > MAX_BYTES) throw new Error("Defaults exceed 16 KiB.");
      return this.decode(JSON.parse(buffer.toString("utf8", 0, size)));
    } finally { await file.close(); }
  }

  async set(key: string, enabled: boolean | undefined): Promise<void> {
    if (!this.validKey(key)) throw new Error("Invalid preference identity for this scope.");
    const path = this.path;
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const lockPath = `${path}.lock`;
    let lock;
    try { lock = await open(lockPath, "wx", 0o600); }
    catch (error) {
      if (code(error) === "EEXIST") throw new Error("Defaults busy. Retry after the other writer finishes.");
      throw error;
    }
    const temp = `${path}.${randomUUID()}.tmp`;
    try {
      const defaults = await this.load();
      if (enabled === undefined || (this.scope === "global" && !enabled)) defaults.delete(key);
      else defaults.set(key, enabled);
      if (defaults.size > PREFERENCE_SELECTION_LIMIT) throw new Error(`Select at most ${PREFERENCE_SELECTION_LIMIT} ${this.scope} defaults.`);
      const data = this.scope === "global" ? { version: 1, preferences: [...defaults.keys()] }
        : { version: 2, overrides: [...defaults].map(([key, enabled]) => ({ key, enabled })) };
      await writeFile(temp, JSON.stringify(data, null, 2) + "\n", { encoding: "utf8", flag: "wx", mode: 0o600 });
      await rename(temp, path);
    } finally {
      await rm(temp, { force: true }).catch(() => undefined);
      await lock.close();
      await rm(lockPath, { force: true });
    }
  }
}
