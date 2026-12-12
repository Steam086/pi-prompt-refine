import { stripVTControlCharacters } from "node:util";
import { parseKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type KeybindingsManager } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { panelConfirmation, focusMarker, panelHeader, workspaceTabs, type PanelLayout, type PanelLayoutProvider } from "../panel-layout.js";
import { discardKeyHints, passiveHeaderHints, type KeyHint } from "../key-hints.js";
import type { PromptInput } from "../prompt-input.js";
import { formatCount, sanitizeTerminalText } from "../presentation.js";
import { DEFAULT_CONFIG, QUICK_PREVIEW_NOTES, type QuickPreviewNotes } from "../config.js";
import { Row, historyWarning, outputFeedback, NUMBER_SETTINGS, numberSettingValue, parseNumberSettingValue,
  settingRowDirty, settingsDirty, type OptimizerCapacity, type ContextSettings, type NumberSettingSpec, type SettingsResult } from "../settings.js";
import { DelayedProgress } from "./delayed-progress.js";
import { renderNumberSetting, type NumberSettingDraft } from "./number-setting-view.js";
import { OptimizationPromptPage, type OptimizationPromptTarget } from "./optimization-prompt-page.js";
import { OptimizationPromptList } from "./optimization-prompt-list.js";
import { ShortcutPage, type ShortcutSettings } from "./shortcut-page.js";

const instructionModes = ["first", "always", "off"] as const;
const instructionLabels = { first: "First request only", always: "Always", off: "Off" };
const instructionDescriptions = {
  first: "Pi rules (e.g. AGENTS.md): optimizer's first request per task, not Revise.",
  always: "Pi-loaded rules (e.g. AGENTS.md) may go to the optimizer, even in Revise.",
  off: "No Pi-loaded rules (e.g. AGENTS.md) are sent to the optimizer.",
};

const frameCacheLimit = Object.keys(Row).length * 2;
const quickPreviewNotesLabels: Record<QuickPreviewNotes, string> = {
  hidden: "Hidden in Compact", compact: "Below result", expanded: "Expanded",
};

export interface SettingsOptimizer { capacity?: OptimizerCapacity; model: string; thinking: string; thinkingEnabled: boolean; thinkingDetail?: string; prompt?: string }

type SettingRow = { index: number; label: string; value: string; note: string; disabled: boolean;
  detail?: string; shortLabel?: string; shortValue?: string; warning?: string };

export interface SettingsPageActions {
  returnToQuick?: boolean;
  shortcutSettings?: ShortcutSettings;
  context(): ContextSettings;
  contextEnabled(): boolean;
  optimizer?(): SettingsOptimizer;
  chooseModel?(context: ContextSettings): void;
  editSystemPrompt?(): OptimizationPromptTarget | undefined;
  cycleThinking?(): Promise<SettingsResult>;
  saveContext(selected: ContextSettings): Promise<SettingsResult>;
}

/** Settings owns its draft and caches; navigation and page lifetime belong to the workspace. */
export class SettingsPage {
  private selected: ContextSettings = { instructions: "always", tree: false, skills: false };
  private original: ContextSettings = { ...this.selected };
  private cursor: number = Row.instructions;
  private settingsScrollTop = 0;
  private groupCursors: number[] = [Row.instructions, Row.model];
  private shortcutPage?: ShortcutPage;
  private detailPage = 0;
  private detailPages = 1;
  private numberInput?: NumberSettingDraft;
  private optimizationPrompt?: OptimizationPromptPage | OptimizationPromptList;
  private confirmingDiscard = false;
  private settingsOptimizer?: SettingsOptimizer;
  private settingsContextEnabled = true;
  private settingsCacheKey = "";
  private settingsFrames = new Map<string, { lines: string[]; scrollTop: number; detailPages: number }>();
  private readonly saveProgress = new DelayedProgress(() => this.tui.requestRender());
  private disposed = false;
  private hasFocus = false;
  private settingsNotice = "";
  private settingsFailed = false;
  constructor(
    private readonly theme: Theme,
    private readonly keys: KeybindingsManager,
    private readonly actions: SettingsPageActions,
    private readonly makeInput: () => PromptInput,
    private readonly layout: PanelLayoutProvider,
    private readonly tui: { requestRender(): void },
  ) {}
  get busy(): boolean { return this.saveProgress.active; }
  get dirty(): boolean { return settingsDirty(this.selected, this.original); }
  confirmDiscard(): boolean {
    if (!this.dirty) return false;
    this.confirmingDiscard = true;
    this.tui.requestRender();
    return true;
  }
  get editingNumber(): boolean { return !!this.numberInput; }
  set focused(value: boolean) {
    this.hasFocus = value;
    if (this.numberInput) this.numberInput.input.editor.focused = value && this.numberInput.preset === undefined;
    if (this.optimizationPrompt) this.optimizationPrompt.focused = value;
  }
  dispose(): void {
    this.disposed = true;
    this.saveProgress.stop();
    this.shortcutPage?.dispose();
    this.focused = false;
    this.optimizationPrompt?.dispose();
  }
  invalidate(): void { this.settingsFrames.clear(); this.optimizationPrompt?.invalidate(); }
  refreshSettings(): void {
    if (this.saveProgress.active) return;
    this.settingsOptimizer = this.actions.optimizer?.();
    this.settingsContextEnabled = this.actions.contextEnabled();
    this.numberInput?.input.editor.invalidate();
  }
  open(selected = this.actions.context(), cursor = this.cursor): void {
    this.original = this.actions.context();
    this.selected = { ...selected };
    this.shortcutPage?.dispose();
    this.shortcutPage = undefined;
    this.closeNumber();
    this.optimizationPrompt?.dispose();
    this.optimizationPrompt = undefined;
    this.confirmingDiscard = false;
    this.cursor = this.settingsGroups.flatMap((group) => group.rows).includes(cursor) ? cursor : Row.instructions;
    this.groupCursors[this.settingsGroups[this.settingsGroup]!.memory] = this.cursor;
    this.settingsScrollTop = 0;
    this.detailPage = 0;
    this.settingsNotice = "";
    this.settingsFailed = false;
    this.refreshSettings();
  }

