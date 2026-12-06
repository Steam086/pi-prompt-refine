import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUILTIN_PREFERENCES, PREFERENCE_MAX_BYTES, PreferenceStore } from "../../src/preference-store.js";
import { composeRevision, preferenceValidation, searchPreferences, selectPreference, type PreferenceMetadata, type RevisionPreference } from "../../src/revision-preferences.js";

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "refine-preferences-")); dirs.push(dir);
  const agent = join(dir, "agent"); const cwd = join(dir, "project");
  await mkdir(cwd); await mkdir(agent);
  return { dir, cwd, agent, global: join(agent, "prompt-refine-preferences.json"), project: join(cwd, ".pi", "prompt-refine-preferences.json"),
    store: new PreferenceStore(agent, cwd) };
}

describe("revision preference snapshots", () => {
  it("preserves literal bodies/order and composes selected-only or free-only requests", () => {
    const entry = { id: "a", version: 1, scope: "project" as const, name: "Not sent", body: "  Keep\t中文\n" };
    const selected = selectPreference(entry);
    entry.body = "changed later";
    expect(composeRevision([selected], "\nFree text\n")).toBe("Saved editing requirements (manually selected):\n  Keep\t中文\n\n\nCurrent user instructions:\n\nFree text\n");
    expect(composeRevision([selected], " \n")).toBe("Saved editing requirements (manually selected):\n  Keep\t中文\n");
    expect(composeRevision([], "Free")).toBe("Free");
    expect(composeRevision([], " \n")).toBe("");
    selected.body = "Temporary";
    expect(selected.sourceBody).toBe("  Keep\t中文\n");
    expect(entry.body).toBe("changed later");
  });
});

