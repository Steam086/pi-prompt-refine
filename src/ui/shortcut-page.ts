import { isKeyRelease, parseKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type KeybindingsManager, type KeyId } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { stripVTControlCharacters } from "node:util";
import { DEFAULT_SHORTCUTS, type ShortcutConfig } from "../config.js";
import { sanitizeTerminalText } from "../presentation.js";
import { discardKeyHints, fittingKeyHints, formatBindingKey, type KeyHint } from "../key-hints.js";
import { panelConfirmation, panelHeader, workspaceTabs, type PanelLayout } from "../panel-layout.js";
import { bindingLabels, piBindingOwner, refineBindingProblem } from "../shortcut-bindings.js";
import { DelayedProgress } from "./delayed-progress.js";

export interface ShortcutSettings {
  active: Readonly<ShortcutConfig>;
  saved(): Readonly<ShortcutConfig>;
  save(next: Readonly<ShortcutConfig>): Promise<boolean>;
}

type ShortcutMode = { kind: "browse" | "discard" } | { kind: "record"; candidate?: KeyId };

const defaultKey = DEFAULT_SHORTCUTS.optimize;
const keyLabel = (key: KeyId | null) => key === null ? "Disabled" : formatBindingKey(key);

export class ShortcutPage {
  private draftKey: KeyId | null;
  private mode: ShortcutMode = { kind: "browse" };
  private readonly saveProgress = new DelayedProgress(() => this.redraw());
  private savedBeforeWrite?: Readonly<ShortcutConfig>;
  private notice?: { text: string; error?: boolean };
  private disposed = false;

  constructor(private readonly settings: ShortcutSettings, private readonly keys: KeybindingsManager,
    private readonly back: () => void, private readonly redraw: () => void) {
    this.draftKey = settings.saved().optimize;
  }
  dispose() { this.disposed = true; this.saveProgress.stop(); }

  private async save(saved: Readonly<ShortcutConfig>) {
    this.savedBeforeWrite = saved;
    this.saveProgress.start();
    let ok: boolean;
    try { ok = await this.settings.save({ ...saved, optimize: this.draftKey }); }
    catch { ok = false; }
    this.saveProgress.stop();
    this.savedBeforeWrite = undefined;
    if (this.disposed) return;
    const pending = this.draftKey !== this.settings.active.optimize;
    this.notice = ok ? { text: pending ? "Saved. Run /reload to apply." : "Saved." }
      : { text: "Not saved. Check prompt-refine.json and retry.", error: true };
    this.redraw();
  }

  input(data: string, refineKey: boolean) {
    if (this.disposed || this.saveProgress.active || isKeyRelease(data)) return;
    const key = parseKey(data) as KeyId | undefined;
    const saved = this.settings.saved();
    const dirty = this.draftKey !== saved.optimize;
    const cancel = refineKey || key === "escape" || key === "q" || this.keys.matches(data, "tui.select.cancel");
    if (this.mode.kind === "browse" && !cancel && key === "ctrl+s") {
      if (dirty) void this.save(saved);
      return;
    }
    if (this.mode.kind === "browse" && !cancel && !["enter", "space", "d", "r"].includes(key ?? "")) return;
    if (this.mode.kind === "record" && key === "enter" && !this.mode.candidate) return;
    this.notice = undefined;
    if (this.mode.kind === "record") {
      if (key === "escape") this.mode = { kind: "browse" };
      else if (key === "enter" && this.mode.candidate) {
        this.draftKey = this.mode.candidate;
        this.mode = { kind: "browse" };
      } else {
        const problem = data === "\t" ? "Tab is reserved by Pi. Ctrl+I can send the same input."
          : key ? refineBindingProblem(saved, key, this.keys) : "Unrecognized key.";
        this.mode.candidate = problem ? undefined : key;
        this.notice = problem ? { text: problem, error: true } : undefined;
      }
    } else if (this.mode.kind === "discard") {
      if (key === "y") { this.back(); return; }
      if (key === "escape" || key === "n") this.mode = { kind: "browse" };
    } else if (cancel) {
      if (!dirty) { this.back(); return; }
      this.mode = { kind: "discard" };
    } else if (key === "d") this.draftKey = null;
    else if (key === "r") {
      const problem = defaultKey && refineBindingProblem(saved, defaultKey, this.keys);
      if (problem) this.notice = { text: problem, error: true };
      else this.draftKey = defaultKey;
    } else this.mode = { kind: "record" };
    this.redraw();
  }

