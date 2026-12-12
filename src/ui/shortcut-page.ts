import { isKeyRelease, parseKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type KeybindingsManager, type KeyId } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { stripVTControlCharacters } from "node:util";
import { DEFAULT_SHORTCUTS, type ShortcutAction, type ShortcutConfig } from "../config.js";
import { sanitizeTerminalText } from "../presentation.js";
import { COMPACT_HINT_WIDTH, COMPACT_SEPARATOR_WIDTH, compactKey, discardKeyHints, fittingKeyHints, formatBindingKey, hintSeparator, type KeyHint } from "../key-hints.js";
import { childTitle, panelConfirmation, focusMarker, panelHeader, workspaceTabs, type PanelLayout } from "../panel-layout.js";
import { selectionWindow } from "../selection-window.js";
import { bindingActions, bindingLabels, piBindingOwner, shortcutBindingProblem } from "../shortcut-bindings.js";
import { DelayedProgress } from "./delayed-progress.js";

export interface ShortcutSettings {
  active: Readonly<ShortcutConfig>;
  saved(): Readonly<ShortcutConfig>;
  save(next: Readonly<ShortcutConfig>): Promise<boolean>;
}

type ShortcutMode = { kind: "browse" | "discard" } | { kind: "record"; candidate?: KeyId };

const compactLabels: Record<ShortcutAction, string> = {
  optimize: "Refine", view: "View result", dismiss: "Cancel run",
  selectModel: "Choose model", cycleModel: "Cycle model", restore: "Restore draft",
};
const details: Record<ShortcutAction, string> = {
  optimize: "Open Quick or a matching preview from the Pi editor.", view: "Review the current result.",
  dismiss: "Cancel the current rewrite without changing the editor.",
  selectModel: "Choose the default optimizer model.", cycleModel: "Cycle through task models and favorites.",
  restore: "Restore the draft from before acceptance.",
};
const keyLabel = (key: KeyId | null) => key === null ? "Disabled" : formatBindingKey(key);

export class ShortcutPage {
  private draft: Readonly<ShortcutConfig>;
  private cursor = 0;
  private start = 0;
  private direction = 1;
  private mode: ShortcutMode = { kind: "browse" };
  private readonly saveProgress = new DelayedProgress(() => this.redraw());
  private savedBeforeWrite?: Readonly<ShortcutConfig>;
  private notice?: { text: string; error?: boolean };
  private disposed = false;

  constructor(private readonly settings: ShortcutSettings, private readonly keys: KeybindingsManager,
    private readonly back: () => void, private readonly redraw: () => void) {
    this.draft = settings.saved();
  }
  private get action() { return bindingActions[this.cursor]!; }
  private dirty(saved: Readonly<ShortcutConfig>) { return bindingActions.some(action => this.draft[action] !== saved[action]); }
  dispose() { this.disposed = true; this.saveProgress.stop(); }

  private async save(saved: Readonly<ShortcutConfig>) {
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
    const action = this.action;
    const direction = this.keys.matches(data, "tui.select.up") ? -1 : this.keys.matches(data, "tui.select.down") ? 1 : 0;
    const cancel = refineKey || key === "escape" || key === "q" || this.keys.matches(data, "tui.select.cancel");
    if (this.mode.kind === "browse" && !cancel && key === "ctrl+s") {
      if (dirty) void this.save(saved);
      return;
    }
    if (this.mode.kind === "browse" && !cancel && !direction && !["enter", "space", "d", "r"].includes(key ?? "")) return;
    if (this.mode.kind === "record" && key === "enter" && !this.mode.candidate) return;
    this.notice = undefined;
    if (this.mode.kind === "record") {
      if (key === "escape") this.mode = { kind: "browse" };
      else if (key === "enter" && this.mode.candidate) {
        this.draft = { ...this.draft, [action]: this.mode.candidate };
        this.mode = { kind: "browse" };
      } else {
        const problem = data === "\t" ? "Tab is reserved by Pi. Ctrl+I can send the same input."
          : key ? shortcutBindingProblem(this.draft, action, key, this.keys) : "Unrecognized key.";
        this.mode.candidate = problem ? undefined : key;
        this.notice = problem ? { text: problem, error: true } : undefined;
      }
    } else if (this.mode.kind === "discard") {
      if (key === "y") { this.back(); return; }
      if (key === "escape" || key === "n") this.mode = { kind: "browse" };
    } else if (cancel) {
      if (!dirty) { this.back(); return; }
      this.mode = { kind: "discard" };
    } else if (direction) {
      this.direction = direction;
      this.cursor = (this.cursor + direction + bindingActions.length) % bindingActions.length;
    } else if (key === "d") this.draft = { ...this.draft, [action]: null };
    else if (key === "r") {
      const fallback = DEFAULT_SHORTCUTS[action];
      const problem = fallback && shortcutBindingProblem(this.draft, action, fallback, this.keys);
      if (problem) this.notice = { text: problem, error: true };
      else this.draft = { ...this.draft, [action]: fallback };
    } else this.mode = { kind: "record" };
    this.redraw();
  }