  private get settingsGroups(): { label: string; rows: number[]; memory: number }[] {
    const optimizer = !!this.actions.optimizer;
    return [
      { label: "Context", rows: [Row.enabled, Row.instructions, Row.tree, Row.skills, Row.referencedDirectories,
        Row.historyEnabled, Row.maxMessages, Row.historyMaxChars, ...(optimizer ? [] : [Row.maxDraftChars])], memory: 0 },
      ...(optimizer ? [{ label: "Optimizer", rows: [Row.model, Row.thinking, ...(this.actions.editSystemPrompt ? [Row.prompt] : []),
        Row.maxOutputTokens, Row.timeoutMs, Row.maxDraftChars, Row.generateSessionTitle], memory: 1 }] : []),
      { label: "Interface", rows: [...(this.actions.shortcutSettings ? [Row.shortcuts] : []),
        Row.workspaceSize, ...(optimizer ? [Row.quickPreviewNotes, Row.desktopNotifications] : [])], memory: 2 },
    ];
  }

  private get settingsGroup(): number {
    return this.settingsGroups.findIndex((group) => group.rows.includes(this.cursor));
  }

  private switchSettingsGroup(): void {
    const groups = this.settingsGroups;
    const current = this.settingsGroup;
    this.groupCursors[groups[current]!.memory] = this.cursor;
    const next = groups[(current + 1) % groups.length]!;
    this.cursor = this.groupCursors[next.memory] ?? next.rows[0]!;
    this.settingsScrollTop = 0;
    this.detailPage = 0;
    this.tui.requestRender();
  }

  private editNumber(spec: NumberSettingSpec): void {
    const input = this.makeInput();
    input.editor.setText(String(numberSettingValue(this.selected, spec.field) / spec.scale));
    this.numberInput = { spec, input, error: "" };
    this.focused = this.hasFocus;
    this.tui.requestRender();
  }

  private closeNumber(): void {
    if (!this.numberInput) return;
    this.numberInput.input.editor.focused = false;
    this.numberInput = undefined;
  }

  private async saveSettings(fromNumber = false): Promise<void> {
    const saved = { ...this.selected };
    this.saveProgress.start();
    try {
      const result = await this.actions.saveContext(saved);
      if (this.disposed) return;
      this.settingsNotice = result.message;
      this.settingsFailed = !result.persisted;
      if (result.persisted) {
        this.original = saved;
        if (fromNumber) this.closeNumber();
      }
    } catch {
      if (!this.disposed) {
        this.settingsNotice = "Could not save settings. Retry with Ctrl+S.";
        this.settingsFailed = true;
      }
    } finally {
      this.saveProgress.stop();
      if (!this.disposed) {
        if (fromNumber && this.numberInput) {
          this.numberInput.error = "";
          this.numberInput.preset = undefined;
          this.focused = this.hasFocus;
        }
        this.refreshSettings();
        this.tui.requestRender();
      }
    }
  }

