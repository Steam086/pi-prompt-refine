import os from "node:os";
import type { KeybindingsManager, KeyId } from "@earendil-works/pi-tui";
import { canonicalShortcut, globalShortcutProblem, parseConfig, type RefineConfig, type ShortcutAction } from "./config.js";
import { formatBindingKey } from "./key-hints.js";

type BindingAction = ShortcutAction | "preferencesKey";
export type EditableShortcutAction = "optimize" | "preferencesKey";
export type ShortcutBindings = Readonly<Record<ShortcutAction, KeyId | null> & { preferencesKey?: KeyId | null }>;
export const bindingLabels = {
  optimize: "Refine / Open", view: "View Refine", preferencesKey: "Preferences",
  selectModel: "Choose optimizer model", cycleModel: "Cycle optimizer model",
  restore: "Restore original draft", dismiss: "Cancel refinement",
} satisfies Record<BindingAction, string>;
const bindingActions = Object.keys(bindingLabels) as BindingAction[];

export const bindingsFrom = (config: Pick<RefineConfig, "shortcuts" | "preferencesKey">): ShortcutBindings =>
  ({ ...config.shortcuts, preferencesKey: config.preferencesKey });
export const bindingConfig = ({ preferencesKey, ...shortcuts }: ShortcutBindings) => ({ preferencesKey, shortcuts });
export const bindingHelp = (bindings: ShortcutBindings) => [
  "Settings → Keyboard shortcuts", ...bindingActions.flatMap(action => {
    const key = bindings[action];
    return key ? [`${formatBindingKey(key)} · ${bindingLabels[action]}`] : [];
  }),
];

export function piBindingOwner(keys: KeybindingsManager, key: KeyId): string | undefined {
  const canonical = canonicalShortcut(key);
  return Object.entries(keys.getResolvedBindings()).find(([, value]) => (Array.isArray(value) ? value : [value])
    .some(bound => bound && canonicalShortcut(bound) === canonical))?.[0];
}

export function resolvePreferenceShortcut(bindings: ShortcutBindings, keys: KeybindingsManager): { key: KeyId | null; problem?: string } {
  const { preferencesKey, ...shortcuts } = bindings;
  if (preferencesKey === null) return { key: null };
  const candidates: KeyId[] = preferencesKey ? [preferencesKey] : os.platform() === "darwin" ? ["ctrl+q", "alt+p"] : ["alt+p"];
  const problems: string[] = [];
  for (const key of candidates) {
    const identity = canonicalShortcut(key) ?? "";
    const duplicate = Object.entries(shortcuts).find(([, bound]) => bound && canonicalShortcut(bound) === identity)?.[0] as ShortcutAction | undefined;
    const owner = piBindingOwner(keys, key);
    const problem = globalShortcutProblem(identity) ?? (duplicate ? `Also bound to ${bindingLabels[duplicate]}.` :
      owner ? `Also bound to Pi: ${owner}.` : undefined);
    if (!problem) return { key };
    problems.push(`${formatBindingKey(key)}: ${problem}`);
  }
  return { key: null, problem: problems.join(" ") };
}

export function shortcutBindingProblem(bindings: ShortcutBindings, action: EditableShortcutAction, key: KeyId, keys: KeybindingsManager): string | undefined {
  const identity = canonicalShortcut(key) ?? "";
  const problem = globalShortcutProblem(identity);
  if (problem) return problem;
  const label = formatBindingKey(key);
  const duplicate = bindingActions.find(other => other !== action && bindings[other] && canonicalShortcut(bindings[other]!) === identity);
  if (duplicate) return `${label} is bound to ${bindingLabels[duplicate]}.`;
  const owner = piBindingOwner(keys, key);
  if (owner) return `${label} is bound to Pi: ${owner}.`;
  if (!/(?:^|\+)(?:ctrl|alt|super)\+/.test(identity))
    return "Use Ctrl, Alt or Super so the shortcut does not take over ordinary editor input.";
  if (identity === "ctrl+s") return "Ctrl+S is used to save in Refine.";
  const parsed = parseConfig({ version: 1, ...bindingConfig({ ...bindings, [action]: key }) });
  if (parsed.warnings.length || parsed.shortcutsMigrated || canonicalShortcut(bindingsFrom(parsed.config)[action] ?? "") !== identity)
    return `${label} is not supported for ${bindingLabels[action]}. Try a modified non-function key.`;
}
