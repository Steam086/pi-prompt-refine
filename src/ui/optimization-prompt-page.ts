import { Input, isKeyRelease, parseKey, visibleWidth, wrapTextWithAnsi, type KeybindingsManager } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { COMPACT_HINT_WIDTH, COMPACT_SEPARATOR_WIDTH, compactKey, confirmationKeyHints, discardKeyHints, fittingKeyHints, hintSeparator, type KeyHint } from "../key-hints.js";
import { childTitle, focusHeading, panelConfirmation, panelHeader, workspaceTabs, type PanelLayout } from "../panel-layout.js";
import { sanitizeTerminalText } from "../presentation.js";
import type { PromptInput } from "../prompt-input.js";
import type { SettingsResult } from "../settings.js";
import { DelayedProgress } from "./delayed-progress.js";
import type { OptimizationPromptConfig, OptimizationPromptPreset } from "../config.js";

export interface OptimizationPromptTarget {
  text: string;
  save(text: string, name?: string): Promise<SettingsResult>;
  name?: string;
  validateName?(name: string): string | undefined;
  library?: OptimizationPromptConfig & {
    select(name: string | null | undefined): Promise<SettingsResult>;
    savePreset(previousName: string | undefined, preset: OptimizationPromptPreset): Promise<SettingsResult>;
  };
}

/** Settings owns the list draft; this child owns only the policy draft and its confirmation. */
export class OptimizationPromptPage {
  private readonly initial: string;
  private readonly name?: Input;
  private editingName = false;
  private confirmation?: { kind: "save"; text: string; name?: string } | { kind: "discard" };
  private readonly saveProgress = new DelayedProgress(() => this.redraw());
  private error = "";
  private hasFocus = false;
  private disposed = false;

  constructor(
    private readonly theme: Theme,
    private readonly keys: KeybindingsManager,
    private readonly input: PromptInput,
    private readonly target: OptimizationPromptTarget,
    private readonly close: (result?: SettingsResult) => void,
    private readonly redraw: () => void,
  ) {
    // Compare against the editor's representation (e.g. CRLF and tabs are normalized),
    // so opening an existing policy and saving without edits never rewrites config.
    input.editor.setText(sanitizeTerminalText(target.text.replace(/\r\n?/g, "\n")));
    this.initial = input.editor.getExpandedText();
    input.editor.disableSubmit = true;
    if (target.name !== undefined) {
      this.name = new Input({ prompt: "" });
      this.name.setValue(target.name);
      this.editingName = !target.name;
    }
  }

  set focused(value: boolean) {
    this.hasFocus = value;
    const editing = value && this.confirmation === undefined;
    this.input.editor.focused = editing && !this.editingName;
    if (this.name) this.name.focused = editing && this.editingName;
  }

  invalidate(): void { this.input.editor.invalidate(); this.name?.invalidate(); }
  dispose(): void { this.disposed = true; this.saveProgress.stop(); this.focused = false; }

  handleInput(data: string, refineKey = false): void {
    if (this.disposed || this.saveProgress.active || isKeyRelease(data)) return;
    const key = parseKey(data);
    const cancel = key === "escape" || refineKey || this.keys.matches(data, "tui.select.cancel");
    if (this.confirmation) {
      if (key === "y") {
        if (this.confirmation.kind === "save") {
          void this.save(this.confirmation.text, this.confirmation.name);
          return;
        }
        this.close();
      } else if (cancel || key === "n") {
        this.confirmation = undefined;
        this.focused = this.hasFocus;
      }
    } else if (cancel) {
      if (this.input.editor.getExpandedText() === this.initial && this.name?.getValue() === this.target.name) this.close();
      else {
        this.confirmation = { kind: "discard" };
        this.focused = this.hasFocus;
      }
    } else if (key === "ctrl+s") {
      const text = this.input.editor.getExpandedText();
      const name = this.name?.getValue().trim();
      const nameError = name !== undefined ? this.target.validateName?.(name) : undefined;
      this.error = nameError ?? (!text.trim() ? "Prompt cannot be empty." : "");
      if (this.error) {
        if (this.name) {
          this.editingName = !!nameError;
          this.focused = this.hasFocus;
        }
      } else if (text === this.initial && name === this.target.name) this.close();
      else {
        this.confirmation = { kind: "save", text: text === this.initial ? this.target.text : text, name };
        this.focused = this.hasFocus;
      }
    } else if (this.name && (key === "tab" || key === "shift+tab" || this.editingName && this.keys.matches(data, "tui.input.submit"))) {
      this.editingName = !this.editingName;
      this.focused = this.hasFocus;
    } else if (this.name && this.editingName) {
      const before = this.name.getValue();
      this.name.handleInput(data);
      const value = this.name.getValue();
      const safe = sanitizeTerminalText(value).replace(/[\n\u2028\u2029]/g, " ");
      if (safe !== value) this.name.setValue(safe);
      if (safe !== before) this.error = "";
    } else {
      const before = this.input.editor.getExpandedText();
      this.input.handleInput(data);
      const text = this.input.editor.getExpandedText();
      const safe = sanitizeTerminalText(text);
      if (text !== safe) this.input.editor.setText(safe);
      if (safe !== before) this.error = "";
    }
    this.redraw();
  }