  private handleNumberInput(data: string, refineKey: boolean): void {
    const editor = this.numberInput!;
    const { spec, input } = editor;
    const key = parseKey(data);
    const enter = this.keys.matches(data, "tui.input.submit");
    const up = this.keys.matches(data, "tui.select.up") || (editor.preset !== undefined && key === "left");
    const down = this.keys.matches(data, "tui.select.down") || (editor.preset !== undefined && key === "right");
    const currentPreset = () => {
      const value = parseNumberSettingValue(input.editor.getExpandedText(), spec);
      return value === undefined ? -1 : spec.presets.indexOf(value);
    };
    if (key === "escape" || refineKey || this.keys.matches(data, "tui.select.cancel")) {
      if (editor.preset === undefined) this.closeNumber();
      else {
        editor.preset = undefined;
        this.focused = this.hasFocus;
      }
    } else if (key === "tab" || key === "shift+tab") {
      editor.preset = editor.preset === undefined ? Math.max(0, currentPreset()) : undefined;
      this.focused = this.hasFocus;
    } else if (up || down) {
      const current = editor.preset ?? currentPreset();
      const index = current < 0 ? (up ? 0 : -1) : current;
      editor.preset = (index + (up ? -1 : 1) + spec.presets.length) % spec.presets.length;
      this.focused = this.hasFocus;
    } else if (key !== "ctrl+s" && editor.preset !== undefined) {
      if (enter || key === "space") {
        input.editor.setText(String(spec.presets[editor.preset]));
        editor.preset = undefined;
        editor.error = "";
        this.settingsNotice = "";
        this.settingsFailed = false;
        this.focused = this.hasFocus;
      }
    } else if (enter || key === "ctrl+s") {
      const value = parseNumberSettingValue(input.editor.getExpandedText(), spec);
      if (value === undefined) {
        editor.error = `Enter ${formatCount(spec.min)}–${formatCount(spec.max)} ${spec.unit}${spec.scale === 1 ? " (whole numbers)" : ""}.`;
        editor.preset = undefined;
        this.focused = this.hasFocus;
      } else {
        this.selected[spec.field] = Math.round(value * spec.scale);
        if (key === "ctrl+s") {
          void this.saveSettings(true);
          return;
        }
        this.closeNumber();
        this.settingsNotice = "";
        this.settingsFailed = false;
      }
    } else {
      const before = input.editor.getExpandedText();
      input.editor.handleInput(data);
      const text = input.editor.getExpandedText();
      const safe = sanitizeTerminalText(text);
      if (safe !== text) input.editor.setText(safe);
      if (safe !== before) {
        editor.error = "";
        this.settingsNotice = "";
        this.settingsFailed = false;
      }
    }
    this.tui.requestRender();
  }

  private hintLayout(layout: PanelLayout, hints: KeyHint[], compact: KeyHint[]) {
    const tabs = workspaceTabs(layout, "Settings", this.theme);
    return { tabs, footer: passiveHeaderHints(hints, compact, layout.innerWidth, this.theme) };
  }

  private renderDiscard(width: number): string[] {
    const layout = this.layout(width);
    const theme = this.theme;
    const title = theme.fg("text", theme.bold(layout.innerWidth >= 26 ? "Discard unsaved settings?" : "Discard changes?"));
    const hints = discardKeyHints(layout.innerWidth, theme);
    const details = wrapTextWithAnsi("Only unsaved changes will be discarded.", Math.min(layout.innerWidth, 56));
    return panelConfirmation(layout, title, hints, details.map((line) => theme.fg("muted", line)), (text) => theme.fg("borderMuted", text));
  }

  private openOptimizationPrompt(): void {
    const target = this.actions.editSystemPrompt?.();
    if (!target) return;
    const close = (result?: SettingsResult) => {
      this.optimizationPrompt?.dispose();
      this.optimizationPrompt = undefined;
      if (result) {
        this.settingsNotice = result.message;
        this.settingsFailed = !result.persisted;
        this.refreshSettings();
      }
    };
    const redraw = () => this.tui.requestRender();
    this.optimizationPrompt = target.library
      ? new OptimizationPromptList(this.theme, this.keys, this.makeInput, target, target.library, close, redraw)
      : new OptimizationPromptPage(this.theme, this.keys, this.makeInput(), target, close, redraw);
    this.optimizationPrompt.focused = this.hasFocus;
    this.tui.requestRender();
  }

  private async cycleThinking(): Promise<void> {
    if (!this.actions.cycleThinking || !this.settingsOptimizer?.thinkingEnabled) return;
    this.saveProgress.start();
    try {
      const result = await this.actions.cycleThinking();
      if (this.disposed) return;
      this.settingsNotice = result.message;
      this.settingsFailed = !result.persisted;
    } catch {
      if (!this.disposed) {
        this.settingsNotice = "Could not save thinking level.";
        this.settingsFailed = true;
      }
    } finally {
      this.saveProgress.stop();
      if (!this.disposed) { this.refreshSettings(); this.tui.requestRender(); }
    }
  }

