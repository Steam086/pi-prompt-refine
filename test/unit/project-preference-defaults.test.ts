import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BUILTIN_PREFERENCES, PreferenceStore } from "../../src/preference-store.js";
import { PreferenceDefaultsFile } from "../../src/preference-defaults.js";
import { composeRevision, preferenceKey, selectPreference } from "../../src/revision-preferences.js";

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))); });
async function setup() {
  const dir = await mkdtemp(join(tmpdir(), "refine-defaults-")); dirs.push(dir);
  const agent = join(dir, "agent"), cwd = join(dir, "project");
  await mkdir(agent); await mkdir(cwd); await mkdir(join(cwd, ".pi"));
  return { dir, agent, cwd, path: join(cwd, ".pi", "prompt-refine-preference-defaults.json"), store: new PreferenceStore(agent, cwd) };
}

describe("project preference defaults", () => {
  it("resolves built-in defaults without creating user libraries and permits a separately editable copy", async () => {
    const f = await setup();
    const store = new PreferenceStore(f.agent, f.cwd, BUILTIN_PREFERENCES);
    const preset = (await store.load()).entries.find(entry => entry.id === "domain-terminology")!;
    expect(preset).toMatchObject({ scope: "builtin", metadata: { kind: "result" } });
    expect(store.getDefaultPreferences()).toEqual([]);
    await store.setProjectDefault(preset, true);
    const resumed = new PreferenceStore(f.agent, f.cwd, BUILTIN_PREFERENCES);
    await resumed.load();
    expect(resumed.getDefaultPreferences().map(preferenceKey)).toEqual(["builtin:domain-terminology"]);
    await expect(readFile(join(f.agent, "prompt-refine-preferences.json"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(resumed.remove(preset)).rejects.toThrow("read-only");
    const copy = await resumed.save("project", { name: preset.name, body: "Describe the open question.", metadata: preset.metadata });
    expect((await resumed.load()).entries.filter(entry => entry.name === preset.name)).toEqual([copy, preset]);
    await resumed.setProjectDefault(preset, false);
    expect(resumed.getDefaultPreferences()).toEqual([]);
  });

  it("skips defaults for the retired intent note while retaining explicitly saved copies", async () => {
    const f = await setup();
    const store = new PreferenceStore(f.agent, f.cwd, BUILTIN_PREFERENCES);
    const copy = await store.save("global", { name: "In Your Own Words", body: "Restate the goal.",
      metadata: { kind: "result", activation: "manual", description: "My saved copy" } });
    const key = "builtin:in-your-own-words";
    const globalPath = join(f.agent, "prompt-refine-global-preference-defaults.json");
    const global = { version: 1, preferences: [key, preferenceKey(copy)] };
    const project = { version: 2, overrides: [{ key, enabled: true }] };
    await writeFile(globalPath, JSON.stringify(global));
    await writeFile(f.path, JSON.stringify(project));

    const library = await store.load();
    expect(library.entries.some(entry => preferenceKey(entry) === key)).toBe(false);
    expect(store.getDefaultPreferences().map(preferenceKey)).toEqual([preferenceKey(copy)]);
    expect(JSON.parse(await readFile(globalPath, "utf8"))).toEqual(global);
    expect(JSON.parse(await readFile(f.path, "utf8"))).toEqual(project);
  });
  it("persists ordered references to both scopes per real cwd without changing libraries or selected snapshots", async () => {
    const f = await setup();
    const a = await f.store.save("global", { name: "Shared", body: "Keep literals." });
    const b = await f.store.save("project", { name: "Local", body: "Keep task scope." });
    const selected = [selectPreference(a)];
    const libraryBefore = await readFile(join(f.agent, "prompt-refine-preferences.json"), "utf8");
    await f.store.setProjectDefault(b, true); await f.store.setProjectDefault(a, true);
    expect(selected).toEqual([selectPreference(a)]);
    expect(await readFile(join(f.agent, "prompt-refine-preferences.json"), "utf8")).toBe(libraryBefore);
    expect(JSON.parse(await readFile(f.path, "utf8"))).toEqual({ version: 2, overrides: [{ key: preferenceKey(b), enabled: true }, { key: preferenceKey(a), enabled: true }] });
    expect((await stat(f.path)).mode & 0o777).toBe(0o600);
    const alias = join(f.dir, "alias"); await symlink(f.cwd, alias);
    const resumed = new PreferenceStore(f.agent, alias); await resumed.load();
    const defaults = resumed.getDefaultPreferences();
    expect(defaults.map(preferenceKey)).toEqual([preferenceKey(b), preferenceKey(a)]);
    expect(composeRevision(defaults, "")).toContain("Saved editing requirements (project default):\nKeep task scope.");
    defaults[0]!.body = "Caller mutation";
    expect(resumed.getDefaultPreferences()[0]!.body).toBe(b.body);
    const other = join(f.dir, "other"); await mkdir(other);
    const isolated = new PreferenceStore(f.agent, other); await isolated.load();
    expect(isolated.getDefaultPreferences()).toEqual([]);
    await resumed.setProjectDefault(a, false);
    expect((await f.store.load()).projectOverrides).toEqual([{ key: preferenceKey(b), enabled: true }]);
  });

  it("uses refreshed library bodies for future drafts, deduplicates content, and skips deleted sources", async () => {
    const f = await setup();
    const a = await f.store.save("project", { name: "A", body: "Original" });
    const duplicate = await f.store.save("global", { name: "Copy", body: "Original" });
    await f.store.setProjectDefault(a, true); await f.store.setProjectDefault(duplicate, true);
    expect(f.store.getDefaultPreferences()).toHaveLength(1);
    const frozen = f.store.getDefaultPreferences();
    const edited = await f.store.save("project", { name: "A", body: "Changed" }, a);
    await f.store.load();
    expect(f.store.getDefaultPreferences().map((entry) => entry.body)).toEqual(["Changed", "Original"]);
    expect(frozen[0]!.body).toBe("Original");
    await f.store.remove(edited);
    expect((await f.store.load()).errors.projectDefaults).toContain("unavailable or deleted");
    expect(f.store.getDefaultPreferences().map(preferenceKey)).toEqual([preferenceKey(duplicate)]);
    await expect(f.store.setProjectDefault(edited, true)).rejects.toThrow("unavailable or deleted");
    await f.store.setProjectDefault(edited, false);
    expect((await f.store.load()).errors).toEqual({});
  });

  it.each(["global", "project"] as const)("retains concurrent %s toggles and occupied locks, with a bounded selection", async (scope) => {
    const f = await setup();
    const path = scope === "global" ? join(f.agent, "prompt-refine-global-preference-defaults.json") : f.path;
    const peers = [new PreferenceDefaultsFile(path, scope), new PreferenceDefaultsFile(path, scope)];
    const keys = ["global:a", "builtin:b"];
    const results = await Promise.allSettled(peers.map((store, i) => store.set(keys[i]!, true)));
    for (const [index, result] of results.entries()) {
      if (result.status === "rejected") {
        expect(result.reason.message).toContain("busy");
        await peers[index]!.set(keys[index]!, true);
      }
    }
    expect([...(await peers[0]!.load()).keys()].sort()).toEqual([...keys].sort());
    await writeFile(`${path}.lock`, "other writer");
    await expect(peers[0]!.set("global:c", true)).rejects.toThrow("busy");
    expect(await readFile(`${path}.lock`, "utf8")).toBe("other writer");
    await rm(`${path}.lock`);
    const preferences = Array.from({ length: 50 }, (_, i) => `global:item-${i}`);
    await writeFile(path, JSON.stringify({ version: 1, preferences }));
    await expect(peers[0]!.set("global:extra", true)).rejects.toThrow("at most 50");
    expect([...(await peers[0]!.load()).keys()]).toEqual(preferences);
    await peers[0]!.set(preferences[0]!, undefined);
    await peers[0]!.set("global:extra", true);
  });

  it("reports corrupt, unsupported, oversized and symlinked defaults without overwriting them or breaking the library", async () => {
    const f = await setup();
    const entry = await f.store.save("global", { name: "A", body: "Body" });
    for (const content of ["broken", JSON.stringify({ version: 2, preferences: [] }), " ".repeat(16_385),
      JSON.stringify({ version: 1, preferences: ["unknown:id"] }), JSON.stringify({ version: 1, preferences: ["global:a", "global:a"] })]) {
      await writeFile(f.path, content);
      expect((await f.store.load()).entries).toEqual([entry]);
      expect((await f.store.load()).errors.projectDefaults).toBeTruthy();
      expect(f.store.getDefaultPreferences()).toEqual([]);
      await expect(f.store.setProjectDefault(entry, true)).rejects.toThrow();
      expect(await readFile(f.path, "utf8")).toBe(content);
    }
    const target = join(f.dir, "target.json"); await writeFile(target, '{"version":1,"preferences":[]}');
    await rm(f.path); await symlink(target, f.path);
    await expect(f.store.setProjectDefault(entry, true)).rejects.toThrow();
    expect(await readFile(target, "utf8")).toBe('{"version":1,"preferences":[]}');
  });
});

describe("defaults shared through the agent directory", () => {
  it("layers project exceptions over global order without changing another project or a captured snapshot", async () => {
    const f = await setup();
    const cwdB = join(f.dir, "project-b"); await mkdir(cwdB);
    const projectA = new PreferenceStore(f.agent, f.cwd, BUILTIN_PREFERENCES);
    const projectB = new PreferenceStore(f.agent, cwdB, BUILTIN_PREFERENCES);
    const builtin = BUILTIN_PREFERENCES[1]!;
    const shared = await projectA.save("global", { name: "Shared", body: "Keep the examples" });
    const local = await projectA.save("project", { name: "Local", body: "Include tests" });
    const globalPath = join(f.agent, "prompt-refine-global-preference-defaults.json");
    const old = JSON.stringify({ version: 1, preferences: [preferenceKey(local)] });
    await writeFile(f.path, old);
    await projectA.setGlobalDefault(builtin, true); await projectA.setGlobalDefault(shared, true);
    expect(await readFile(f.path, "utf8")).toBe(old);
    const globalBefore = await readFile(globalPath, "utf8");
    expect(JSON.parse(globalBefore)).toEqual({ version: 1, preferences: [preferenceKey(builtin), preferenceKey(shared)] });
    expect((await stat(globalPath)).mode & 0o777).toBe(0o600);
    await expect(projectA.setGlobalDefault(local, true)).rejects.toThrow("project preference");
    const captured = projectA.getDefaultPreferences();
    expect(captured.map(({ name, selectionSource }) => [name, selectionSource])).toEqual([
      [builtin.name, "global-default"], [shared.name, "global-default"], [local.name, "project-default"],
    ]);
    expect(composeRevision(captured, "")).toContain(`Saved editing requirements (global default):\n${shared.body}`);
    await projectA.setProjectDefault(builtin, false);
    expect(projectA.getDefaultPreferences().map(preferenceKey)).toEqual([preferenceKey(shared), preferenceKey(local)]);
    expect(await readFile(globalPath, "utf8")).toBe(globalBefore);
    await projectB.load();
    expect(projectB.getDefaultPreferences().map(preferenceKey)).toEqual([preferenceKey(builtin), preferenceKey(shared)]);
    await expect(stat(join(cwdB, ".pi"))).rejects.toMatchObject({ code: "ENOENT" });
    const inherited = await projectA.setProjectDefault(builtin, true);
    expect(inherited.projectOverrides).toEqual([{ key: preferenceKey(local), enabled: true }]);
    await projectB.setGlobalDefault(builtin, false); await projectA.load();
    expect(projectA.getDefaultPreferences().map(preferenceKey)).toEqual([preferenceKey(shared), preferenceKey(local)]);
    expect(captured.map(preferenceKey)).toEqual([preferenceKey(builtin), preferenceKey(shared), preferenceKey(local)]);
  });

  it.each([true, false])("preserves a project %s exception across global changes until a matching value restores inheritance", async (initial) => {
    const f = await setup(); const store = new PreferenceStore(f.agent, f.cwd, BUILTIN_PREFERENCES);
    const entry = BUILTIN_PREFERENCES[0]!;
    await store.setGlobalDefault(entry, !initial);
    await store.setProjectDefault(entry, initial);
    const projectBefore = await readFile(f.path, "utf8");
    await store.setGlobalDefault(entry, initial);
    expect(await readFile(f.path, "utf8")).toBe(projectBefore);
    expect((await store.load()).projectOverrides).toEqual([{ key: preferenceKey(entry), enabled: initial }]);
    await store.setProjectDefault(entry, !initial);
    expect(store.getDefaultPreferences().length).toBe(initial ? 0 : 1);
    expect((await store.setProjectDefault(entry, initial)).projectOverrides).toBeUndefined();
    await store.setGlobalDefault(entry, !initial);
    expect(store.getDefaultPreferences().length).toBe(initial ? 0 : 1);
  });

  it.each([true, false])("preserves explicit Project %s even when it matches Global", async (enabled) => {
    const f = await setup(); const store = new PreferenceStore(f.agent, f.cwd, BUILTIN_PREFERENCES);
    const entry = BUILTIN_PREFERENCES[0]!;
    await store.setGlobalDefault(entry, enabled);
    const saved = await store.setProjectDefault(entry, enabled, { explicit: true });
    expect(saved.projectOverrides).toEqual([{ key: preferenceKey(entry), enabled }]);
    await store.setGlobalDefault(entry, !enabled);
    expect(store.getDefaultPreferences().map((item) => item.selectionSource)).toEqual(enabled ? ["project-default"] : []);
    await store.setProjectDefault(entry, undefined, { explicit: true });
    expect(store.getDefaultPreferences().map((item) => item.selectionSource)).toEqual(enabled ? [] : ["global-default"]);
  });

  it("reports and removes missing references separately, including an explicit Off", async () => {
    const f = await setup(); const entry = await f.store.save("global", { name: "Gone", body: "Original" });
    await f.store.setGlobalDefault(entry, true); await f.store.setProjectDefault(entry, false);
    await f.store.remove(entry);
    expect((await f.store.load()).errors).toMatchObject({ globalDefaults: expect.stringContaining("Remove in Preferences → Defaults"), projectDefaults: expect.stringContaining("Remove in Preferences → Defaults") });
    expect(f.store.getDefaultPreferences()).toEqual([]);
    await expect(f.store.setGlobalDefault(entry, true)).rejects.toThrow("unavailable or deleted");
    expect((await f.store.setProjectDefault(entry, undefined)).errors).toEqual({ globalDefaults: expect.stringContaining("unavailable or deleted") });
    expect((await f.store.setGlobalDefault(entry, false)).errors).toEqual({});
  });

  it("keeps divergent files and their errors independent, and never replaces corrupt or symlinked global defaults", async () => {
    const f = await setup(); const store = new PreferenceStore(f.agent, f.cwd, BUILTIN_PREFERENCES);
    const entry = BUILTIN_PREFERENCES[0]!; const path = join(f.agent, "prompt-refine-global-preference-defaults.json");
    const invalid = JSON.stringify({ version: 1, preferences: ["project:local"] });
    await writeFile(path, invalid); await writeFile(f.path, "bad project file");
    const errors = (await store.load()).errors;
    expect(errors).toMatchObject({ projectDefaults: expect.stringContaining("project defaults"), globalDefaults: expect.stringContaining("global defaults") });
    await expect(store.setGlobalDefault(entry, false)).rejects.toThrow();
    expect(await readFile(path, "utf8")).toBe(invalid);
    await rm(f.path);
    await store.setProjectDefault(entry, true);
    expect(store.getDefaultPreferences()[0]?.selectionSource).toBe("project-default");
    await rm(path); await symlink(f.path, path);
    const localBefore = await readFile(f.path, "utf8");
    await expect(store.setGlobalDefault(entry, true)).rejects.toThrow();
    expect(await readFile(f.path, "utf8")).toBe(localBefore);
    await rm(path); await writeFile(f.path, "bad project file");
    await store.setGlobalDefault(entry, true);
    expect(store.getDefaultPreferences()[0]?.selectionSource).toBe("global-default");
    expect(await readFile(f.path, "utf8")).toBe("bad project file");
  });
});