  render(layout: PanelLayout, theme: Theme): string[] {
    const saved = this.savedBeforeWrite ?? this.settings.saved();
    const activeKey = this.settings.active.optimize;
    const width = layout.innerWidth;
    const border = (line: string) => theme.fg("borderMuted", line);
    if (this.mode.kind === "discard") return panelConfirmation(layout, theme.fg("text", theme.bold("Discard unsaved shortcuts?")),
      discardKeyHints(width, theme), [], border);

    const recording = this.mode.kind === "record" ? this.mode : undefined;
    const dirty = this.draftKey !== saved.optimize;
    const pending = saved.optimize !== activeKey;
    const owner = activeKey && !recording && !dirty && !pending ? piBindingOwner(this.keys, activeKey) : undefined;
    const notice = this.saveProgress.visible ? { text: "Saving…" } : this.notice ?? (recording
      ? { text: recording.candidate ? `Received ${formatBindingKey(recording.candidate)}. Press Enter to use it.` : "Press a new key combination." }
      : dirty ? { text: "Unsaved shortcut change." }
      : pending ? { text: "Saved. Run /reload to apply." }
      : owner ? { text: `Also bound to Pi: ${owner}. Check /hotkeys.`, error: true }
      : { text: "Open Refine from the Pi editor." });
    const hints: KeyHint[] = recording
      ? [["Esc", "Cancel"], ...(recording.candidate ? [["Enter", "Use key"] as const] : [])]
      : [["Esc", "Back"], ...(dirty ? [["Ctrl+S", "Save"] as const] : []), ["Enter", "Change"],
        ...(this.draftKey !== null ? [["d", "Disable"] as const] : []),
        ...(this.draftKey !== defaultKey ? [["r", "Default"] as const] : [])];
    const narrow = width < 32;
    const compact = hints.map(([key, label]): KeyHint => [key === "Ctrl+S" ? "^S" : key === "Enter" ? "↵" : key,
      width < 18 && key === "Esc" ? "" : label]);
    const footer = fittingKeyHints(narrow ? compact : hints, width, theme, narrow ? " " : " · ");
    const chrome = panelHeader(layout, [theme.fg("text", theme.bold("Keyboard shortcuts"))],
      workspaceTabs(layout, "Settings", theme), footer);

    const clip = (line: string, room: number) => stripVTControlCharacters(truncateToWidth(line, room, room > 2 ? "…" : ""));
    const name = width < 32 ? "Refine" : bindingLabels.optimize;
    const gap = width >= 40 ? " ".repeat(24 - visibleWidth(name) - 2) : "  ";
    const key = sanitizeTerminalText(keyLabel(recording?.candidate ?? this.draftKey));
    const nameRoom = width - gap.length - Math.min(8, visibleWidth(key));
    const label = clip(`› ${name}`, Math.max(1, nameRoom));
    const valueRoom = width - visibleWidth(label) - gap.length;
    const value = valueRoom > 0 ? gap + theme.fg("text", clip(key, valueRoom)) : "";
    const row = theme.fg("text", theme.bold(label)) + value;
    const selected = theme.bg("selectedBg", row + " ".repeat(width - visibleWidth(row)));
    const feedback = wrapTextWithAnsi(sanitizeTerminalText(notice.text), width).map(line => theme.fg(notice.error ? "warning" : "muted", line));
    if (pending && !recording && !this.saveProgress.visible) {
      feedback.push(...wrapTextWithAnsi(sanitizeTerminalText(`Current until /reload: ${keyLabel(activeKey)}`), width)
        .map(line => theme.fg("muted", line)));
    }
    const { bodyHeight } = chrome.layout;
    if (bodyHeight === 1 && (notice.error || recording || this.saveProgress.visible)) return chrome.render(feedback, border);
    return chrome.render(bodyHeight > feedback.length + 1 ? [selected, "", ...feedback] : [selected, ...feedback], border);
  }
}
