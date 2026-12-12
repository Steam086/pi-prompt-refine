import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { DEFAULT_CONFIG, modelKey, validOptimizationPromptName, type ConfigReader, type ContextSettings, type ModelRef,
  type OptimizationPromptConfig, type OptimizationPromptPreset, type RefineConfig, type ShortcutConfig } from "../config.js";
import { immutable } from "../immutable.js";
import type { OptimizerDto } from "./api.js";

export type OptimizationPromptChange =
  | { kind: "select"; name: string | null | undefined }
  | { kind: "save"; previousName?: string; preset: OptimizationPromptPreset };

type HistoryConfig = Readonly<RefineConfig["context"]>;

function historySettings(context: HistoryConfig) {
  return {
    historyEnabled: context.maxMessages > 0 && context.maxChars > 0,
    maxMessages: context.maxMessages || context.resumeMaxMessages || DEFAULT_CONFIG.context.maxMessages,
    historyMaxChars: context.maxChars || DEFAULT_CONFIG.context.maxChars,
  };
}

function historyConfig(context: HistoryConfig, selected: ContextSettings): HistoryConfig {
  const current = historySettings(context);
  const enabled = selected.historyEnabled ?? current.historyEnabled;
  const maxMessages = selected.maxMessages ?? current.maxMessages;
  const maxChars = selected.historyMaxChars ?? current.historyMaxChars;
  // Leave legacy opt-outs (including maxChars = 0) untouched on unrelated saves.
  if (enabled === current.historyEnabled && maxMessages === current.maxMessages && maxChars === current.historyMaxChars) return context;
  if (enabled) return { maxMessages, maxChars };
  return { maxMessages: 0, maxChars, resumeMaxMessages: maxMessages };
}

