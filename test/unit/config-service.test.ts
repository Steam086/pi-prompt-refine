import { describe, expect, it, vi } from "vitest";
import { createConfigService } from "../../src/app/config-service.js";
import { DEFAULT_CONFIG, modelKey, selectedOptimizationPrompt, type ConfigReader } from "../../src/config.js";
import { deferred, flushPromises } from "../support/helpers.js";

const optimizer = { provider: "local", id: "optimizer" };
const comparison = { provider: "other", id: "comparison" };

function fixture() {
  const unsaved = vi.fn();
  const writes = [deferred<void>(), deferred<void>(), deferred<void>(), deferred<void>()];
  let index = 0;
  const write = vi.fn((_snapshot: ReturnType<ConfigReader>) => writes[index++]!.promise);
  const config = createConfigService(DEFAULT_CONFIG, { defaultSystemPrompt: "Default policy", write, changed: () => {}, unsaved });
  return { config, writes, write, unsaved };
}

describe("configuration ownership", () => {
  it("renames an active prompt in the same snapshot as its selection and rejects stale or duplicate edits", async () => {
    const write = vi.fn(async (_snapshot: ReturnType<ConfigReader>) => {});
    const initial = { ...DEFAULT_CONFIG, systemPrompt: "Legacy policy", activeOptimizationPrompt: "First",
      optimizationPrompts: [{ name: "First", instructions: "First policy" }, { name: "Second", instructions: "Second policy" }] };
    const config = createConfigService(initial, { defaultSystemPrompt: "Built-in", write, changed: () => {}, unsaved: () => {} });
    const original = config.read();
    expect(await config.updateOptimizationPrompt(original, {
      kind: "save", previousName: "First", preset: { name: "Second", instructions: "Duplicate" },
    })).toBe("invalid");
    expect(await config.updateOptimizationPrompt(original, {
      kind: "save", previousName: "First", preset: { name: "Renamed", instructions: "New policy" },
    })).toBe("saved");
    expect(write.mock.calls[0]![0]).toMatchObject({
      systemPrompt: "Legacy policy", activeOptimizationPrompt: "Renamed",
      optimizationPrompts: [{ name: "Renamed", instructions: "New policy" }, initial.optimizationPrompts[1]],
    });
    expect(await config.updateOptimizationPrompt(original, { kind: "select", name: "Second" })).toBe("stale");
    expect(await config.updateOptimizationPrompt(config.read(), { kind: "select", name: null })).toBe("saved");
    expect(selectedOptimizationPrompt(config.read())).toBeUndefined();
    expect(await config.updateOptimizationPrompt(config.read(), { kind: "select", name: undefined })).toBe("saved");
    expect(selectedOptimizationPrompt(config.read())).toBe("Legacy policy");
    expect(write).toHaveBeenCalledTimes(3);
  });

  it("serializes interleaved optimizer, comparison and Settings writes with their accepted snapshots", async () => {
    const { config, writes, write, unsaved } = fixture();
    const initial = config.read();
    const selected = config.setOptimizer(optimizer, "high", "high");
    const remembered = config.rememberComparisonThinking(comparison, "medium");
    const settings = config.saveContext({ instructions: "off", tree: true, skills: true, maxDraftChars: 200 });
    const policy = config.saveSystemPrompt(undefined, "Custom policy");
    expect(config.optimizerState()).toEqual({ version: 2, persistence: "pending" });
    expect(config.rememberComparisonThinking(comparison, "medium")).toBeUndefined();
    expect(config.read().maxDraftChars).toBe(200);
    expect(config.read().systemPrompt).toBe("Custom policy");
    expect(initial.maxDraftChars).toBe(DEFAULT_CONFIG.maxDraftChars);
    expect(initial.projectContext.tree.enabled).toBe(false);
    expect(Object.isFrozen(initial.projectContext.tree.exclude)).toBe(true);
    expect(Object.isFrozen(config.read().modelThinkingLevels)).toBe(true);

    await flushPromises();
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]![0].modelThinkingLevels).toEqual({ [modelKey(optimizer)]: "high" });
    writes[0]!.reject(new Error("write failed"));
    expect(await selected).toBe(false);
    expect(unsaved).toHaveBeenCalledExactlyOnceWith("failed");
    expect(config.optimizerState()).toEqual({ version: 2, persistence: "pending" });
    expect(write).toHaveBeenCalledTimes(2);
    expect(write.mock.calls[1]![0].modelThinkingLevels[modelKey(comparison)]).toBe("medium");
    expect(write.mock.calls[1]![0].maxDraftChars).toBe(initial.maxDraftChars);
    writes[1]!.resolve(undefined);
    expect(await remembered).toBe(true);
    expect(config.optimizerState()).toEqual({ version: 2, persistence: "persisted" });
    expect(write.mock.calls[2]![0].systemPrompt).toBeUndefined();
    writes[2]!.resolve(undefined);
    expect(await settings).toBe(true);
    expect(write.mock.calls[3]![0]).toEqual(config.read());
    writes[3]!.resolve(undefined);
    expect(await policy).toBe("saved");
    expect(await config.flush()).toBe(true);
    expect(write).toHaveBeenCalledTimes(4);
  });

  it("carries only successfully saved shortcuts into later writes and keeps runtime bindings unchanged", async () => {
    const { config, writes, write } = fixture();
    const shortcuts = config.shortcutSettings;
    const original = shortcuts.active;
    const edited = { ...original, optimize: "alt+r", preferencesKey: null } as const;
    const first = shortcuts.save(edited);
    const second = config.setOptimizer(optimizer, "high", "high");
    const failed = shortcuts.save(original);
    const fourth = config.saveSystemPrompt(undefined, "New policy");
    expect(shortcuts.saved()).toBe(original);
    writes[0]!.resolve(undefined);
    expect(await first).toBe(true);
    expect(shortcuts.saved()).toEqual(edited);
    writes[1]!.resolve(undefined);
    await second;
    writes[2]!.reject(new Error("disk full"));
    expect(await failed).toBe(false);
    writes[3]!.resolve(undefined);
    await fourth;
    expect(write.mock.calls.map(([snapshot]) => snapshot.shortcuts.optimize)).toEqual(["alt+r", "alt+r", original.optimize, "alt+r"]);
    expect(shortcuts.saved()).toEqual(edited);
    expect(config.read().shortcuts.optimize).toBe(original.optimize);
    expect(config.read().preferencesKey).toBe(original.preferencesKey);
  });

  it("keeps a newer optimizer pending until its write settles and reports failure without rolling back", async () => {
    const { config, writes } = fixture();
    const older = config.setOptimizer(optimizer, "high", "high");
    const newer = config.setOptimizer(comparison, undefined, "off", { model: optimizer, thinking: "high" });
    writes[0]!.resolve(undefined);
    expect(await older).toBe(true);
    expect(config.optimizerState()).toEqual({ version: 3, persistence: "pending" });
    writes[1]!.reject(new Error("write failed"));
    expect(await newer).toBe(false);
    expect(config.optimizerState()).toEqual({ version: 3, persistence: "failed" });
    expect(config.read()).toMatchObject({ model: comparison, thinkingLevel: undefined,
      modelThinkingLevels: { [modelKey(optimizer)]: "high", [modelKey(comparison)]: "off" } });
  });

  it("rejects stale policy edits and distinguishes memory-only changes when writing is blocked", async () => {
    const unsaved = vi.fn();
    const config = createConfigService(DEFAULT_CONFIG, { defaultSystemPrompt: "Default policy", changed: () => {}, unsaved });
    expect(await config.saveSystemPrompt(undefined, "Default policy")).toBe("unchanged");
    expect(await config.saveSystemPrompt(undefined, "Updated policy")).toBe("memory-only");
    expect(await config.saveSystemPrompt(undefined, "Older editor")).toBe("stale");
    expect(await config.saveSystemPrompt("Updated policy", "  ")).toBe("empty");
    expect(config.read().systemPrompt).toBe("Updated policy");
    expect(config.optimizerState()).toEqual({ version: 1, persistence: "blocked" });
    expect(unsaved).toHaveBeenCalledExactlyOnceWith("blocked");
  });
});
