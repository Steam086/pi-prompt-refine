import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { withPreferenceFileLock, writePreferenceTemp } from "../../src/preference-files.js";

vi.mock("node:fs/promises", { spy: true });
const actual = await vi.importActual<typeof fs>("node:fs/promises");
const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(dirs.splice(0).map((dir) => actual.rm(dir, { recursive: true, force: true })));
});

async function file() {
  const dir = await fs.mkdtemp(join(tmpdir(), "refine-lock-"));
  dirs.push(dir);
  return join(dir, "store.json");
}

it("removes the lock even if closing its descriptor fails before the action starts", async () => {
  const path = await file();
  vi.mocked(fs.open).mockImplementationOnce(async (...args) => {
    const handle = await actual.open(...args);
    const close = handle.close.bind(handle);
    handle.close = async () => { await close(); throw new Error("close failed"); };
    return handle;
  });
  const action = vi.fn(async () => "saved");
  await expect(withPreferenceFileLock(path, action, { label: "Store" })).rejects.toThrow("close failed");
  expect(action).not.toHaveBeenCalled();
  await expect(withPreferenceFileLock(path, action, { label: "Store" })).resolves.toBe("saved");
});

it("does not report an already committed action as a write failure if lock cleanup fails", async () => {
  const path = await file();
  const lock = path + ".lock";
  vi.mocked(fs.rm).mockImplementation(async (target, options) => {
    if (target === lock) throw new Error("cannot remove lock");
    await actual.rm(target, options);
  });
  await expect(withPreferenceFileLock(path, async (temp) => {
    await writePreferenceTemp(temp, "saved");
    await fs.rename(temp, path);
    return "committed";
  }, { label: "Store" })).resolves.toBe("committed");
  expect(await fs.readFile(path, "utf8")).toBe("saved");
  await expect(withPreferenceFileLock(path, async () => {}, { label: "Store" })).rejects.toThrow(`Store busy. Retry; if a writer crashed, remove ${lock}`);
});
