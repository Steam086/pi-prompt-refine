import type { KeybindingsManager, KeyId } from "@earendil-works/pi-tui";
import { canonicalShortcut, globalShortcutProblem, parseConfig, type RefineConfig, type ShortcutAction } from "./config.js";

type BindingAction = ShortcutAction | "preferencesKey";
export type EditableShortcutAction = "optimize" | "preferencesKey";
export type ShortcutBindings = Readonly<Record<BindingAction, KeyId | null>>;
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
  "Settings → Keyboard shortcuts", ...bindingActions.filter(action => bindings[action])
    .map(action => `${bindings[action]} · ${bindingLabels[action]}`),
];

export function piBindingOwner(keys: KeybindingsManager, key: KeyId): string | undefined {
  const canonical = canonicalShortcut(key);
  return Object.entries(keys.getResolvedBindings()).find(([, value]) => (Array.isArray(value) ? value : [value])
    .some(bound => bound && canonicalShortcut(bound) === canonical))?.[0];
}

export function shortcutBindingProblem(bindings: ShortcutBindings, action: EditableShortcutAction, key: KeyId, keys: KeybindingsManager): string | undefined {
  const identity = canonicalShortcut(key) ?? "";
  const problem = globalShortcutProblem(identity);
  if (problem) return problem;
  const duplicate = bindingActions.find(other => other !== action && bindings[other] && canonicalShortcut(bindings[other]!) === identity);
  if (duplicate) return `${key} is bound to ${bindingLabels[duplicate]}.`;
  const owner = piBindingOwner(keys, key);
  if (owner) return `${key} is bound to Pi: ${owner}.`;
  if (!/(?:^|\+)(?:ctrl|alt|super)\+/.test(identity))
    return "Use Ctrl, Alt or Super so the shortcut does not take over ordinary editor input.";
  if (identity === "ctrl+s") return "ctrl+s is used to save in Refine.";
  const parsed = parseConfig({ version: 1, ...bindingConfig({ ...bindings, [action]: key }) });
  if (parsed.warnings.length || parsed.shortcutsMigrated || canonicalShortcut(bindingsFrom(parsed.config)[action] ?? "") !== identity)
    return `${key} is not supported for ${bindingLabels[action]}. Try a modified non-function key.`;
}