  /** Delegate tab switches and top-level dismissal; Settings subpages consume their own input. */
  handleInput(data: string, refineKey = false): boolean | "close" {
    if (this.disposed || this.saveProgress.active) return true;
    if (this.shortcutPage) { this.shortcutPage.input(data, refineKey); return true; }
    if (this.optimizationPrompt) { this.optimizationPrompt.handleInput(data, refineKey); return true; }
    if (this.numberInput) { this.handleNumberInput(data, refineKey); return true; }
    const key = parseKey(data);
    const cancel = key === "q" || refineKey || this.keys.matches(data, "tui.select.cancel");
    if (this.confirmingDiscard) {
      if (key === "y") {
        this.confirmingDiscard = false;
        this.selected = { ...this.original };
        return "close";
      }
      if (cancel || key === "n") {
        this.confirmingDiscard = false;
        this.tui.requestRender();
      }
      return true;
    }
    if (key === "left" || key === "right") return false;
    if (cancel) return this.confirmDiscard();
    if (key === "tab") {
      if (this.settingsGroups.length > 1) this.switchSettingsGroup();
    } else if (key === "pageUp" || key === "pageDown") {
      this.detailPage = Math.max(0, Math.min(this.detailPages - 1, this.detailPage + (key === "pageUp" ? -1 : 1)));
      this.tui.requestRender();
    } else if (key === "ctrl+s") {
      void this.saveSettings();
    } else if (this.actions.optimizer && this.keys.matches(data, "app.thinking.cycle")) {
      void this.cycleThinking();
    } else if (this.keys.matches(data, "tui.input.submit") || key === "space") {
      if (this.cursor === Row.shortcuts && this.actions.shortcutSettings) {
        this.shortcutPage = new ShortcutPage(this.actions.shortcutSettings, this.keys, () => {
          this.shortcutPage?.dispose(); this.shortcutPage = undefined; this.tui.requestRender();
        }, () => this.tui.requestRender());
        this.tui.requestRender();
      } else if (NUMBER_SETTINGS[this.cursor]) this.editNumber(NUMBER_SETTINGS[this.cursor]!);
      else if (this.cursor === Row.model) this.actions.chooseModel?.({ ...this.selected });
      else if (this.cursor === Row.prompt) this.openOptimizationPrompt();
      else if (this.cursor === Row.thinking) void this.cycleThinking();
      else {
        if (this.cursor === Row.workspaceSize) {
          this.selected.workspaceSize = this.selected.workspaceSize === "compact" ? "max" : "compact";
        } else if (this.cursor === Row.generateSessionTitle) {
          this.selected.generateSessionTitle = !(this.selected.generateSessionTitle ?? DEFAULT_CONFIG.generateSessionTitle);
        } else if (this.cursor === Row.historyEnabled) {
          this.selected.historyEnabled = !(this.selected.historyEnabled ?? true);
        } else if (this.cursor === Row.desktopNotifications) {
          this.selected.desktopNotifications = !this.selected.desktopNotifications;
        } else if (this.cursor === Row.quickPreviewNotes) {
          const current = this.selected.quickPreviewNotes ?? DEFAULT_CONFIG.quickPreviewNotes;
          this.selected.quickPreviewNotes = QUICK_PREVIEW_NOTES[(QUICK_PREVIEW_NOTES.indexOf(current) + 1) % QUICK_PREVIEW_NOTES.length]!;
        } else if (this.cursor === Row.instructions) {
          this.selected.instructions = instructionModes[(instructionModes.indexOf(this.selected.instructions) + 1) % instructionModes.length]!;
        } else {
          const field = this.cursor === Row.tree ? "tree" : this.cursor === Row.skills ? "skills" : this.cursor === Row.enabled ? "enabled" : "referencedDirectories";
          const current = this.selected[field] ?? (field === "enabled" ? this.settingsContextEnabled : DEFAULT_CONFIG.projectContext.referencedDirectories.enabled);
          this.selected[field] = !current;
        }
        this.settingsNotice = "";
        this.settingsFailed = false;
        this.tui.requestRender();
      }
    } else {
      const groups = this.settingsGroups;
      const rows = groups.flatMap((group) => group.rows);
      const index = rows.indexOf(this.cursor);
      const direction = this.keys.matches(data, "tui.select.up") ? -1 : this.keys.matches(data, "tui.select.down") ? 1 : 0;
      if (!direction) return true;
      this.groupCursors[groups[this.settingsGroup]!.memory] = this.cursor;
      this.cursor = rows[(index + direction + rows.length) % rows.length]!;
      if (this.cursor === rows[0]) this.settingsScrollTop = 0;
      this.detailPage = 0;
      this.detailPages = 1;
      this.tui.requestRender();
    }
    return true;
  }

