import type { KeybindingsManager, KeyId } from "@earendil-works/pi-tui";
import { canonicalShortcut, parseConfig, type RefineConfig, type ShortcutAction } from "./config.js";

export type BindingAction = ShortcutAction | "preferencesKey";
export type ShortcutBindings = Readonly<Record<BindingAction, KeyId | null>>;
export const bindingLabels = {
  optimize: "Refine / Open", view: "View Refine", preferencesKey: "Preferences (in Refine)",
  selectModel: "Choose optimizer model", cycleModel: "Cycle optimizer model",
  restore: "Restore original draft", dismiss: "Cancel refinement",
} satisfies Record<BindingAction, string>;
export const bindingActions = Object.keys(bindingLabels) as BindingAction[];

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

export function bindingProblem(bindings: ShortcutBindings, action: BindingAction, key: KeyId | null, keys: KeybindingsManager): string | undefined {
  if (!key) return;
  const identity = canonicalShortcut(key);
  const duplicate = bindingActions.find(other => other !== action && bindings[other] && canonicalShortcut(bindings[other]!) === identity);
  if (duplicate) return `${key} is bound to ${bindingLabels[duplicate]}.`;
  const owner = piBindingOwner(keys, key);
  if (owner) return `${key} is bound to Pi: ${owner}.`;
  if (action !== "preferencesKey" && !/(?:^|\+)(?:ctrl|alt|super)\+/.test(identity ?? ""))
    return "Use Ctrl, Alt or Super so the shortcut does not take over ordinary editor input.";
  if (action === "optimize" && identity === "ctrl+s") return "ctrl+s is used to save in Refine.";
  const next = { ...bindings, [action]: key };
  const parsed = parseConfig({ version: 1, ...bindingConfig(next) });
  if (parsed.warnings.length || parsed.shortcutsMigrated || canonicalShortcut(bindingsFrom(parsed.config)[action] ?? "") !== identity)
    return `${key} is not supported for ${bindingLabels[action]}. Try a modified non-function key.`;
}
