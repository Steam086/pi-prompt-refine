import { constants } from "node:fs";
import { mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname } from "node:path";

const MAX_BYTES = 1024 * 1024;
const code = (error: unknown) => (error as NodeJS.ErrnoException)?.code;

/** Separate from preference snapshots and libraries; all writers lock and re-read. */
export class PreferenceUsageFile {
  constructor(private readonly path: string) {}

  async load(): Promise<Record<string, number>> {
    let file;
    try { file = await open(this.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
    catch (error) { if (code(error) === "ENOENT") return {}; throw error; }
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > MAX_BYTES) throw new Error("Usage must be a regular file of at most 1 MiB.");
      const buffer = Buffer.alloc(MAX_BYTES + 1);
      let size = 0;
      while (size < buffer.length) {
        const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
        if (!bytesRead) break;
        size += bytesRead;
      }
      if (size > MAX_BYTES) throw new Error("Usage exceeds 1 MiB.");
      const data: unknown = JSON.parse(buffer.toString("utf8", 0, size));
      if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid usage file; original kept.");
      const { version, counts } = data as { version?: unknown; counts?: unknown };
      if (version !== 1 || !counts || typeof counts !== "object" || Array.isArray(counts) ||
        Object.entries(counts).some(([key, value]) => !/^(builtin|global|project-[a-f0-9]{64}):[a-zA-Z0-9-]{1,80}$/.test(key) ||
          !Number.isSafeInteger(value) || (value as number) < 1)) throw new Error("Invalid usage file; original kept.");
      return counts as Record<string, number>;
    } finally { await file.close(); }
  }

  async increment(key: string): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
    const lockPath = `${this.path}.lock`;
    let lock;
    // Short-lived competing writers must not lose selections.
    for (let attempt = 0; ; attempt++) {
      try { lock = await open(lockPath, "wx", 0o600); break; }
      catch (error) {
        if (code(error) !== "EEXIST" || attempt >= 100) throw error;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    const temp = `${this.path}.${randomUUID()}.tmp`;
    try {
      const counts = await this.load();
      counts[key] = Math.min(Number.MAX_SAFE_INTEGER, (counts[key] ?? 0) + 1);
      const content = JSON.stringify({ version: 1, counts }, null, 2) + "\n";
      if (Buffer.byteLength(content) > MAX_BYTES) throw new Error("Usage exceeds 1 MiB.");
      await writeFile(temp, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
      await rename(temp, this.path);
    } finally {
      await rm(temp, { force: true }).catch(() => undefined);
      await lock.close();
      await rm(lockPath, { force: true });
    }
  }
}