describe("preference persistence", () => {
  it("persists usage globally, isolates project identities and serializes concurrent selections", async () => {
    const f = await setup();
    const global = await f.store.save("global", { name: "Global", body: "G" });
    const project = await f.store.save("project", { name: "Project", body: "P" });
    const peer = new PreferenceStore(f.agent, f.cwd);
    await Promise.all([f.store.recordSelection(global), peer.recordSelection(global), peer.recordSelection(project)]);
    expect((await new PreferenceStore(f.agent, f.cwd).load()).usage).toEqual({ [`global:${global.id}`]: 2, [`project:${project.id}`]: 1 });
    const other = join(f.dir, "other"); await mkdir(other);
    const otherStore = new PreferenceStore(f.agent, other);
    await mkdir(join(other, ".pi"));
    await writeFile(join(other, ".pi", "prompt-refine-preferences.json"), await readFile(f.project));
    expect((await otherStore.load()).usage).toEqual({ [`global:${global.id}`]: 2 });
    expect((await stat(join(f.agent, "prompt-refine-preference-usage.json"))).mode & 0o777).toBe(0o600);
  });

  it("keeps library and defaults usable when the usage file cannot be read, and preserves the original", async () => {
    const f = await setup();
    const entry = await f.store.save("global", { name: "A", body: "B" });
    const path = join(f.agent, "prompt-refine-preference-usage.json");
    for (const content of ["invalid", '{"version":2,"counts":{}}', '{"version":1,"counts":[]}', " ".repeat(PREFERENCE_MAX_BYTES + 1)]) {
      await writeFile(path, content);
      const library = await f.store.setGlobalDefault(entry, true);
      expect(library).toMatchObject({ entries: [entry], errors: {}, globalDefaults: [`global:${entry.id}`],
        usageError: expect.stringContaining(path) });
      expect(library.usage).toBeUndefined();
      expect(f.store.getDefaultPreferences()).toMatchObject([{ id: entry.id }]);
      await expect(f.store.recordSelection(entry)).rejects.toThrow("reset ranking");
      expect(await readFile(path, "utf8")).toBe(content);
    }
    const target = join(f.agent, "target.json");
    await rm(path);
    await writeFile(target, '{"version":1,"counts":{}}');
    await symlink(target, path);
    expect((await f.store.load()).usageError).toBeTruthy();
    await expect(f.store.recordSelection(entry)).rejects.toMatchObject({ code: "ELOOP" });
    expect(await readFile(target, "utf8")).toBe('{"version":1,"counts":{}}');
  });

  it("reads valid counts beside invalid rows, and only cleans the file on an explicit count write", async () => {
    const f = await setup();
    const first = await f.store.save("global", { name: "First", body: "A" });
    const second = await f.store.save("global", { name: "Second", body: "B" });
    const firstKey = `global:${first.id}`, secondKey = `global:${second.id}`;
    const path = join(f.agent, "prompt-refine-preference-usage.json");
    const original = JSON.stringify({ version: 1, counts: { "builtin:some_id": 3, [firstKey]: 7, [secondKey]: -1,
      "project:not-hashed": 2, "global:unsafe": Number.MAX_SAFE_INTEGER + 1, "global:fractional": 1.5,
      "global:string": "3", "builtin:saturated": Number.MAX_SAFE_INTEGER } });
    await writeFile(path, original);
    expect(await f.store.load()).toEqual({ entries: [first, second], errors: {}, usage: { [firstKey]: 7 } });
    expect(await readFile(path, "utf8")).toBe(original);
    const pending = f.store.recordSelection(second);
    // Loading in the same repository must see the registered write without awaiting it at the call site.
    expect((await f.store.load()).usage).toEqual({ [firstKey]: 7, [secondKey]: 1 });
    await pending;
    await f.store.recordSelection({ scope: "builtin", id: "saturated", version: 1, name: "Full", body: "C" });
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
      version: 1, counts: { [firstKey]: 7, [secondKey]: 1, "builtin:saturated": Number.MAX_SAFE_INTEGER },
    });
  });

  it("trims an at-limit v1 ledger by recency and scope without dropping other projects wholesale", async () => {
    const f = await setup();
    const shared = await f.store.save("global", { name: "Shared", body: "A" });
    const project = await f.store.save("project", { name: "Local", body: "B" });
    const partition = createHash("sha256").update(await realpath(f.cwd)).digest("hex");
    const localKey = `project-${partition}:${project.id}`, sharedKey = `global:${shared.id}`;
    const obsolete = Array.from({ length: 4700 }, (_, i) => [`project-${"a".repeat(64)}:${String(i).padStart(80, "x")}`, 1] as const);
    const oldShared = Array.from({ length: 1024 }, (_, i) => [`builtin:old-${i}`, 1] as const);
    const anotherProject = `project-${"b".repeat(64)}:separate`;
    const path = join(f.agent, "prompt-refine-preference-usage.json");
    const legacy = JSON.stringify({ version: 1, counts: Object.fromEntries([
      [localKey, 5], ...obsolete, [anotherProject, 9], ...oldShared, [sharedKey, 7],
    ]) }, null, 2);
    await writeFile(path, legacy.padEnd(PREFERENCE_MAX_BYTES, " "));
    expect((await f.store.load()).usage).toEqual({ [`project:${project.id}`]: 5, [sharedKey]: 7 });
    expect((await stat(path)).size).toBe(PREFERENCE_MAX_BYTES);

    await f.store.recordSelection(project);
    const counts = JSON.parse(await readFile(path, "utf8")).counts as Record<string, number>;
    expect(Object.keys(counts).filter((key) => key.startsWith("project-"))).toHaveLength(3072);
    expect(Object.keys(counts).filter((key) => !key.startsWith("project-"))).toHaveLength(1024);
    expect(counts).toMatchObject({ [localKey]: 6, [sharedKey]: 7, [anotherProject]: 9, [obsolete.at(-1)![0]]: 1 });
    expect(counts).not.toHaveProperty(obsolete[0]![0]);
    expect(counts).not.toHaveProperty(oldShared[0]![0]);
    expect((await stat(path)).size).toBeLessThan(PREFERENCE_MAX_BYTES);
  });

  it("diagnoses and preserves a residual usage lock until the user can safely remove it", async () => {
    const f = await setup();
    const entry = await f.store.save("global", { name: "A", body: "B" });
    await f.store.recordSelection(entry);
    const lock = join(f.agent, "prompt-refine-preference-usage.json.lock");
    const selection = `global:${entry.id}`;
    await writeFile(lock, "writer");
    await expect(f.store.recordSelection(entry)).rejects.toThrow(`remove ${lock} only after confirming no writer is active`);
    expect(await readFile(lock, "utf8")).toBe("writer");
    expect((await f.store.load()).usage).toEqual({ [selection]: 1 });
    await rm(lock);
    await f.store.recordSelection(entry);
    expect((await f.store.load()).usage).toEqual({ [selection]: 2 });
  });
  it("isolates cwd libraries, shares global entries, and resolves cwd symlinks", async () => {
    const f = await setup();
    expect(await f.store.load()).toEqual({ entries: [], errors: {} });
    const project = await f.store.save("project", { name: "Same", body: "Project" });
    const global = await f.store.save("global", { name: "Same", body: "Global" });
    const alias = join(f.dir, "alias"); await symlink(f.cwd, alias);
    expect((await new PreferenceStore(f.agent, alias).load()).entries).toEqual([project, global]);
    const other = join(f.dir, "other"); await mkdir(other);
    expect((await new PreferenceStore(f.agent, other).load()).entries).toEqual([global]);
    expect((await stat(f.global)).mode & 0o777).toBe(0o600);
  });
  it("rejects stale edits/deletes and leaves selected snapshots unchanged", async () => {
    const f = await setup(); const peer = new PreferenceStore(f.agent, f.cwd);
    const original = await f.store.save("global", { name: "A", body: "Original" });
    const selected = selectPreference(original);
    const changed = await peer.save("global", { name: "B", body: "Changed" }, original);
    expect(changed.version).toBe(2);
    await expect(f.store.save("global", { name: "A", body: "Lost update" }, original)).rejects.toThrow("changed or was deleted");
    await expect(f.store.remove(original)).rejects.toThrow("changed or was deleted");
    expect((await f.store.load()).entries).toEqual([changed]);
    await peer.remove(changed);
    expect(selected.body).toBe("Original");
    expect((await f.store.load()).entries).toEqual([]);
  });
  it("points version-limit recovery at Add without modifying the source", async () => {
    const f = await setup();
    const source: RevisionPreference = { id: "limit", version: Number.MAX_SAFE_INTEGER, scope: "global", name: "A", body: "Original" };
    const { scope: _, ...stored } = source;
    const content = JSON.stringify({ version: 1, entries: [stored] });
    await writeFile(f.global, content);
    await expect(f.store.save("global", { name: "A", body: "Edited" }, source)).rejects.toThrow("Use Add and copy the text into a new entry");
    expect(await readFile(f.global, "utf8")).toBe(content);
    // Add has no expected source, so it creates a new identity at version 1.
    const added = await f.store.save("global", { name: "Copy", body: source.body });
    expect(added.id).not.toBe(source.id); expect(added.version).toBe(1);
    expect((await f.store.load()).entries).toEqual([source, added]);
  });
  it("serializes competing writers without losing either creation on retry", async () => {
    const f = await setup(); const peer = new PreferenceStore(f.agent, f.cwd);
    const values = [{ name: "One", body: "First" }, { name: "Two", body: "Second" }];
    const attempts = await Promise.allSettled([f.store.save("global", values[0]!), peer.save("global", values[1]!)]);
    for (let i = 0; i < attempts.length; i++) {
      const result = attempts[i]!;
      if (result.status === "rejected") {
        expect(result.reason.message).toContain("Library busy");
        await peer.save("global", values[i]!);
      }
    }
    expect((await f.store.load()).entries.map((entry) => entry.name).sort()).toEqual(["One", "Two"]);
  });
  it("never overwrites corrupt, unsupported, oversized or symlinked libraries", async () => {
    const f = await setup();
    for (const content of ["broken", '{"version":3,"entries":[]}', " ".repeat(PREFERENCE_MAX_BYTES + 1),
      JSON.stringify({ version: 1, entries: [{ id: "x", version: 0, name: "Bad", body: "Bad" }] })]) {
      await writeFile(f.global, content);
      const library = await f.store.load();
      expect(library.errors.global).toBeTruthy(); expect(library.errors.project).toBeUndefined();
      await expect(f.store.save("global", { name: "No", body: "Overwrite" })).rejects.toThrow();
      expect(await readFile(f.global, "utf8")).toBe(content);
    }
    const target = join(f.agent, "target.json"); await writeFile(target, '{"version":1,"entries":[]}');
    await rm(f.global); await symlink(target, f.global);
    await expect(f.store.save("global", { name: "No", body: "Overwrite" })).rejects.toThrow();
    expect(await readFile(target, "utf8")).toBe('{"version":1,"entries":[]}');
  });
  it("retains an occupied lock and makes failed validation/IO recoverable", async () => {
    const f = await setup();
    await writeFile(`${f.global}.lock`, "existing writer");
    await expect(f.store.save("global", { name: "A", body: "B" })).rejects.toThrow("Library busy");
    expect(await readFile(`${f.global}.lock`, "utf8")).toBe("existing writer");
    await rm(`${f.global}.lock`);
    await expect(f.store.save("global", { name: "A", body: " " })).rejects.toThrow("Instruction");
    const saved = await f.store.save("global", { name: "A", body: "B" });
    await expect(f.store.save("project", { name: "A", body: "B" }, saved)).rejects.toThrow("Use Add and copy the text into a new entry in the other scope");
    expect((await f.store.load()).entries).toEqual([saved]);
  });
});

