import { isKeyRelease, parseKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type KeybindingsManager, type KeyId } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { stripVTControlCharacters } from "node:util";
import { DEFAULT_CONFIG } from "../config.js";
import { sanitizeTerminalText } from "../presentation.js";
import { discardKeyHints, fittingKeyHints, formatBindingKey, type KeyHint } from "../key-hints.js";
import { panelConfirmation, panelHeader, workspaceTabs, type PanelLayout } from "../panel-layout.js";
import { bindingLabels, bindingsFrom, piBindingOwner, resolvePreferenceShortcut, shortcutBindingProblem,
  type EditableShortcutAction, type ShortcutBindings } from "../shortcut-bindings.js";
import { DelayedProgress } from "./delayed-progress.js";

export interface ShortcutSettings {
  active: ShortcutBindings;
  saved(): ShortcutBindings;
  save(next: ShortcutBindings): Promise<boolean>;
}

type ShortcutMode = { kind: "browse" | "discard" } | { kind: "record"; candidate?: KeyId };

const actions = ["optimize", "preferencesKey"] as const satisfies readonly EditableShortcutAction[];
const defaults = bindingsFrom(DEFAULT_CONFIG);
const keyLabel = (key: KeyId | null) => key === null ? "Disabled" : formatBindingKey(key);

export class ShortcutPage {
  private draft: ShortcutBindings;
  private cursor = 0;
  private mode: ShortcutMode = { kind: "browse" };
  private readonly saveProgress = new DelayedProgress(() => this.redraw());
  private savedBeforeWrite?: ShortcutBindings;
  private notice?: { text: string; error?: boolean };
  private disposed = false;

  constructor(private readonly settings: ShortcutSettings, private readonly keys: KeybindingsManager,
    private readonly back: () => void, private readonly redraw: () => void) {
    this.draft = settings.saved();
  }
  private get action() { return actions[this.cursor]!; }
  private key(bindings: ShortcutBindings, action: EditableShortcutAction) {
    return action === "preferencesKey" && bindings.preferencesKey === undefined
      ? resolvePreferenceShortcut(bindings, this.keys).key : bindings[action] ?? null;
  }
  private dirty(saved: ShortcutBindings) { return actions.some(action => this.draft[action] !== saved[action]); }
  dispose() { this.disposed = true; this.saveProgress.stop(); }

  private async save(saved: ShortcutBindings) {
    this.savedBeforeWrite = saved;
    this.saveProgress.start();
    let ok: boolean;
    try { ok = await this.settings.save(this.draft); }
    catch { ok = false; }
    this.saveProgress.stop();
    this.savedBeforeWrite = undefined;
    if (this.disposed) return;
    const pending = this.dirty(this.settings.active);
    this.notice = ok ? { text: pending ? "Saved. Run /reload to apply." : "Saved." }
      : { text: "Not saved. Check prompt-refine.json and retry.", error: true };
    this.redraw();
  }

  input(data: string, refineKey: boolean) {
    if (this.disposed || this.saveProgress.active || isKeyRelease(data)) return;
    const key = parseKey(data) as KeyId | undefined;
    const saved = this.settings.saved();
    const dirty = this.dirty(saved);
    const cancel = refineKey || key === "escape" || key === "q" || this.keys.matches(data, "tui.select.cancel");
    if (this.mode.kind === "browse" && !cancel && key === "ctrl+s") {
      if (dirty) void this.save(saved);
      return;
    }
    if (this.mode.kind === "browse" && !cancel && !["enter", "space", "d", "r", "up", "down"].includes(key ?? "")) return;
    if (this.mode.kind === "record" && key === "enter" && !this.mode.candidate) return;
    this.notice = undefined;
    if (this.mode.kind === "record") {
      if (key === "escape") this.mode = { kind: "browse" };
      else if (key === "enter" && this.mode.candidate) {
        this.draft = { ...this.draft, [this.action]: this.mode.candidate };
        this.mode = { kind: "browse" };
      } else {
        const problem = data === "\t" ? "Tab is reserved by Pi. Ctrl+I can send the same input."
          : key ? shortcutBindingProblem(this.draft, this.action, key, this.keys) : "Unrecognized key.";
        this.mode.candidate = problem ? undefined : key;
        this.notice = problem ? { text: problem, error: true } : undefined;
      }
    } else if (this.mode.kind === "discard") {
      if (key === "y") { this.back(); return; }
      if (key === "escape" || key === "n") this.mode = { kind: "browse" };
    } else if (cancel) {
      if (!dirty) { this.back(); return; }
      this.mode = { kind: "discard" };
    } else if (key === "up" || key === "down") this.cursor = key === "up" ? 0 : actions.length - 1;
    else if (key === "d") this.draft = { ...this.draft, [this.action]: null };
    else if (key === "r") {
      const fallback = defaults[this.action];
      const problem = fallback && shortcutBindingProblem(this.draft, this.action, fallback, this.keys);
      if (problem) this.notice = { text: problem, error: true };
      else this.draft = { ...this.draft, [this.action]: fallback };
    } else this.mode = { kind: "record" };
    this.redraw();
  }

