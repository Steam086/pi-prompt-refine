import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import { MIN_REASONING_OUTPUT, outputBudget, type BudgetModel } from "./budget.js";
import { MIN_HISTORY_CHARS } from "./context.js";
import { formatCount } from "./presentation.js";
import { DEFAULT_CONFIG, type ContextSettings } from "./config.js";
export type { ContextSettings } from "./config.js";

export interface SettingsResult { message: string; persisted: boolean }

const stagedRows = {
  instructions: 0, tree: 1, skills: 2, enabled: 6, referencedDirectories: 7,
  maxMessages: 8, historyMaxChars: 9, maxOutputTokens: 10, timeoutMs: 11, maxDraftChars: 12,
  quickPreviewNotes: 13, desktopNotifications: 15, generateSessionTitle: 16, workspaceSize: 17,
  historyEnabled: 18,
} as const satisfies Record<keyof ContextSettings, number>;
export const Row = { ...stagedRows, model: 3, thinking: 4, prompt: 5, shortcuts: 14 } as const;

export interface OptimizerCapacity extends Pick<BudgetModel, "maxTokens" | "contextWindow"> {
  minimumInputTokens: number;
  thinkingLevel?: ModelThinkingLevel;
  canDisableThinking: boolean;
}

export function historyWarning(settings: ContextSettings, projectEnabled: boolean) {
  const tree = projectEnabled && settings.tree;
  if (settings.historyEnabled === false) return tree ? "History is off. Directory tree can send names on every request." : undefined;
  if (numberSettingValue(settings, "historyMaxChars") < MIN_HISTORY_CHARS) {
    return `No message fits. Set History characters to at least ${MIN_HISTORY_CHARS}.` + (tree ? " Directory tree may send names instead." : "");
  }
}

export function outputFeedback(model: OptimizerCapacity | undefined, limit: number) {
  if (!model) return;
  const { problem, outputLimit, contextWindow, minimumOutput, safetyTokens, reasoning } = outputBudget(model, limit, model.thinkingLevel);
  const minimum = formatCount(MIN_REASONING_OUTPUT);
  if (problem === "capacity") return { warning: true, text: "Missing model limits. Choose another default model." };
  if (problem === "reasoning") {
    const fix = model.maxTokens < MIN_REASONING_OUTPUT
      ? `Model cap is ${formatCount(model.maxTokens)}. Choose another model`
      : "Raise Output token limit";
    return { warning: true, text: `Thinking needs at least ${minimum} tokens. ${fix}${model.canDisableThinking ? " or turn Thinking off" : ""}.` };
  }
  if (minimumOutput + safetyTokens >= contextWindow) {
    return { warning: true, text: "No room for input after output and safety reserves. Choose a larger context window." };
  }
  if (minimumOutput + safetyTokens + model.minimumInputTokens > contextWindow) {
    return { warning: true, prompt: true, text: "No room for the rewrite prompt even without history. Shorten the policy or choose a larger context window." };
  }
  const cap = limit > outputLimit ? `Default model caps output at ${formatCount(outputLimit)} tokens.`
    : `Model maximum ${formatCount(model.maxTokens)} tokens.`;
  return { warning: false, text: cap + (reasoning ? ` Thinking needs at least ${minimum} total.` : "") };
}

export type NumberSetting = "maxMessages" | "historyMaxChars" | "maxOutputTokens" | "timeoutMs" | "maxDraftChars";
export interface NumberSettingSpec {
  field: NumberSetting;
  label: string;
  min: number;
  max: number;
  unit: string;
  scale: number;
  presets: number[];
  summary?: string;
  description: string;
  shortLabel?: string;
  shortUnit?: string;
}

export const NUMBER_SETTINGS: Record<number, NumberSettingSpec> = {
  [Row.maxMessages]: { field: "maxMessages", label: "History messages", min: 1, max: 50, unit: "messages", scale: 1,
    presets: [1, 6, 12, 24, 50], shortLabel: "Messages", shortUnit: "",
    description: "Counts visible user and assistant messages only.\nTurn off Conversation history to exclude text." },
  [Row.historyMaxChars]: { field: "historyMaxChars", label: "History characters", min: 1, max: 100000, unit: "characters", scale: 1,
    presets: [4000, 8000, 16000, 32000, 64000, 100000], shortLabel: "Chars", shortUnit: "",
    description: "Turn off Conversation history to exclude text. The budget includes role labels." },
  [Row.maxOutputTokens]: { field: "maxOutputTokens", label: "Output token limit", min: 16, max: 65536, unit: "tokens", scale: 1,
    presets: [2048, 4096, 8192, 16384, 32768, 65536], shortLabel: "Output",
    description: "Includes reasoning; capped by model capacity." },
  [Row.timeoutMs]: { field: "timeoutMs", label: "Request timeout", min: 1, max: 300, unit: "seconds", scale: 1000,
    presets: [30, 60, 120, 300], shortLabel: "Timeout", shortUnit: "s", summary: "Excludes queue time",
    description: "Starts when the request runs, not in queue. Running timers are unchanged." },
  [Row.maxDraftChars]: { field: "maxDraftChars", label: "Draft character limit", min: 1, max: 100000, unit: "characters", scale: 1,
    presets: [8000, 16000, 32000, 64000, 100000], shortLabel: "Draft", shortUnit: " chars", summary: "Drafts and revision instructions",
    description: "Oversized drafts and revision instructions are rejected, not truncated. Existing work is kept." },
};

export function defaultNumberSettingValue(field: NumberSetting): number {
  return field === "maxMessages" ? DEFAULT_CONFIG.context.maxMessages
    : field === "historyMaxChars" ? DEFAULT_CONFIG.context.maxChars : DEFAULT_CONFIG[field];
}

export function numberSettingValue(settings: ContextSettings, field: NumberSetting): number {
  return settings[field] ?? defaultNumberSettingValue(field);
}

export function parseNumberSettingValue(raw: string, spec: NumberSettingSpec): number | undefined {
  const text = raw.trim();
  const value = Number(text);
  const precision = spec.scale === 1000 ? 3 : 0;
  if (!/^\d+(?:\.\d+)?$/.test(text) || (text.split(".")[1] ?? "").replace(/0+$/, "").length > precision
    || value < spec.min || value > spec.max) return;
  return value;
}

const stagedFields = new Map<number, keyof ContextSettings>();
for (const key of Object.keys(stagedRows) as (keyof ContextSettings)[]) stagedFields.set(stagedRows[key], key);

export function settingRowDirty(selected: ContextSettings, original: ContextSettings, index: number): boolean {
  const field = stagedFields.get(index);
  return field !== undefined && selected[field] !== original[field];
}

export function settingsDirty(selected: ContextSettings, original: ContextSettings): boolean {
  return (Object.keys({ ...selected, ...original }) as (keyof ContextSettings)[]).some((key) => selected[key] !== original[key]);
}
