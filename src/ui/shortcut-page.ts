import { isKeyRelease, parseKey, wrapTextWithAnsi, type KeybindingsManager, type KeyId } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { sanitizeTerminalText } from "../presentation.js";
import { DEFAULT_CONFIG } from "../config.js";
import { discardKeyHints, fittingKeyHints, type KeyHint } from "../key-hints.js";
import { focusLabel, panelConfirmation, panelHeader, workspaceTabs, type PanelLayout } from "../panel-layout.js";
import { bindingActions, bindingLabels, bindingProblem, bindingsFrom, piBindingOwner, type ShortcutBindings } from "../shortcut-bindings.js";

export interface ShortcutSettings {
  active: ShortcutBindings;
  saved(): ShortcutBindings;
  save(next: ShortcutBindings): Promise<boolean>;
}

export class ShortcutPage {
  private draft: ShortcutBindings;
  private cursor = 0;
  private recording = false;
  private candidate?: KeyId;
  private discard = false;
  private saving = false;
  private notice = "";
  private error = false;
  private disposed = false;

  constructor(private readonly settings: ShortcutSettings, private readonly keys: KeybindingsManager,
    private readonly back: () => void, private readonly redraw: () => void) {
    this.draft = { ...settings.saved() };
  }
  dispose() { this.disposed = true; }
  private get action() { return bindingActions[this.cursor]!; }
  private get dirty() { return bindingActions.some(action => this.draft[action] !== this.settings.saved()[action]); }

  private stage(value: KeyId | null) {
    const problem = bindingProblem(this.draft, this.action, value, this.keys);
    if (problem) { this.notice = problem; this.error = true; return; }
    this.draft = { ...this.draft, [this.action]: value };
    this.recording = false;
    this.candidate = undefined;
    this.notice = "";
  }
  private async save() {
    if (!this.dirty) return;
    this.saving = true;
    const ok = await this.settings.save(this.draft).catch(() => false);
    if (this.disposed) return;
    this.saving = false;
    this.error = !ok;
    const pending = bindingActions.some(action => this.draft[action] !== this.settings.active[action]);
    this.notice = ok ? pending ? "Saved. Run /reload to apply." : "Saved. Active bindings unchanged."
      : "Not saved. Check prompt-refine.json and retry.";
    this.redraw();
  }
  input(data: string, refineKey: boolean) {
    if (this.disposed || this.saving || isKeyRelease(data)) return;
    const key = parseKey(data) as KeyId | undefined;
    this.notice = "";
    this.error = false;
    if (this.recording) {
      if (key === "escape") { this.recording = false; this.candidate = undefined; }
      else if (key === "enter" && this.candidate) this.stage(this.candidate);
      else {
        const problem = key ? bindingProblem(this.draft, this.action, key, this.keys) : "Unrecognized key.";
        this.candidate = problem ? undefined : key;
        this.notice = problem ?? `Received ${key}. Press Enter to use it.`;
        this.error = !!problem;
      }
    } else if (this.discard) {
      if (key === "y") { this.back(); return; }
      if (key === "escape" || key === "n") this.discard = false;
    } else if (refineKey || key === "escape" || key === "q" || this.keys.matches(data, "tui.select.cancel")) {
      if (this.dirty) this.discard = true;
      else { this.back(); return; }
    } else if (this.keys.matches(data, "tui.select.up") || this.keys.matches(data, "tui.select.down")) {
      this.cursor = (this.cursor + (this.keys.matches(data, "tui.select.up") ? -1 : 1) + bindingActions.length) % bindingActions.length;
    } else if (key === "ctrl+s") void this.save();
    else if (key === "d") this.stage(null);
    else if (key === "r") this.stage(bindingsFrom(DEFAULT_CONFIG)[this.action]);
    else if (key === "enter" || key === "space") this.recording = true;
    this.redraw();
  }

  render(layout: PanelLayout, theme: Theme): string[] {
    const saved = this.settings.saved();
    const active = this.settings.active;
    const action = this.action;
    const value = (key: KeyId | null) => key ?? "Unbound";
    const pending = bindingActions.some(a => saved[a] !== active[a]);
    const border = (line: string) => theme.fg("borderMuted", line);
    if (this.discard) return panelConfirmation(layout, theme.fg("text", theme.bold("Discard unsaved shortcuts?")),
      discardKeyHints(layout.innerWidth, theme), [], border);
    const status = this.saving ? "Saving…" : this.notice ||
      (this.recording ? "Press a new key combination." : this.dirty ? "Unsaved shortcut changes" : pending ? "Saved · /reload pending" : "Changes take effect after /reload.");
    const hints: KeyHint[] = this.recording
      ? [["Esc", "Cancel"], ...(this.candidate ? [["Enter", "Use key"] as const] : [])]
      : [["Esc", "Back"], ["Ctrl+S", "Save"], ["Enter", "Record"], ["d", "Disable"], ["r", "Default"], ["↑↓", "Move"]];
    const narrow = layout.innerWidth < 32;
    const compact = hints.map(([key, label]): KeyHint => [key === "Ctrl+S" ? "^S" : key === "Enter" ? "↵" : key,
      layout.innerWidth < 18 && key === "Esc" ? "" : label]);
    const footer = fittingKeyHints(this.saving ? [] : narrow ? compact : hints, layout.innerWidth, theme, narrow ? " " : " · ");
    const feedback = theme.fg(this.error ? "warning" : "muted", sanitizeTerminalText(status));
    const chrome = panelHeader(layout, [theme.fg("text", theme.bold("Keyboard shortcuts"))], workspaceTabs(layout, "Settings", theme), footer);
    const height = chrome.layout.bodyHeight;
    const current = active[action];
    const owner = current && piBindingOwner(this.keys, current);
    const loaded = !owner ? `Active: ${value(current)}` : action === "preferencesKey" ? "Active: Disabled (Pi conflict)"
      : `Loaded: ${current} (also bound to ${owner}; check /hotkeys)`;
    const info = [...wrapTextWithAnsi(feedback, layout.innerWidth),
      ...wrapTextWithAnsi(theme.fg("muted", `${loaded} · Saved: ${value(saved[action])}`), layout.innerWidth)];
    const room = Math.max(1, height - info.length);
    const start = Math.max(0, this.cursor - room + 1);
    const rows = bindingActions.slice(start, start + room).map(a => focusLabel(theme, layout.innerWidth,
      `${bindingLabels[a]}: ${value(this.draft[a])}${this.draft[a] !== saved[a] ? " *" : saved[a] !== active[a] ? " (after /reload)" : ""}`, a === action));
    return chrome.render([...rows, ...info], border);
  }
}