  private describeRows(innerWidth: number, enabled: boolean, output: ReturnType<typeof outputFeedback>) {
    const optimizer = this.settingsOptimizer;
    const blocked = output?.warning ? output.text : undefined;
    const descriptions = new Map<number, SettingRow>();
    const add = (index: number, label: string, value: string, note: string, disabled = false,
      options: Pick<SettingRow, "detail" | "shortLabel" | "shortValue" | "warning"> = {}) => {
      descriptions.set(index, { index, label, value: sanitizeTerminalText(value).replaceAll("\n", " "), note, disabled, ...options });
    };
    const history = this.selected.historyEnabled ?? true;
    const treeActive = enabled && this.selected.tree;
    const historyIssue = historyWarning(this.selected, enabled);
    const checkbox = (on: boolean) => on ? "[x] On" : "[ ] Off";
    // Inactive children remain editable; their choices take effect when project context is on.
    const projectValue = (value: string, on: boolean) => !enabled && on ? `${value} · inactive` : value;
    const projectCheckbox = (on: boolean) => projectValue(checkbox(on), on);
    const mode = this.selected.instructions;
    const references = this.selected.referencedDirectories ?? DEFAULT_CONFIG.projectContext.referencedDirectories.enabled;
    const hasSources = mode !== "off" || this.selected.tree || this.selected.skills || references;
    add(Row.enabled, "Project context", checkbox(enabled), enabled && !hasSources ? "No sources selected" : "Rules, skills and directories", false, {
      detail: enabled && !hasSources ? "All project sources are off. Enable a source below to include project context."
        : enabled ? "Controls whether Pi rules, skill metadata and directory listings can go to the optimizer. Does not control conversation history."
        : "No project context is sent to the optimizer. Child settings are kept but not applied. Conversation history is unaffected.",
    });
    const ruleValue = mode === "first" && !enabled ? "First only" : instructionLabels[mode];
    const ruleDetail = enabled || mode === "off" ? instructionDescriptions[mode]
      : "Project context is off: no Pi-loaded rules (e.g. AGENTS.md) go to the optimizer.";
    add(Row.instructions, "Project instructions", projectValue(ruleValue, mode !== "off"), "AGENTS.md and Pi rules", false, {
      shortLabel: "Rules", shortValue: mode === "first" && enabled ? (innerWidth < 20 ? "First" : "First only") : undefined,
      detail: `${ruleDetail} Main agent unchanged.`,
    });
    add(Row.tree, "Directory tree", projectCheckbox(this.selected.tree),
      treeActive && !history ? "Eligible on every request" : "Default tree without history", false, {
      shortLabel: "Tree", detail: !history && treeActive
        ? "History is off. The working directory listing can go to the optimizer on every request. @directory references are separate."
        : "Sends the default directory tree to the optimizer only if no history is included. @directory references are separate.",
    });
    add(Row.skills, "Skill metadata", projectCheckbox(this.selected.skills), "Skill names and descriptions", false, {
      shortLabel: "Skills", detail: "Includes names and descriptions only; does not run skills.",
    });
    add(Row.referencedDirectories, "Directory references", projectCheckbox(references), "Names from @directory refs", false, {
      shortLabel: "Dir refs", detail: "Sends names from @directory references, not file contents. Separate from the default tree.",
    });
    add(Row.historyEnabled, "Conversation history", checkbox(history), "Current branch only", false, {
      shortLabel: "History", detail: history
        ? "Includes visible user and assistant text up to both limits. This does not change local storage."
        : "History text is excluded. Counts and local storage are unchanged. Both limits are kept.",
      warning: historyIssue,
    });
    if (optimizer) {
      add(Row.model, "Default model", optimizer.model, "Save in picker", false, { shortLabel: "Model", warning: blocked,
        detail: (optimizer.model === "Not configured" ? "Choose a model. Refine does not use the main agent's model. " : "") + "Confirm in the selector to save." });
      add(Row.thinking, "Thinking", optimizer.thinking, optimizer.thinkingEnabled ? "Saves immediately" : "", !optimizer.thinkingEnabled,
        { warning: blocked, detail: optimizer.thinkingDetail ?? (optimizer.thinkingEnabled ? "Saves immediately." : undefined) });
      if (this.actions.editSystemPrompt) add(Row.prompt, "Optimization prompt", optimizer.prompt || "Built-in", "Applies next round", false, {
        warning: output?.prompt ? blocked : undefined,
        shortLabel: "Prompt", detail: "Refine's rewrite policy, not the main agent's prompt. Applies next round. Save in the prompt editor.",
      });
    }
    add(Row.shortcuts, "Keyboard shortcuts", "Configure", "Save in Shortcuts", false,
      { shortValue: "Edit", detail: "Save in Shortcuts with Ctrl+S, then /reload to apply." });
    add(Row.workspaceSize, "Workspace size", this.selected.workspaceSize === "compact" ? "Compact" : "Max", "After reopening Refine", false,
      { detail: "Compact uses a smaller workspace window. Reopen Refine after saving. Quick preview is unchanged." });
    const preview = this.selected.quickPreviewNotes ?? DEFAULT_CONFIG.quickPreviewNotes;
    add(Row.quickPreviewNotes, "Quick preview notes", quickPreviewNotesLabels[preview], "Next quick preview opening", false,
      { shortLabel: "Quick notes", detail: "Applies next time Quick Preview opens. Hidden in Compact keeps note shortcuts available. Expanded opens results in the taller reader." });
    const title = this.selected.generateSessionTitle ?? DEFAULT_CONFIG.generateSessionTitle;
    add(Row.generateSessionTitle, "Generate session title", title ? "On" : "Off", "Unnamed sessions only", false,
      { shortLabel: "Session title", detail: "Preview a title from the same rewrite. Applied on acceptance only if the session is still unnamed." });
    add(Row.desktopNotifications, "Desktop notifications", this.selected.desktopNotifications ? "On" : "Off", "Rewrite completion only", false,
      { shortLabel: "Notifications", detail: "Uses OSC 777 to notify on rewrite completion only." });

    for (const spec of Object.values(NUMBER_SETTINGS)) {
      const index = Row[spec.field];
      const value = numberSettingValue(this.selected, spec.field) / spec.scale;
      const historyLimit = index === Row.maxMessages || index === Row.historyMaxChars;
      const paused = historyLimit && !history;
      const cap = index === Row.maxOutputTokens ? output : undefined;
      const units = `${formatCount(value)} ${spec.unit}`;
      const note = cap?.warning ? "⚠ Default model blocked"
        : cap && optimizer?.capacity && value > optimizer.capacity.maxTokens ? `Model cap ${formatCount(optimizer.capacity.maxTokens)}`
        : spec.summary ?? "";
      add(index, spec.label, paused ? `${units} · inactive` : units, note, false, {
        warning: cap?.warning ? cap.text : historyLimit ? historyIssue : undefined,
        detail: paused ? "Conversation history is off. Editing this limit will not turn it on."
          : [spec.description, cap && !cap.warning ? cap.text : ""].filter(Boolean).join(" "),
        shortLabel: spec.shortLabel,
        shortValue: paused ? `${formatCount(value)} · off` : spec.shortUnit !== undefined ? `${formatCount(value)}${spec.shortUnit}` : undefined,
      });
    }
    return descriptions;
  }