export function createConfigService(initial: RefineConfig, deps: {
  defaultSystemPrompt: string;
  write?(snapshot: ReturnType<ConfigReader>): Promise<void>;
  changed(): void;
  unsaved(reason: "blocked" | "failed"): void;
}) {
  let config: ReturnType<ConfigReader> = immutable(structuredClone(initial));
  let version = 1;
  const initialPersistence = deps.write ? "persisted" : "blocked";
  let optimizerSave: { pending: number; persistence: OptimizerDto["persistence"] } = { pending: 0, persistence: initialPersistence };
  let queue = Promise.resolve(true);

  const active = config.shortcuts;
  let savedBindings = active;

  function persist(snapshot: ReturnType<ConfigReader>, replacement?: Readonly<ShortcutConfig>): Promise<boolean> {
    const write = deps.write;
    if (!write) {
      deps.changed();
      if (!replacement) deps.unsaved("blocked");
      return Promise.resolve(false);
    }

    const optimizer = optimizerSave;
    optimizer.pending++;
    if (optimizer.persistence !== "persisted") optimizer.persistence = "pending";
    // Enqueue the accepted snapshot before notifying readers. A later write can
    // also persist the current optimizer, since each write saves the whole config.
    const saved = queue.then(async () => {
      // Later full-config writes carry the last successful shortcut edit, never a failed one.
      await write(immutable({ ...snapshot, shortcuts: replacement ?? savedBindings }));
      if (replacement) savedBindings = replacement;
      return true;
    }).catch(() => false);
    queue = saved;
    const settled = saved.then((persisted) => {
      optimizer.pending--;
      if (persisted) optimizer.persistence = "persisted";
      else if (!optimizer.pending && optimizer.persistence !== "persisted") optimizer.persistence = "failed";
      deps.changed();
      if (!persisted && !replacement) deps.unsaved("failed");
      return persisted;
    });
    deps.changed();
    return settled;
  }

  function apply(next: ReturnType<ConfigReader>) {
    config = immutable(next);
    return persist(config);
  }

  return {
    shortcutSettings: { active, saved: () => savedBindings, save: (next: Readonly<ShortcutConfig>) => persist(config, immutable({ ...next })) },
    read: (): ReturnType<ConfigReader> => config,
    contextSettings(): ContextSettings {
      const { context, projectContext, maxOutputTokens, timeoutMs, maxDraftChars,
        quickPreviewNotes, workspaceSize, generateSessionTitle, desktopNotifications } = config;
      return {
        instructions: !projectContext.instructionsEnabled ? "off" : projectContext.instructionsOnFollowUp ? "always" : "first",
        tree: projectContext.tree.enabled, skills: projectContext.skillsEnabled, enabled: projectContext.enabled,
        referencedDirectories: projectContext.referencedDirectories.enabled,
        ...historySettings(context), maxOutputTokens, timeoutMs, maxDraftChars,
        quickPreviewNotes, workspaceSize, generateSessionTitle, desktopNotifications,
      };
    },
    optimizerState: () => ({ version, persistence: optimizerSave.persistence }),
    setOptimizer(model: ModelRef, override: ModelThinkingLevel | undefined, effective: ModelThinkingLevel,
      previous?: { model: ModelRef; thinking: ModelThinkingLevel }): Promise<boolean> {
      if (model.provider !== config.model?.provider || model.id !== config.model?.id || override !== config.thinkingLevel) version++;
      optimizerSave = { pending: 0, persistence: deps.write ? "pending" : "blocked" };
      const remembered = { ...config.modelThinkingLevels };
      if (previous) remembered[modelKey(previous.model)] ??= previous.thinking;
      remembered[modelKey(model)] = effective;
      return apply({ ...config, model: { ...model }, thinkingLevel: override, modelThinkingLevels: remembered });
    },
    async saveSystemPrompt(expected: string | undefined, text: string): Promise<"stale" | "empty" | "unchanged" | "saved" | "memory-only"> {
      if (config.systemPrompt !== expected) return "stale";
      if (!text.trim()) return "empty";
      if (text === (expected ?? deps.defaultSystemPrompt)) return "unchanged";
      const activeOptimizationPrompt = expected === undefined && config.activeOptimizationPrompt === null
        ? undefined : config.activeOptimizationPrompt;
      return await apply({ ...config, systemPrompt: text, activeOptimizationPrompt }) ? "saved" : "memory-only";
    },
    async updateOptimizationPrompt(expected: OptimizationPromptConfig, change: OptimizationPromptChange):
      Promise<"stale" | "invalid" | "unchanged" | "saved" | "memory-only"> {
      if (expected.optimizationPrompts !== config.optimizationPrompts || expected.systemPrompt !== config.systemPrompt
        || expected.activeOptimizationPrompt !== config.activeOptimizationPrompt) return "stale";
      const presets = config.optimizationPrompts ?? [];
      const active = config.activeOptimizationPrompt;
      if (change.kind === "select") {
        const { name } = change;
        if (typeof name === "string" && !presets.some((preset) => preset.name === name)) return "invalid";
        if (name === active || active === undefined && !config.systemPrompt && name === null) return "unchanged";
        return await apply({ ...config, activeOptimizationPrompt: name }) ? "saved" : "memory-only";
      }
      const { previousName, preset: { instructions } } = change;
      const name = change.preset.name.trim();
      if (!validOptimizationPromptName(name) || !instructions.trim()) return "invalid";
      const previous = presets.find((preset) => preset.name === previousName);
      if (previousName !== undefined && !previous) return "stale";
      if (presets.some((preset) => preset !== previous && preset.name === name)) return "invalid";
      if (previous?.name === name && previous.instructions === instructions) return "unchanged";
      const preset = { name, instructions };
      const optimizationPrompts = previous ? presets.map((entry) => entry === previous ? preset : entry) : [...presets, preset];
      const activeOptimizationPrompt = previous && active === previous.name ? name : active;
      return await apply({ ...config, optimizationPrompts, activeOptimizationPrompt }) ? "saved" : "memory-only";
    },
    saveContext(selected: ContextSettings): Promise<boolean> {
      const { projectContext, context } = config;
      return apply({ ...config,
        projectContext: {
          ...projectContext,
          enabled: selected.enabled ?? projectContext.enabled,
          instructionsEnabled: selected.instructions !== "off",
          instructionsOnFollowUp: selected.instructions === "off" ? projectContext.instructionsOnFollowUp : selected.instructions === "always",
          skillsEnabled: selected.skills,
          tree: { ...projectContext.tree, enabled: selected.tree },
          referencedDirectories: { ...projectContext.referencedDirectories, enabled: selected.referencedDirectories ?? projectContext.referencedDirectories.enabled },
        },
        context: historyConfig(context, selected),
        maxOutputTokens: selected.maxOutputTokens ?? config.maxOutputTokens,
        timeoutMs: selected.timeoutMs ?? config.timeoutMs,
        maxDraftChars: selected.maxDraftChars ?? config.maxDraftChars,
        quickPreviewNotes: selected.quickPreviewNotes ?? config.quickPreviewNotes,
        workspaceSize: selected.workspaceSize ?? config.workspaceSize,
        generateSessionTitle: selected.generateSessionTitle ?? config.generateSessionTitle,
        desktopNotifications: selected.desktopNotifications ?? config.desktopNotifications,
      });
    },
    flush: () => queue,
  };
}