  render(layout: PanelLayout, theme: Theme): string[] {
    const saved = this.savedBeforeWrite ?? this.settings.saved();
    const active = this.settings.active;
    const action = this.action;
    const activeKey = active[action];
    const width = layout.innerWidth;
    const border = (line: string) => theme.fg("borderMuted", line);
    if (this.mode.kind === "discard") return panelConfirmation(layout, theme.fg("text", theme.bold("Discard unsaved shortcuts?")),
      discardKeyHints(width, theme), [], border);

    const recording = this.mode.kind === "record" ? this.mode : undefined;
    const dirty = this.dirty(saved);
    const pending = bindingActions.some(entry => saved[entry] !== active[entry]);
    const owner = activeKey && !recording && !dirty && !pending ? piBindingOwner(this.keys, activeKey) : undefined;
    const notice = this.saveProgress.visible ? { text: "Saving…" } : this.notice ?? (recording
      ? { text: recording.candidate ? `Received ${formatBindingKey(recording.candidate)}. Press Enter to use it.` : "Press a new key combination." }
      : dirty ? { text: "Unsaved shortcut change." }
      : pending ? { text: "Saved. Run /reload to apply." }
      : owner ? { text: `Also bound to Pi: ${owner}. Check /hotkeys.`, error: true }
      : { text: details[action] });
    const hints: KeyHint[] = recording
      ? [["Esc", "Cancel"], ...(recording.candidate ? [["Enter", "Use key"] as const] : [])]
      : [["Esc", "Back"], ...(dirty ? [["Ctrl+S", "Save"] as const] : []), ["Enter", "Change"], ["↑↓", "Move"],
        ...(this.draft[action] !== null ? [["d", "Disable"] as const] : []),
        ...(this.draft[action] !== DEFAULT_SHORTCUTS[action] ? [["r", "Default"] as const] : [])];
    const narrow = width < COMPACT_HINT_WIDTH;
    const compact = hints.map(([key, label]): KeyHint => [compactKey(key, narrow),
      key === "↑↓" || (width < 24 && (key === "Esc" || key === "Enter")) || width < 15 ? "" : label]);
    const footer = fittingKeyHints(narrow ? compact : hints, width, theme, hintSeparator(width < COMPACT_SEPARATOR_WIDTH));
    const tabs = workspaceTabs(layout, "Settings", theme);
    const titleRoom = tabs.length ? width - visibleWidth(tabs[0]!) - 2 : width;
    const chrome = panelHeader(layout, [childTitle("Settings", "Keyboard shortcuts", titleRoom, theme)], tabs, footer);

    const clip = (line: string, room: number) => stripVTControlCharacters(truncateToWidth(line, room, room > 2 ? "…" : ""));
    const names = width < 36 ? compactLabels : bindingLabels;
    const nameWidth = Math.min(Math.max(...bindingActions.map(entry => visibleWidth(names[entry]))), Math.max(1, width - 12));
    const valueRoom = width - nameWidth - 4;
    const feedback = wrapTextWithAnsi(sanitizeTerminalText(notice.text), width).map(line => theme.fg(notice.error ? "warning" : "muted", line));
    if (saved[action] !== activeKey && !recording && !this.saveProgress.visible) {
      feedback.push(...wrapTextWithAnsi(sanitizeTerminalText(`Current until /reload: ${keyLabel(activeKey)}`), width)
        .map(line => theme.fg("muted", line)));
    }
    const { bodyHeight } = chrome.layout;
    if (bodyHeight === 1 && (notice.error || recording || this.saveProgress.visible)) return chrome.render(feedback, border);
    const listReserve = Math.min(bindingActions.length, Math.max(1, Math.floor(bodyHeight / 2)));
    const shownFeedback = feedback.slice(0, Math.max(0, bodyHeight - listReserve));
    const window = selectionWindow(bindingActions.length, this.cursor, bodyHeight - shownFeedback.length, this.start, undefined, 0, this.direction);
    this.start = window.start;
    const rows = bindingActions.slice(window.start, window.end).map(entry => {
      const selected = entry === action;
      const marker = focusMarker(selected, theme, width);
      const label = clip(names[entry], Math.max(0, Math.min(width - 2, nameWidth)));
      const key = (selected ? recording?.candidate : undefined) ?? this.draft[entry];
      const value = valueRoom > 0 ? " ".repeat(nameWidth + 2 - visibleWidth(label)) +
        theme.fg(key === null ? "muted" : "text", clip(sanitizeTerminalText(keyLabel(key)), valueRoom)) : "";
      const row = marker + theme.fg("text", selected ? theme.bold(label) : label) + value;
      return selected ? theme.bg("selectedBg", row + " ".repeat(width - visibleWidth(row))) : row;
    });
    if (shownFeedback.length && rows.length + shownFeedback.length < bodyHeight) rows.push("");
    return chrome.render([...rows, ...shownFeedback], border);
  }
}