describe("shipped preferences", () => {
  it("ships the manual builtins and English starter without selecting any by default", async () => {
    const f = await setup();
    const store = new PreferenceStore(f.agent, f.cwd, BUILTIN_PREFERENCES);
    const { entries, errors } = await store.load({ initializeStarters: true });
    expect(errors).toEqual({});
    expect(entries.filter(entry => entry.scope === "global").map(entry => entry.name)).toEqual(["Translate Prompt to English"]);
    const builtins = entries.filter(entry => entry.scope === "builtin");
    expect(Object.fromEntries(builtins.map(entry => [entry.id, entry.metadata?.kind]))).toEqual({
      "domain-terminology": "result", "review-points": "result", "what-changed": "result",
    });
    for (const entry of entries) {
      expect(entry).toMatchObject({ version: 1, metadata: { activation: "manual" } });
      expect(preferenceValidation(entry), entry.name).toBeUndefined();
      expect([entry.name, entry.body, entry.metadata?.description].join("\n"), entry.name).not.toMatch(/\p{Script=Han}/u);
    }
    expect(store.getDefaultPreferences()).toEqual([]);
  });

  it("initializes only the missing global library and respects edits and an intentionally empty library", async () => {
    const f = await setup();
    const project = await f.store.save("project", { name: "Project preference", body: "Project only" });
    const projectBefore = await readFile(f.project, "utf8");
    expect(await f.store.load()).toEqual({ entries: [project], errors: {} });
    await expect(stat(f.global)).rejects.toMatchObject({ code: "ENOENT" });
    const { entries, errors, projectOverrides } = await f.store.load({ initializeStarters: true });
    const starters = entries.slice(1);
    expect(entries[0]).toEqual(project);
    expect(starters.map(({ name, metadata }) => [name, metadata?.kind, metadata?.activation])).toEqual([
      ["Translate Prompt to English", "rewrite", "manual"],
    ]);
    expect(starters.every(({ scope }) => scope === "global")).toBe(true);
    expect(starters[0]!.id).not.toBe("translate-prompt-to-english");
    expect(errors).toEqual({});
    expect(projectOverrides).toBeUndefined();
    expect((await stat(f.global)).mode & 0o777).toBe(0o600);
    expect(await readFile(f.project, "utf8")).toBe(projectBefore);
    expect(f.store.getDefaultPreferences()).toEqual([]);

    const edited = await f.store.save("global", { name: "My version", body: "Use my preference." }, starters[0]!);
    const remove = [edited, ...starters.slice(1)];
    expect((await f.store.load({ initializeStarters: true })).entries).toEqual([project, ...remove]);
    for (const entry of remove) await f.store.remove(entry);
    expect((await f.store.load({ initializeStarters: true })).entries).toEqual([project]);
  });

  it("preserves existing bytes, even if the global library is empty or unreadable", async () => {
    const f = await setup();
    const store = new PreferenceStore(f.agent, f.cwd, BUILTIN_PREFERENCES);
    for (const content of ['{ "version": 1, "entries": [] }', 'not a valid library']) {
      await writeFile(f.global, content);
      const { entries, errors } = await store.load({ initializeStarters: true });
      expect(entries).toEqual(BUILTIN_PREFERENCES);
      expect(store.getDefaultPreferences()).toEqual([]);
      expect(Boolean(errors.global)).toBe(content.startsWith("not"));
      expect(await readFile(f.global, "utf8")).toBe(content);
    }
    await rm(f.global); await symlink(join(f.dir, "missing.json"), f.global);
    expect((await store.load({ initializeStarters: true })).errors.global).toBeTruthy();
    await expect(readFile(f.global, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("initializes just once across competing startup attempts and leaves an existing lock alone", async () => {
    const f = await setup();
    const peer = new PreferenceStore(f.agent, f.cwd);
    await writeFile(`${f.global}.lock`, "existing writer");
    expect(await f.store.load({ initializeStarters: true })).toEqual({ entries: [], errors: {} });
    expect(await readFile(`${f.global}.lock`, "utf8")).toBe("existing writer");
    await rm(`${f.global}.lock`);
    const attempts = await Promise.all([f.store, peer].map((store) => store.load({ initializeStarters: true })));
    const entries = (await f.store.load()).entries;
    expect(entries).toHaveLength(1);
    for (const attempt of attempts) {
      expect(attempt.errors).toEqual({});
      if (attempt.entries.length) expect(attempt.entries).toEqual(entries);
    }
    expect((await peer.load({ initializeStarters: true })).entries).toEqual(entries);
  });
});

describe("typed preferences", () => {
  const metadata: PreferenceMetadata = { kind: "rewrite", description: "并列问题条目化", activation: "manual" };
  const entry: RevisionPreference = { id: "structured", version: 1, scope: "global", name: "Structure", body: "Keep literal 中文\tcommands.", metadata };

  it("drops retired task presets and custom task entries while keeping surviving identities and defaults", async () => {
    const f = await setup();
    const store = new PreferenceStore(f.agent, f.cwd, BUILTIN_PREFERENCES);
    const note = BUILTIN_PREFERENCES.find(entry => entry.id === "domain-terminology")!;
    const rewrite = await store.save("global", { name: entry.name, body: entry.body, metadata });
    const project = await store.save("project", { name: "Keep paths", body: "Keep file paths unchanged." });
    const retired = ["minimal-changes", "verify-results", "plan-only", "long-running-task", "evidence-based"].map(id => `builtin:${id}`);
    for (const path of [f.global, f.project]) {
      const previous = JSON.parse(await readFile(path, "utf8"));
      previous.entries.push({ id: "old-task", name: "Old task", body: "Do not reuse this body.", version: 1,
        metadata: { ...metadata, kind: "task" } });
      await writeFile(path, JSON.stringify(previous));
    }
    const rewriteKey = `global:${rewrite.id}`;
    const noteKey = `builtin:${note.id}`;
    const globalDefaults = join(f.agent, "prompt-refine-global-preference-defaults.json");
    const projectDefaults = join(f.cwd, ".pi", "prompt-refine-preference-defaults.json");
    const usage = join(f.agent, "prompt-refine-preference-usage.json");
    await writeFile(globalDefaults, JSON.stringify({ version: 1, preferences: [...retired, noteKey, rewriteKey, "global:old-task"] }));
    await writeFile(projectDefaults, JSON.stringify({ version: 2, overrides: [
      ...retired.map(key => ({ key, enabled: true })), { key: noteKey, enabled: false }, { key: "project:old-task", enabled: true },
    ] }));
    await writeFile(usage, JSON.stringify({ version: 1, counts: {
      ...Object.fromEntries(retired.map(key => [key, 100])), [noteKey]: 3, [rewriteKey]: 2, "global:old-task": 4,
    } }));
    const paths = [f.global, f.project, globalDefaults, projectDefaults, usage];
    const before = await Promise.all(paths.map(path => readFile(path, "utf8")));

    const loaded = await store.load({ initializeStarters: true });
    expect(loaded.entries).toEqual([project, rewrite, ...BUILTIN_PREFERENCES]);
    expect(loaded.errors).toMatchObject({
      globalDefaults: expect.stringContaining("1 global default"), projectDefaults: expect.stringContaining("1 project default"),
    });
    expect(loaded.usage).toEqual({ [noteKey]: 3, [rewriteKey]: 2 });
    expect(store.getDefaultPreferences(new Map([["global:old-task", true], ["project:old-task", true], [retired[0]!, true]])))
      .toEqual([{ ...selectPreference(rewrite), selectionSource: "global-default" }]);
    expect(await Promise.all(paths.map(path => readFile(path, "utf8")))).toEqual(before);

    await store.save("global", { name: rewrite.name, body: rewrite.body, metadata }, rewrite);
    await store.save("project", { name: project.name, body: project.body }, project);
    expect(await readFile(f.global, "utf8")).not.toContain("old-task");
    expect(await readFile(f.project, "utf8")).not.toContain("old-task");
    await store.setGlobalDefault({ scope: "global", id: "old-task", version: 1, name: "", body: "" }, false);
    await store.setProjectDefault({ scope: "project", id: "old-task", version: 1, name: "", body: "" }, undefined);
    await store.recordSelection(note);
    expect(JSON.parse(await readFile(globalDefaults, "utf8")).preferences).toEqual([noteKey, rewriteKey]);
    expect(JSON.parse(await readFile(projectDefaults, "utf8")).overrides).toEqual([{ key: noteKey, enabled: false }]);
    expect(Object.keys(JSON.parse(await readFile(usage, "utf8")).counts)).toEqual([rewriteKey, "global:old-task", noteKey]);
    expect((await store.load()).errors).toEqual({});
  });

  it("loads the reorganized preset catalog through the production reader", async () => {
    const f = await setup();
    await writeFile(f.global, await readFile(new URL("../../examples/prompt-refine-preferences.json", import.meta.url), "utf8"));
    const library = await f.store.load();
    expect(library.errors).toEqual({});
    expect(library.entries).toMatchObject([{ id: "translate-prompt-to-english", version: 2,
      metadata: { kind: "rewrite", activation: "manual" } }]);
    const translate = library.entries[0]!;
    expect(translate.body).toContain("including non-English literals");
    expect(translate.body).toContain("an English prompt does not imply a request for an English answer");
  });

  it("round-trips v2 metadata, preserves it in old-style edits and isolates pending writes/snapshots", async () => {
    const f = await setup();
    const value = { name: entry.name, body: entry.body, metadata: structuredClone(metadata) };
    const pending = f.store.save("global", value);
    value.metadata.description = "mutated while awaiting IO";
    const saved = await pending;
    expect(saved.metadata).toEqual(metadata);
    expect(JSON.parse(await readFile(f.global, "utf8")).version).toBe(2);
    const selected = selectPreference(saved);
    saved.metadata!.description = "mutated after selection";
    expect(selected.metadata).toEqual(metadata);
    const fresh = (await f.store.load()).entries[0]!;
    const edited = await f.store.save("global", { name: "Renamed", body: fresh.body }, fresh);
    expect(edited.metadata).toEqual(metadata);
    const external = JSON.parse(await readFile(f.global, "utf8"));
    external.entries[0].metadata.description = "External concurrent edit";
    await writeFile(f.global, JSON.stringify(external));
    await expect(f.store.remove(edited)).rejects.toThrow("changed or was deleted");
  });

  it.each([false, true])("freezes nested delete expectations before IO (stale source: %s)", async (stale) => {
    const f = await setup();
    const saved = await f.store.save("global", { name: entry.name, body: entry.body, metadata: structuredClone(metadata) });
    const changedMetadata: PreferenceMetadata = { kind: "result", description: "Changed after delete started", activation: "manual" };
    if (stale) {
      const external = JSON.parse(await readFile(f.global, "utf8"));
      external.entries[0].metadata = changedMetadata;
      await writeFile(f.global, JSON.stringify(external));
    }
    const before = await readFile(f.global, "utf8");
    const pending = f.store.remove(saved);
    // mutate() must await path/lock IO before comparing. The caller still owns saved.
    Object.assign(saved.metadata!, changedMetadata);
    if (stale) {
      // Mutating a stale expectation to match disk must not bypass conflict checks.
      await expect(pending).rejects.toThrow("changed or was deleted");
      expect(await readFile(f.global, "utf8")).toBe(before);
    } else {
      await expect(pending).resolves.toBeUndefined();
      expect((await f.store.load()).entries).toEqual([]);
    }
  });

  it("rejects malformed metadata without overwriting the library", async () => {
    const f = await setup();
    for (const invalid of ["serialized JSON", null, { ...metadata, kind: "unknown" }, { ...metadata, description: "" },
      { ...metadata, match: "guess" }, { ...metadata, activation: "unknown" }, { ...metadata, activation: "auto" },
      { ...metadata, kind: "task", activation: "auto", match: "always" }, { ...metadata, typo: true }]) {
      const content = JSON.stringify({ version: 2, entries: [{ ...entry, metadata: invalid }] });
      await writeFile(f.global, content);
      expect((await f.store.load()).errors.global).toBeTruthy();
      await expect(f.store.save("global", { name: "New", body: "New" })).rejects.toThrow();
      expect(await readFile(f.global, "utf8")).toBe(content);
    }
  });

  it("labels manually selected purposes without sending names/descriptions", () => {
    const note = { ...entry, id: "ambiguities", body: "Explain ambiguities.", metadata: { kind: "result", description: "歧义", activation: "manual" } as const };
    const composed = composeRevision([selectPreference(entry), selectPreference(note)], "Remove only repeated wording.");
    expect(composed).toBe(`Prompt rewriting instructions (manually selected):\n${entry.body}\n\nResult note instructions (manually selected):\n${note.body}\n\nCurrent user instructions:\nRemove only repeated wording.`);
    expect(composed).not.toContain(metadata.description);
    expect(searchPreferences([entry], "并列")).toEqual([entry]);
  });

  it.each(["always", "parallel", "sequence"])("loads legacy %s entries as manual without rewriting until an explicit save", async (match) => {
    const f = await setup();
    const content = JSON.stringify({ version: 2, entries: [{ ...entry, metadata: { ...metadata, activation: "auto", match } }] });
    await writeFile(f.global, content);
    const library = await f.store.load();
    expect(library.errors).toEqual({});
    expect(library.entries).toEqual([entry]);
    expect(await readFile(f.global, "utf8")).toBe(content);
    const selected = selectPreference(library.entries[0]!);
    expect(composeRevision([selected], "")).toBe(`Prompt rewriting instructions (manually selected):\n${entry.body}`);
    const updated = await f.store.save("global", { name: "Renamed", body: entry.body }, library.entries[0]);
    expect(updated).toMatchObject({ id: entry.id, version: 2, metadata });
    const stored = JSON.parse(await readFile(f.global, "utf8")).entries[0];
    expect(stored.metadata).toEqual(metadata);
    expect(stored.metadata).not.toHaveProperty("match");
    await f.store.remove(updated);
    expect((await f.store.load()).entries).toEqual([]);
  });

  it("rejects attempts to save new automatic preferences and leaves existing libraries intact", async () => {
    const f = await setup();
    await f.store.save("global", { name: entry.name, body: entry.body, metadata });
    const original = await readFile(f.global, "utf8");
    const invalid = { name: "Auto", body: "Must not be adopted", metadata: { ...metadata, activation: "auto", match: "always" } };
    await expect(f.store.save("global", invalid as unknown as Parameters<PreferenceStore["save"]>[1])).rejects.toThrow("manually");
    expect(await readFile(f.global, "utf8")).toBe(original);
  });
});