  private async save(text: string, name?: string): Promise<void> {
    this.saveProgress.start();
    let result: SettingsResult;
    try { result = await (name === undefined ? this.target.save(text) : this.target.save(text, name)); }
    catch { result = { message: "Not persisted · Could not save optimization prompt.", persisted: false }; }
    this.saveProgress.stop();
    if (!this.disposed) {
      this.close(result);
      this.redraw();
    }
  }

  render(layout: PanelLayout): string[] {
    const { theme } = this;
    const { innerWidth: width } = layout;
    const confirming = this.confirmation !== undefined;
    const discard = this.confirmation?.kind === "discard";
    const confirmTitle = discard ? "Discard unsaved prompt?" : "Save optimization prompt?";
    const saving = this.saveProgress.visible;
    const heading = saving ? "Saving prompt…" : confirming
      ? (visibleWidth(confirmTitle) <= width ? confirmTitle : discard ? "Discard prompt?" : "Save prompt?")
      : this.name ? this.target.name ? "Edit optimization prompt" : "New optimization prompt" : "Optimization prompt";
    const title = theme.fg("text", theme.bold(heading));
    const scope = width >= 34 ? "Refine only · Applies next round" : "Refine only · Next round";
    const status = this.error && !confirming ? theme.fg("warning", visibleWidth(this.error) <= width ? this.error : this.name ? "Invalid prompt" : "Empty prompt")
      : !confirming && visibleWidth(scope) <= width ? theme.fg("muted", scope) : "";
    const border = (text: string) => theme.fg("borderMuted", text);
    if (confirming) {
      const hints = saving && layout.height - layout.topSeparatorHeight === 1 ? ""
        : discard ? discardKeyHints(width, theme) : confirmationKeyHints(["Esc", "Back"], ["y", "Save"], width, theme);
      const notes = discard ? [] : wrapTextWithAnsi("Writes to prompt-refine.json for the next round.", Math.min(width, 56));
      return panelConfirmation(layout, title, hints, notes.map((line) => theme.fg("muted", line)), border);
    }
    const tabs = workspaceTabs(layout, "Settings", theme);
    const titleRoom = tabs.length ? width - visibleWidth(tabs[0]!) - 2 : width;
    const headerTitle = childTitle("Settings", heading, titleRoom, theme);
    const compact = width < COMPACT_HINT_WIDTH;
    const primary: KeyHint[] = [["Esc", width >= 10 ? "Cancel" : ""], [compactKey("Ctrl+S", compact), "Save"]];
    if (this.name) primary.push(["Tab", this.editingName ? "Requirements" : "Name"]);
    if (!this.editingName) primary.push([compactKey("Enter", compact), "Newline"]);
    const hints = fittingKeyHints(primary, layout.innerWidth, theme, hintSeparator(width < COMPACT_SEPARATOR_WIDTH));
    const header = layout.headerHeight === 1 && this.error ? [status] : [headerTitle, status];
    const chrome = panelHeader(layout, header, tabs, hints);
    const height = chrome.layout.bodyHeight;
    const body: string[] = [];
    if (!layout.headerHeight && this.error && height > 1) body.push(status);
    const fieldPrefix = (label: string, focused: boolean) => width > 2
      ? focusHeading(theme, width - 2, label, focused, { fill: false }) + " " : "";
    let requirementsPrefix = "";
    if (this.name) {
      if (height > body.length && (height - body.length > 1 || this.editingName)) {
        const prefix = fieldPrefix("Name:", this.hasFocus && this.editingName);
        body.push(prefix + theme.fg("text", this.name.render(width - visibleWidth(prefix))[0]!));
      }
      const focused = this.hasFocus && !this.editingName;
      if (height - body.length > 1) body.push(focusHeading(theme, width, "Requirements", focused));
      else requirementsPrefix = fieldPrefix("Requirements", focused);
    }
    if (height > body.length) body.push(...this.input.render(width - visibleWidth(requirementsPrefix), height - body.length)
      .map((line) => requirementsPrefix + theme.fg("text", line)));
    return chrome.render(body, border);
  }
}