  render(width: number): string[] {
    if (this.shortcutPage) return this.shortcutPage.render(this.layout(width), this.theme);
    if (this.optimizationPrompt) return this.optimizationPrompt.render(this.layout(width));
    if (this.numberInput) return renderNumberSetting(this.layout(width), this.numberInput, this.theme,
      this.saveProgress.visible, this.settingsFailed ? this.settingsNotice : "", this.settingsOptimizer?.capacity, this.selected);
    if (this.confirmingDiscard) return this.renderDiscard(width);
    const layout = this.layout(width);
    const { innerWidth } = layout;
    const { theme } = this;
    const saving = this.saveProgress.visible;
    const cacheKey = JSON.stringify([width, layout.height, this.selected, this.original, this.settingsOptimizer,
      this.settingsContextEnabled, saving, this.settingsNotice, this.settingsFailed]);
    if (cacheKey !== this.settingsCacheKey) {
      this.settingsFrames.clear();
      this.settingsCacheKey = cacheKey;
    }
    const frameKey = `${this.cursor}:${this.settingsScrollTop}:${this.detailPage}`;
    const cached = this.settingsFrames.get(frameKey);
    if (cached) {
      this.settingsScrollTop = cached.scrollTop;
      this.detailPages = cached.detailPages;
      return cached.lines;
    }
    const dirty = this.dirty;
    const message = sanitizeTerminalText(saving ? "Saving…" : this.settingsNotice);
    const notice = [message && theme.fg(!saving && this.settingsFailed ? "warning" : "muted", message),
      dirty && theme.fg("warning", "Unsaved settings changes")].filter(Boolean).join(theme.fg("muted", " · "));
    const optimizer = this.settingsOptimizer;
    const groups = this.settingsGroups;
    const group = groups[this.settingsGroup]!.label;
    const output = outputFeedback(optimizer?.capacity, numberSettingValue(this.selected, "maxOutputTokens"));
    const action = this.cursor === Row.thinking ? (optimizer?.thinkingEnabled ? "Cycle" : undefined)
      : this.cursor === Row.shortcuts ? "Edit" : this.cursor === Row.model ? "Choose" : this.cursor === Row.prompt || NUMBER_SETTINGS[this.cursor] ? "Edit"
      : this.cursor === Row.instructions || this.cursor === Row.quickPreviewNotes || this.cursor === Row.workspaceSize ? "Change" : "Toggle";
    const enterHint = (key: string, keyOnly = false): KeyHint[] => action ? [[key, keyOnly ? "" : action]] : [];
    // Saving has a fixed key and an explicit scope, independent of row focus.
    const backLabel = this.actions.returnToQuick ? "Back" : "Close";
    const close: KeyHint = ["Esc", dirty ? "Discard…" : backLabel];
    const compactClose: KeyHint = ["Esc", innerWidth < (dirty ? 19 : 17) ? "" : dirty ? "Discard" : backLabel];
    const groupHints: KeyHint[] = groups.length > 1 ? [["Tab", "Group"]] : [];
    const { tabs, footer } = this.hintLayout(layout,
      [close, ["Ctrl+S", dirty && innerWidth >= 64 ? "Save changes" : "Save"], ...enterHint("Enter"), ["↑↓", "Move"],
        ["←→", "Tabs"], ...groupHints],
      [compactClose, ["^S", innerWidth >= 11 ? "Save" : ""], ...enterHint("↵", innerWidth < 28), ["↑↓", ""],
        ["←→", innerWidth >= 35 ? "Tabs" : ""], ...groupHints]);
    const timing = group === "Context" && this.cursor !== Row.maxDraftChars ? "Context changes take effect next round" : "";
    const status = notice || (group === "Optimizer" && output?.warning && this.cursor !== Row.maxOutputTokens
      ? theme.fg("warning", output.prompt ? "⚠ Review Optimization prompt" : "⚠ Review Output token limit") : theme.fg("muted", timing));
    const header = [layout.headerHeight === 1 && notice ? status : theme.fg("text", theme.bold("Settings")), status];
    const chrome = panelHeader(layout, header, layout.headerHeight === 1 && notice ? [] : tabs, footer);
    const contentHeight = chrome.layout.bodyHeight;
    const rows: string[] = [];
    let focusStart = 0;
    let focusEnd = 0;
    let focusedDetail = "";
    let focusedWarning = "";
    const enabled = this.selected.enabled ?? this.settingsContextEnabled;
    const descriptions = this.describeRows(innerWidth, enabled, output);
    const entries: (SettingRow | string)[] = [];
    for (const section of groups) {
      if (entries.length) entries.push("");
      entries.push(theme.fg("text", theme.bold(section.label)));
      for (const index of section.rows) {
        if (index === Row.historyEnabled) entries.push("");
        const entry = descriptions.get(index);
        if (entry) entries.push(entry);
      }
    }
    const settings = entries.filter((entry): entry is SettingRow => typeof entry !== "string");
    const tableWidth = Math.min(innerWidth, 108);
    const labelWidth = Math.max(...settings.map(({ label }) => visibleWidth(label)));
    const valueRoom = tableWidth - labelWidth - 4;
    const widestValue = Math.max(...settings.map(({ value }) => visibleWidth(value)));
    // Leave room for whole descriptions when possible; model IDs never dictate the table width.
    const valueWidth = valueRoom >= 44 ? Math.min(widestValue, 34, valueRoom - 24) : valueRoom;
    const noteRoom = valueRoom - valueWidth - 2;
    const clip = (value: string, width: number) => stripVTControlCharacters(truncateToWidth(value, width, "…"));
    const pad = (value: string, width: number) => " ".repeat(Math.max(0, width - visibleWidth(value)));
    for (const entry of entries) {
      if (typeof entry === "string") { rows.push(entry); continue; }
      const { index, label, value, note, disabled, detail, shortLabel, warning, shortValue = value } = entry;
      const active = index === this.cursor;
      const changed = settingRowDirty(this.selected, this.original, index);
      let shownLabel = label;
      let shownValue = value;
      let gap = "";
      let description = "";
      if (valueRoom >= 19) {
        gap = pad(label, labelWidth) + (changed ? " " : "  ");
        const showNote = note && visibleWidth(note) <= noteRoom && visibleWidth(value) <= valueWidth;
        shownValue = clip(value, showNote ? valueWidth : valueRoom);
        if (showNote) description = pad(shownValue, valueWidth) + "  " + theme.fg(warning ? "warning" : "muted", note);
      } else {
        const available = Math.max(0, tableWidth - 2 - Number(changed));
        const fits = (name: string, val: string) => visibleWidth(name) + (val ? 2 + visibleWidth(val) : 0) <= available;
        if (!fits(label, value)) {
          if (fits(label, shortValue)) shownValue = shortValue;
          else {
            shownLabel = shortLabel ?? label;
            if (!fits(shownLabel, value)) shownValue = shortValue;
          }
        }
        if (shownValue && available >= 4) {
          const reserve = Math.min(visibleWidth(shownValue), Math.max(1, Math.floor((available - 2) / 3)));
          shownLabel = clip(shownLabel, available - 2 - reserve);
          gap = ": ";
          shownValue = clip(shownValue, available - 2 - visibleWidth(shownLabel));
        } else {
          shownLabel = clip(shownLabel, available);
          shownValue = "";
        }
      }
      const marker = (changed ? theme.fg("warning", "*") : "") +
        focusMarker(active, theme, tableWidth);
      const name = theme.fg(disabled ? "dim" : "text", active ? theme.bold(shownLabel) : shownLabel);
      const current = shownValue ? theme.fg(disabled ? "dim" : active ? "accent" : "muted", shownValue) : "";
      const row = marker + name + gap + current + description;
      if (active) {
        focusStart = rows.length;
        focusedWarning = warning ? "⚠ " + warning : "";
        focusedDetail = [changed ? "Ctrl+S to save." : "", shownValue !== value ? value : "", detail ?? note].filter(Boolean).join("\n");
      }
      rows.push(active ? theme.bg("selectedBg", row + pad(row, tableWidth)) : row);
      if (active) focusEnd = rows.length;
    }
    const contextOff = "Project context is off. Conversation history is unaffected.";
    const contextNotice = !enabled && group === "Context" && this.cursor !== Row.historyEnabled
      && this.cursor !== Row.maxMessages && this.cursor !== Row.historyMaxChars && this.cursor !== Row.maxDraftChars && contentHeight >= 4 && tableWidth >= 23
      ? [theme.fg("muted", visibleWidth(contextOff) <= tableWidth ? contextOff : "Project context is off.")] : [];
    const listAndDetailsHeight = contentHeight - contextNotice.length;
    const warningLines = focusedWarning ? wrapTextWithAnsi(focusedWarning, tableWidth) : [];
    const details = [...warningLines, ...(focusedDetail ? wrapTextWithAnsi(sanitizeTerminalText(focusedDetail), tableWidth) : [])];
    const usualDetailHeight = listAndDetailsHeight >= 12 ? 2 : listAndDetailsHeight >= 3 ? 1 : 0;
    const fitDetails = group === "Optimizer" || this.cursor === Row.maxDraftChars;
    // In the shortest viewports, keep the selected row rather than spend a
    // detail or paging-hint row on its neighbors.
    const listReserve = listAndDetailsHeight <= 3 ? 1 : Math.min(3, Math.ceil(listAndDetailsHeight / 2));
    const detailCapacity = Math.max(0, listAndDetailsHeight - listReserve);
    const detailHeight = fitDetails || details.length > usualDetailHeight ? Math.min(details.length, detailCapacity) : usualDetailHeight;
    const paged = detailHeight > 0 && details.length > detailHeight;
    const pageHint = paged && detailHeight >= 2 && innerWidth >= 13;
    const detailSize = detailHeight - Number(pageHint);
    this.detailPages = paged ? Math.ceil(details.length / detailSize) : 1;
    this.detailPage = Math.min(this.detailPage, this.detailPages - 1);
    const listHeight = listAndDetailsHeight - detailHeight;
    const maxStart = Math.max(0, rows.length - listHeight);
    let start = Math.min(this.settingsScrollTop, maxStart);
    if (focusStart < start) start = focusStart;
    else if (focusEnd > start + listHeight) start = Math.min(focusStart, focusEnd - listHeight);
    this.settingsScrollTop = Math.max(0, Math.min(start, maxStart));
    const body = rows.slice(this.settingsScrollTop, this.settingsScrollTop + listHeight);
    if (detailSize > 0 && details.length && body.length < listHeight) body.push("");
    const detailStart = this.detailPage * detailSize;
    body.push(...details.slice(detailStart, detailStart + detailSize).map((line, i) =>
      theme.fg(detailStart + i < warningLines.length ? "warning" : "muted", line)));
    if (pageHint) {
      const hint = `PgUp/PgDn · ${this.detailPage + 1}/${this.detailPages}`;
      body.push(theme.fg("muted", visibleWidth(hint) <= innerWidth ? hint : "PgUp/PgDn"));
    }
    if (contextNotice.length) {
      while (body.length < listAndDetailsHeight) body.push("");
      body.push(...contextNotice);
    }
    if (!layout.headerHeight && notice) body[0] = status;
    const lines = chrome.render(body, (text) => theme.fg("borderMuted", text));
    const frame = { lines, scrollTop: this.settingsScrollTop, detailPages: this.detailPages };
    this.settingsFrames.set(frameKey, frame);
    this.settingsFrames.set(`${this.cursor}:${this.settingsScrollTop}:${this.detailPage}`, frame);
    while (this.settingsFrames.size > frameCacheLimit) this.settingsFrames.delete(this.settingsFrames.keys().next().value!);
    return lines;
  }
}
