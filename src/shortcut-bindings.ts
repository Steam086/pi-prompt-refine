import type { KeybindingsManager, KeyId } from "@earendil-works/pi-tui";
import { canonicalShortcut, globalShortcutProblem, parseConfig, type ShortcutAction, type ShortcutConfig } from "./config.js";
import { formatBindingKey } from "./key-hints.js";
import { t } from "./i18n/index.js";

export const bindingLabels = {
  optimize: t("Refine / Open"), view: t("View Refine"),
  selectModel: t("Choose optimizer model"), cycleModel: t("Cycle optimizer model"),
  restore: t("Restore original draft"), dismiss: t("Cancel refinement"),
} satisfies Record<ShortcutAction, string>;
export const bindingActions: readonly ShortcutAction[] = Object.keys(bindingLabels) as ShortcutAction[];

export const bindingHelp = (bindings: Readonly<ShortcutConfig>) => [
  t("Settings → Interface → Keyboard shortcuts"), ...bindingActions.flatMap(action => {
    const key = bindings[action];
    return key ? [`${formatBindingKey(key)} · ${bindingLabels[action]}`] : [];
  }),
];

export function piBindingOwner(keys: KeybindingsManager, key: KeyId): string | undefined {
  const canonical = canonicalShortcut(key);
  return Object.entries(keys.getResolvedBindings()).find(([, value]) => (Array.isArray(value) ? value : [value])
    .some(bound => bound && canonicalShortcut(bound) === canonical))?.[0];
}

export function shortcutBindingProblem(bindings: Readonly<ShortcutConfig>, action: ShortcutAction, key: KeyId, keys: KeybindingsManager): string | undefined {
  const identity = canonicalShortcut(key) ?? "";
  const problem = globalShortcutProblem(identity);
  if (problem) return problem;
  const label = formatBindingKey(key);
  const duplicate = bindingActions.find(other => other !== action && bindings[other] && canonicalShortcut(bindings[other]!) === identity);
  if (duplicate) return `${label} is bound to ${bindingLabels[duplicate]}.`;
  const owner = piBindingOwner(keys, key);
  if (owner) return `${label} is bound to Pi: ${owner}.`;
  if (!/(?:^|\+)(?:ctrl|alt|super)\+/.test(identity))
    return t("Use Ctrl, Alt or Super so the shortcut does not take over ordinary editor input.");
  const parsed = parseConfig({ version: 1, shortcuts: { ...bindings, [action]: key } });
  if (parsed.warnings.length || parsed.shortcutsMigrated || canonicalShortcut(parsed.config.shortcuts[action] ?? "") !== identity)
    return `${label} is not supported for ${bindingLabels[action]}. Try a modified non-function key.`;
}
