import { isKeyRelease, parseKey, truncateToWidth, visibleWidth, type KeybindingsManager } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { validOptimizationPromptName, type OptimizationPromptPreset } from "../config.js";
import { COMPACT_HINT_WIDTH, COMPACT_SEPARATOR_WIDTH, compactKey, confirmationKeyHints, fittingKeyHints, hintSeparator, type KeyHint } from "../key-hints.js";
import { childTitle, panelConfirmation, focusMarker, panelHeader, workspaceTabs, type PanelLayout } from "../panel-layout.js";
import { sanitizeTerminalText } from "../presentation.js";
import type { PromptInput } from "../prompt-input.js";
import { selectionWindow } from "../selection-window.js";
import type { SettingsResult } from "../settings.js";
import { DelayedProgress } from "./delayed-progress.js";
import { OptimizationPromptPage, type OptimizationPromptTarget } from "./optimization-prompt-page.js";

type PromptEntry = { name: string | null | undefined; label: string; edit?: OptimizationPromptTarget };

export class OptimizationPromptList {
  private readonly entries: PromptEntry[];
  private readonly active: PromptEntry;
  private cursor: number;
  private start = 0;
  private direction = 1;
  private confirming = false;
  private editor?: OptimizationPromptPage;
  private hasFocus = false;
  private disposed = false;
  private readonly progress = new DelayedProgress(() => this.redraw());

  constructor(
    private readonly theme: Theme,
    private readonly keys: KeybindingsManager,
    private readonly makeInput: () => PromptInput,
    target: OptimizationPromptTarget,
    private readonly library: NonNullable<OptimizationPromptTarget["library"]>,
    private readonly close: (result?: SettingsResult) => void,
    private readonly redraw: () => void,
  ) {
    const hasCustom = library.systemPrompt !== undefined;
    this.entries = [
      { name: null, label: "Built-in", edit: hasCustom ? undefined : target },
      ...(hasCustom ? [{ name: undefined, label: "Custom (legacy)", edit: target }] : []),
      ...(library.optimizationPrompts ?? []).map((preset) => ({ name: preset.name, label: preset.name, edit: this.presetTarget(preset) })),
    ];
    this.active = this.entries.find((entry) => entry.name === library.activeOptimizationPrompt) ?? this.entries[0]!;
    this.cursor = this.entries.indexOf(this.active);
  }

  set focused(value: boolean) {
    this.hasFocus = value;
    if (this.editor) this.editor.focused = value;
  }

  invalidate(): void { this.editor?.invalidate(); }
  dispose(): void { this.disposed = true; this.progress.stop(); this.editor?.dispose(); }

  private presetTarget(preset?: OptimizationPromptPreset): OptimizationPromptTarget {
    return {
      name: preset?.name ?? "",
      text: preset?.instructions ?? "",
      validateName: (name) => !validOptimizationPromptName(name) ? "Enter a one-line name."
        : this.library.optimizationPrompts?.some((entry) => entry.name === name && entry.name !== preset?.name)
          ? "A prompt with that name already exists." : undefined,
      save: (instructions, name = "") => this.library.savePreset(preset?.name, { name, instructions }),
    };
  }

  private edit(target: OptimizationPromptTarget): void {
    this.editor = new OptimizationPromptPage(this.theme, this.keys, this.makeInput(), target, (result) => {
      this.editor?.dispose();
      this.editor = undefined;
      if (result) this.close(result);
    }, this.redraw);
    this.editor.focused = this.hasFocus;
  }

  handleInput(data: string, refineKey = false): void {
    if (this.disposed || this.progress.active || isKeyRelease(data)) return;
    if (this.editor) {
      this.editor.handleInput(data, refineKey);
      return;
    }
    const key = parseKey(data);
    const cancel = refineKey || key === "escape" || this.keys.matches(data, "tui.select.cancel");
    const entry = this.entries[this.cursor]!;
    if (this.confirming) {
      if (key === "y") { void this.select(entry); return; }
      if (cancel || key === "n") this.confirming = false;
    } else if (cancel) this.close();
    else if (key === "up" || key === "down") {
      this.direction = key === "up" ? -1 : 1;
      this.cursor = Math.max(0, Math.min(this.entries.length - 1, this.cursor + this.direction));
    } else if (key === "n") this.edit(this.presetTarget());
    else if (key === "e" && entry.edit) this.edit(entry.edit);
    else if (key === "enter" || key === "space") {
      if (entry !== this.active) this.confirming = true;
      else if (entry.edit) this.edit(entry.edit);
    }
    this.redraw();
  }

  private async select(entry: PromptEntry): Promise<void> {
    this.progress.start();
    let result: SettingsResult;
    try { result = await this.library.select(entry.name); }
    catch { result = { message: "Not persisted · Could not switch optimization prompt.", persisted: false }; }
    this.progress.stop();
    if (!this.disposed) {
      this.close(result);
      this.redraw();
    }
  }

  render(layout: PanelLayout): string[] {
    if (this.editor) return this.editor.render(layout);
    const { theme } = this;
    const width = layout.innerWidth;
    const border = (line: string) => theme.fg("borderMuted", line);
    const entry = this.entries[this.cursor]!;
    if (this.confirming) {
      const title = this.progress.visible ? "Switching prompt…" : width >= 27 ? "Switch optimization prompt?" : "Switch prompt?";
      const hints = confirmationKeyHints(["Esc", "Back"], ["y", "Use"], width, theme);
      return panelConfirmation(layout, theme.fg("text", theme.bold(title)), hints,
        [theme.fg("muted", truncateToWidth(sanitizeTerminalText(entry.label), width))], border);
    }
    const compact = width < COMPACT_HINT_WIDTH;
    const primary: KeyHint[] = [["Esc", "Back"], ["n", "Add"]];
    if (entry !== this.active) primary.push([compactKey("Enter", compact), "Use"]);
    if (entry.edit) primary.push(["e", "Edit"]);
    primary.push(["↑↓", "Move"]);
    const hints = fittingKeyHints(primary, width, theme, hintSeparator(width < COMPACT_SEPARATOR_WIDTH));
    const tabs = workspaceTabs(layout, "Settings", theme);
    const titleRoom = tabs.length ? width - visibleWidth(tabs[0]!) - 2 : width;
    const chrome = panelHeader(layout, [childTitle("Settings", "Optimization prompt", titleRoom, theme),
      theme.fg("muted", "Refine only · Applies next round")], tabs, hints);
    const window = selectionWindow(this.entries.length, this.cursor, chrome.layout.bodyHeight, this.start, undefined, 0, this.direction);
    this.start = window.start;
    const body = this.entries.slice(window.start, window.end).map((item) => {
      const focused = item === entry;
      const marker = focusMarker(focused, theme, width);
      if (width === 1) return marker;
      const prefix = marker + (width > 3 ? (item === this.active ? theme.fg("text", "● ") : theme.fg("muted", "○ ")) : "");
      const label = truncateToWidth(sanitizeTerminalText(item.label), width - visibleWidth(prefix));
      const row = prefix + theme.fg("text", focused ? theme.bold(label) : label);
      return focused ? theme.bg("selectedBg", row + " ".repeat(Math.max(0, width - visibleWidth(row)))) : row;
    });
    return chrome.render(body, border);
  }
}
