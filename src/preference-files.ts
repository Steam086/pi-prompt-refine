import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export const PREFERENCE_MAX_BYTES = 1024 * 1024;
export const fileErrorCode = (error: unknown): string | undefined => (error as NodeJS.ErrnoException)?.code;

export async function readPreferenceText(path: string, maxBytes: number, invalidFile: string): Promise<string | undefined> {
  let file;
  try { file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK); }
  catch (error) { if (fileErrorCode(error) === "ENOENT") return undefined; throw error; }
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > maxBytes) throw new Error(invalidFile);
    const buffer = Buffer.alloc(maxBytes + 1);
    let size = 0;
    while (size < buffer.length) {
      const { bytesRead } = await file.read(buffer, size, buffer.length - size, size);
      if (!bytesRead) break;
      size += bytesRead;
    }
    if (size > maxBytes) throw new Error(invalidFile);
    return buffer.toString("utf8", 0, size);
  } finally { await file.close(); }
}

export async function writePreferenceTemp(path: string, content: string): Promise<void> {
  await writeFile(path, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
}

export async function withPreferenceFileLock<T>(path: string, action: (temp: string) => Promise<T>,
  { label, retries = 0, onBusy }: { label: string; retries?: number; onBusy?: () => Promise<T> },
): Promise<T> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const lockPath = `${path}.lock`;
  const temp = `${path}.${randomUUID()}.tmp`;
  for (let attempt = 0; ; attempt++) {
    let lock;
    try { lock = await open(lockPath, "wx", 0o600); }
    catch (error) {
      if (fileErrorCode(error) !== "EEXIST") throw error;
      if (attempt < retries) { await delay(10); continue; }
      if (onBusy) return onBusy();
      throw new Error(`${label} busy. Retry; if a writer crashed, remove ${lockPath} only after confirming no writer is active.`);
    }
    try {
      // The file's existence is the lock; close before any changes can be committed.
      await lock.close();
      return await action(temp);
    } finally {
      // Cleanup cannot undo a commit. A retained lock is diagnosed on the next write.
      await Promise.allSettled([rm(temp, { force: true }), rm(lockPath, { force: true })]);
    }
  }
}