  render(layout: PanelLayout, theme: Theme): string[] {
    const saved = this.savedBeforeWrite ?? this.settings.saved();
    const active = this.settings.active;
    const action = this.action;
    const activeKey = this.key(active, action);
    const width = layout.innerWidth;
    const border = (line: string) => theme.fg("borderMuted", line);
    if (this.mode.kind === "discard") return panelConfirmation(layout, theme.fg("text", theme.bold("Discard unsaved shortcuts?")),
      discardKeyHints(width, theme), [], border);

    const recording = this.mode.kind === "record" ? this.mode : undefined;
    const dirty = this.dirty(saved);
    const pending = actions.some(action => saved[action] !== active[action]);
    const owner = activeKey && !recording && !dirty && !pending ? piBindingOwner(this.keys, activeKey) : undefined;
    const notice = this.saveProgress.visible ? { text: "Saving…" } : this.notice ?? (recording
      ? { text: recording.candidate ? `Received ${formatBindingKey(recording.candidate)}. Press Enter to use it.` : "Press a new key combination." }
      : dirty ? { text: "Unsaved shortcut change." }
      : pending ? { text: "Saved. Run /reload to apply." }
      : owner ? { text: `Also bound to Pi: ${owner}. Check /hotkeys.`, error: true }
      : { text: action === "optimize" ? "Open Refine or optimize a draft in Pi's editor."
        : "Choose preferences before refining the current editor draft." });
    const hints: KeyHint[] = recording
      ? [["Esc", "Cancel"], ...(recording.candidate ? [["Enter", "Use key"] as const] : [])]
      : [["Esc", "Back"], ...(dirty ? [["Ctrl+S", "Save"] as const] : []), ["Enter", "Change"],
        ["↑↓", "Select"], ...(this.draft[action] !== null ? [["d", "Disable"] as const] : []),
        ...(this.draft[action] !== defaults[action] ? [["r", "Default"] as const] : [])];
    const narrow = width < 32;
    const compact = hints.map(([key, label]): KeyHint => [key === "Ctrl+S" ? "^S" : key === "Enter" ? "↵" : key,
      width < 18 && key === "Esc" ? "" : label]);
    const footer = fittingKeyHints(narrow ? compact : hints, width, theme, narrow ? " " : " · ");
    const chrome = panelHeader(layout, [theme.fg("text", theme.bold("Keyboard shortcuts")), theme.fg("muted", "Pi editor")],
      workspaceTabs(layout, "Settings", theme), footer);

    const clip = (line: string, room: number) => stripVTControlCharacters(truncateToWidth(line, room, room > 2 ? "…" : ""));
    const rows = actions.map(entry => {
      const selected = entry === action;
      const name = width < 32 && entry === "optimize" ? "Refine" : bindingLabels[entry];
      const gap = width >= 40 ? " ".repeat(24 - visibleWidth(name) - 2) : "  ";
      const key = sanitizeTerminalText(keyLabel((selected ? recording?.candidate : undefined) ?? this.key(this.draft, entry)));
      const nameRoom = width - gap.length - Math.min(8, visibleWidth(key));
      const label = clip(`${selected ? "›" : " "} ${name}`, Math.max(1, nameRoom));
      const valueRoom = width - visibleWidth(label) - gap.length;
      const value = valueRoom > 0 ? gap + theme.fg("text", clip(key, valueRoom)) : "";
      const row = theme.fg("text", selected ? theme.bold(label) : label) + value;
      return selected ? theme.bg("selectedBg", row + " ".repeat(width - visibleWidth(row))) : row;
    });
    const feedback = wrapTextWithAnsi(sanitizeTerminalText(notice.text), width).map(line => theme.fg(notice.error ? "warning" : "muted", line));
    if (saved[action] !== active[action] && !recording && !this.saveProgress.visible) {
      feedback.push(...wrapTextWithAnsi(sanitizeTerminalText(`Current until /reload: ${keyLabel(activeKey)}`), width)
        .map(line => theme.fg("muted", line)));
    }
    const { bodyHeight } = chrome.layout;
    if (bodyHeight === 1 && (notice.error || recording || this.saveProgress.visible)) return chrome.render(feedback, border);
    const visible = bodyHeight < 3 ? [rows[this.cursor]!] : rows;
    return chrome.render(bodyHeight > feedback.length + visible.length ? [...visible, "", ...feedback] : [...visible, ...feedback], border);
  }
}
