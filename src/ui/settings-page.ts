import { stripVTControlCharacters } from "node:util";
import { parseKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type KeybindingsManager } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { panelConfirmation, panelHeader, workspaceTabs, type PanelLayout, type PanelLayoutProvider } from "../panel-layout.js";
import { discardKeyHints, passiveHeaderHints, type KeyHint } from "../key-hints.js";
import type { PromptInput } from "../prompt-input.js";
import { sanitizeTerminalText } from "../presentation.js";
import { DEFAULT_CONFIG, QUICK_PREVIEW_NOTES, type QuickPreviewNotes } from "../config.js";
import { NUMBER_SETTINGS, numberSettingValue, parseNumberSettingValue, settingsDirty, type ContextSettings, type NumberSettingSpec, type SettingsResult } from "../settings.js";
import { DelayedProgress } from "./delayed-progress.js";
import { renderNumberSetting, type NumberSettingDraft } from "./number-setting-view.js";
import { OptimizationPromptPage, type OptimizationPromptTarget } from "./optimization-prompt-page.js";
import { OptimizationPromptList } from "./optimization-prompt-list.js";
import { ShortcutPage, type ShortcutSettings } from "./shortcut-page.js";
import { t } from "../i18n/index.js";

const shortcutsRow = 14;
const desktopNotificationsRow = 15;
const generateSessionTitleRow = 16;
const workspaceSizeRow = 17;
const instructionModes = ["first", "always", "off"] as const;
const instructionLabels = { first: t("First request only"), always: t("Always"), off: t("Off") };
const instructionDescriptions = {
  first: t("Pi rules (e.g. AGENTS.md): optimizer's first request per task, not Revise."),
  always: t("Pi-loaded rules (e.g. AGENTS.md) may go to the optimizer, even in Revise."),
  off: t("No Pi-loaded rules (e.g. AGENTS.md) are sent to the optimizer."),
};

const quickPreviewNotesRow = 13;
const quickPreviewNotesLabels: Record<QuickPreviewNotes, string> = {
  hidden: t("Hidden in Compact"), compact: t("Below result"), expanded: t("Expanded"),
};

export interface SettingsOptimizer { model: string; thinking: string; thinkingEnabled: boolean; thinkingDetail?: string; prompt?: string }

export interface SettingsPageActions {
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
  private cursor = 0;
  private settingsScrollTop = 0;
  private groupCursors = [0, 3];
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
    this.cursor = this.settingsGroups.flatMap((group) => group.rows).includes(cursor) ? cursor : 0;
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
      { label: "Context", rows: [6, 0, 1, 2, 7, 8, 9, ...(optimizer ? [] : [12])], memory: 0 },
      ...(optimizer ? [{ label: "Optimizer", rows: [3, 4, ...(this.actions.editSystemPrompt ? [5] : []), 10, 11, 12, quickPreviewNotesRow, generateSessionTitleRow, desktopNotificationsRow], memory: 1 }] : []),
      { label: "Interface", rows: [...(this.actions.shortcutSettings ? [shortcutsRow] : []), workspaceSizeRow], memory: 2 },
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
        this.settingsNotice = t("Could not save settings. Retry with Ctrl+S.");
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
        editor.error = t("Enter {min}–{max} {unit}{note}.", { min: spec.min, max: spec.max, unit: spec.unit, note: spec.scale === 1 ? " (whole numbers)": "" });
        editor.preset = undefined;
        this.focused = this.hasFocus;
      } else {
        this.selected[spec.field] = value * spec.scale;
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
    const title = theme.fg("text", theme.bold(layout.innerWidth >= 26 ? t("Discard unsaved settings?") : t("Discard changes?")));
    const hints = discardKeyHints(layout.innerWidth, theme);
    const details = wrapTextWithAnsi(t("Discarding closes the workspace."), Math.min(layout.innerWidth, 56));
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
        this.settingsNotice = t("Could not save thinking level.");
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
    if (cancel) {
      if (!settingsDirty(this.selected, this.original)) return false;
      this.confirmingDiscard = true;
      this.tui.requestRender();
    } else if (key === "tab") {
      if (this.settingsGroups.length > 1) this.switchSettingsGroup();
    } else if (key === "pageUp" || key === "pageDown") {
      this.detailPage = Math.max(0, Math.min(this.detailPages - 1, this.detailPage + (key === "pageUp" ? -1 : 1)));
      this.tui.requestRender();
    } else if (key === "ctrl+s") {
      void this.saveSettings();
    } else if (this.actions.optimizer && this.keys.matches(data, "app.thinking.cycle")) {
      void this.cycleThinking();
    } else if (this.keys.matches(data, "tui.input.submit") || key === "space") {
      if (this.cursor === shortcutsRow && this.actions.shortcutSettings) {
        this.shortcutPage = new ShortcutPage(this.actions.shortcutSettings, this.keys, () => {
          this.shortcutPage?.dispose(); this.shortcutPage = undefined; this.tui.requestRender();
        }, () => this.tui.requestRender());
        this.tui.requestRender();
      } else if (NUMBER_SETTINGS[this.cursor]) this.editNumber(NUMBER_SETTINGS[this.cursor]!);
      else if ([0, 1, 2, 6, 7, quickPreviewNotesRow, generateSessionTitleRow, desktopNotificationsRow, workspaceSizeRow].includes(this.cursor)) {
        if (this.cursor === workspaceSizeRow) {
          this.selected.workspaceSize = this.selected.workspaceSize === "compact" ? "max" : "compact";
        } else if (this.cursor === generateSessionTitleRow) {
          this.selected.generateSessionTitle = !(this.selected.generateSessionTitle ?? DEFAULT_CONFIG.generateSessionTitle);
        } else if (this.cursor === desktopNotificationsRow) {
          this.selected.desktopNotifications = !this.selected.desktopNotifications;
        } else if (this.cursor === quickPreviewNotesRow) {
          const current = this.selected.quickPreviewNotes ?? DEFAULT_CONFIG.quickPreviewNotes;
          this.selected.quickPreviewNotes = QUICK_PREVIEW_NOTES[(QUICK_PREVIEW_NOTES.indexOf(current) + 1) % QUICK_PREVIEW_NOTES.length]!;
        } else if (this.cursor === 0) {
          this.selected.instructions = instructionModes[(instructionModes.indexOf(this.selected.instructions) + 1) % instructionModes.length]!;
        } else {
          const field = this.cursor === 1 ? "tree" : this.cursor === 2 ? "skills" : this.cursor === 6 ? "enabled" : "referencedDirectories";
          const current = this.selected[field] ?? (field === "enabled" ? this.settingsContextEnabled : DEFAULT_CONFIG.projectContext.referencedDirectories.enabled);
          this.selected[field] = !current;
        }
        this.settingsNotice = "";
        this.settingsFailed = false;
        this.tui.requestRender();
      } else if (this.cursor === 3) this.actions.chooseModel?.({ ...this.selected });
      else if (this.cursor === 5) this.openOptimizationPrompt();
      else void this.cycleThinking();
    } else {
      const groups = this.settingsGroups;
      const rows = groups.flatMap((group) => group.rows);
      const index = rows.indexOf(this.cursor);
      const direction = this.keys.matches(data, "tui.select.up") ? -1 : this.keys.matches(data, "tui.select.down") ? 1 : 0;
      if (!direction) return true;
      this.groupCursors[groups[this.settingsGroup]!.memory] = this.cursor;
      this.cursor = rows[(index + direction + rows.length) % rows.length]!;
      this.detailPage = 0;
      this.detailPages = 1;
      this.tui.requestRender();
    }
    return true;
  }
  render(width: number): string[] {
    if (this.shortcutPage) return this.shortcutPage.render(this.layout(width), this.theme);
    if (this.optimizationPrompt) return this.optimizationPrompt.render(this.layout(width));
    if (this.numberInput) return renderNumberSetting(this.layout(width), this.numberInput, this.theme,
      this.saveProgress.visible, this.settingsFailed ? this.settingsNotice : "");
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
    const dirty = settingsDirty(this.selected, this.original);
    const message = sanitizeTerminalText(saving ? t("Saving...") : this.settingsNotice);
    const notice = [message && theme.fg(!saving && this.settingsFailed ? "warning" : "muted", message),
      dirty && theme.fg("warning", t("Unsaved settings changes"))].filter(Boolean).join(theme.fg("muted", " · "));
    const optimizer = this.settingsOptimizer;
    const groups = this.settingsGroups;
    const group = groups[this.settingsGroup]!.label;
    const action = this.cursor === 4 ? (optimizer?.thinkingEnabled ? t("Cycle") : undefined)
      : this.cursor === shortcutsRow ? t("Edit") : this.cursor === 3 ? t("Choose") : this.cursor === 5 || NUMBER_SETTINGS[this.cursor] ? t("Edit") : this.cursor === 0 || this.cursor === quickPreviewNotesRow || this.cursor === workspaceSizeRow ? t("Change") : t("Toggle");
    const enterHint = (key: string, keyOnly = false): KeyHint[] => action ? [[key, keyOnly ? "" : action]] : [];
    // Saving has a fixed key and an explicit scope, independent of row focus.
    const close: KeyHint = ["Esc", dirty ? t("Discard…") : t("Close")];
    const compactClose: KeyHint = ["Esc", innerWidth < (dirty ? 19 : 17) ? "" : dirty ? t("Discard") : t("Close")];
    const groupHints: KeyHint[] = groups.length > 1 ? [["Tab", t("Group")]] : [];
    const { tabs, footer } = this.hintLayout(layout,
      [close, ["Ctrl+S", t("Save")], ["↑↓", t("Move")], ...enterHint("Enter"),
        ["←→", t("Tabs")], ...groupHints],
      [compactClose, ["^S", innerWidth >= 11 ? t("Save") : ""], ["↑↓", ""], ...enterHint("↵", innerWidth < 28),
        ["←→", innerWidth >= 35 ? t("Tabs") : ""], ...groupHints]);
    const timing = group === "Context" && this.cursor !== 12 ? t("Context changes take effect next round") : "";
    const status = notice || theme.fg("muted", timing);
    const header = [layout.headerHeight === 1 && notice ? status : theme.fg("text", theme.bold(t("Settings"))), status];
    const chrome = panelHeader(layout, header, layout.headerHeight === 1 && notice ? [] : tabs, footer);
    const contentHeight = chrome.layout.bodyHeight;
    const rows: string[] = [];
    let focusStart = 0;
    let focusEnd = 0;
    let focusedDetail = "";
    type SettingRow = { index: number; label: string; value: string; note: string; affordance: string; disabled: boolean;
      detail?: string; shortLabel?: string; shortValue?: string };
    const entries: (SettingRow | string)[] = [];
    const add = (index: number, label: string, value: string, note: string, affordance = "", disabled = false,
      options: Pick<SettingRow, "detail" | "shortLabel" | "shortValue"> = {}) => {
      entries.push({ index, label, value: sanitizeTerminalText(value).replaceAll("\n", " "), note, affordance, disabled, ...options });
    };
    const enabled = this.selected.enabled ?? this.settingsContextEnabled;
    const addContext = () => {
      const checkbox = (on: boolean) => on ? "[x] On" : "[ ] Off";
      // Inactive children remain editable; their choices take effect when project context is on.
      const projectValue = (value: string, on: boolean) => !enabled && on ? `${value} · inactive` : value;
      const projectCheckbox = (on: boolean) => !enabled && on ? t("On · inactive") : checkbox(on);
      add(6, t("Project context"), checkbox(enabled), t("Rules, skills and directories"), "", false, {
        detail: enabled ? "Controls whether Pi rules, skill metadata and directory listings can go to the optimizer. Does not control conversation history."
          : "No project context is sent to the optimizer. Child settings are kept but not applied. Conversation history is unaffected.",
      });
      const mode = this.selected.instructions;
      const ruleValue = mode === "first" && !enabled ? t("First only") : instructionLabels[mode];
      const ruleDetail = enabled || mode === "off" ? instructionDescriptions[mode]
        : t("Project context is off: no Pi-loaded rules (e.g. AGENTS.md) go to the optimizer.");
      add(0, t("Project instructions"), projectValue(ruleValue, mode !== "off"), t("AGENTS.md and Pi rules"), "›", false, {
        shortLabel: t("Rules"), shortValue: mode === "first" && enabled ? (innerWidth < 20 ? t("First") : t("First only")) : undefined,
        detail: `${ruleDetail} Main agent unchanged.`,
      });
      add(1, t("Directory tree"), projectCheckbox(this.selected.tree), t("Default tree without history"), "", false, {
        shortLabel: t("Tree"), detail: t("Sends the default directory tree to the optimizer only if no history is included. @directory references are separate."),
      });
      add(2, t("Skill metadata"), projectCheckbox(this.selected.skills), t("Skill names and descriptions"), "", false, {
        shortLabel: t("Skills"), detail: t("Includes names and descriptions only; does not run skills."),
      });
      const references = this.selected.referencedDirectories ?? DEFAULT_CONFIG.projectContext.referencedDirectories.enabled;
      add(7, t("Directory references"), projectCheckbox(references), t("Names from @directory refs"), "", false, {
        shortLabel: t("Dir refs"), detail: t("Sends names from @directory references, not file contents. Separate from the default tree."),
      });
    };
    const addOptimizer = () => {
      if (!optimizer) return;
      add(3, t("Default model"), optimizer.model === "Not configured" ? t("Not configured") : optimizer.model, "", "›", false, { shortLabel: t("Model"),
        detail: optimizer.model === "Not configured" ? t("Choose a model. Refine does not use the main agent's model.") : "" });
      add(4, t("Thinking"), optimizer.thinking, "", optimizer.thinkingEnabled ? "›" : "", !optimizer.thinkingEnabled,
        { detail: optimizer.thinkingDetail });
      if (this.actions.editSystemPrompt) add(5, t("Optimization prompt"), optimizer.prompt ?? "", t("Applies next round"), "›", false, {
        shortLabel: t("Prompt"), detail: t("Refine's rewrite policy, not the main agent's prompt. Applies next round."),
      });
    };
    for (const section of groups) {
      if (entries.length) entries.push("");
      if (groups.length > 1) entries.push(theme.fg("text", theme.bold(t(section.label))));
      if (section.label === "Context") addContext();
      else if (section.label === "Optimizer") addOptimizer();
      for (const index of section.rows) {
        if (index === shortcutsRow) {
          add(index, t("Keyboard shortcuts"), "", "", "›", false, { detail: t("Change Refine shortcuts for the Pi editor.") });
          continue;
        }
        if (index === workspaceSizeRow) {
          add(index, "Workspace size", this.selected.workspaceSize === "compact" ? t("Compact") : t("Max"), t("After reopening Refine"), "›", false,
            { detail: t("Compact uses a smaller workspace window. Reopen Refine after saving. Quick preview is unchanged.") });
          continue;
        }
        if (index === quickPreviewNotesRow) {
          const mode = this.selected.quickPreviewNotes ?? DEFAULT_CONFIG.quickPreviewNotes;
          add(index, t("Quick preview notes"), quickPreviewNotesLabels[mode], t("Next quick preview opening"), "›", false,
            { shortLabel: t("Quick notes"), detail: t("Applies next time Quick Preview opens. Hidden in Compact keeps note shortcuts available. Expanded opens results in the taller reader.") });
          continue;
        }
        if (index === generateSessionTitleRow) {
          const enabled = this.selected.generateSessionTitle ?? DEFAULT_CONFIG.generateSessionTitle;
          add(index, t("Generate session title"), enabled ? "On": t("Off"), t("Unnamed sessions only"), "", false,
            { shortLabel: t("Session title"), detail: t("Preview a title from the same rewrite. Applied on acceptance only if the session is still unnamed.") });
          continue;
        }
        if (index === desktopNotificationsRow) {
          add(index, t("Desktop notifications"), this.selected.desktopNotifications ? "On": t("Off"), t("Rewrite completion only"), "", false,
            { shortLabel: t("Notifications"), detail: t("Uses OSC 777 to notify on rewrite completion only.") });
          continue;
        }
        const spec = NUMBER_SETTINGS[index];
        if (!spec) continue;
        const value = numberSettingValue(this.selected, spec.field) / spec.scale;
        add(index, spec.label, value === 0 ? t("Off") : `${value} ${spec.unit}`, spec.summary ?? "", "›", false, {
          detail: spec.description, shortLabel: spec.shortLabel,
          shortValue: value !== 0 && spec.shortUnit !== undefined ? `${value}${spec.shortUnit}` : undefined,
        });
      }
    }
    const settings = entries.filter((entry): entry is SettingRow => typeof entry !== "string");
    const tableWidth = Math.min(innerWidth, 108);
    const labelWidth = Math.max(...settings.map(({ label }) => visibleWidth(label)));
    const valueRoom = tableWidth - labelWidth - 4;
    const widestValue = Math.max(...settings.map(({ value, affordance }) => visibleWidth(value) + (affordance ? 2 : 0)));
    // Leave room for whole descriptions when possible; model IDs never dictate the table width.
    const valueWidth = valueRoom >= 44 ? Math.min(widestValue, 34, valueRoom - 24) : valueRoom;
    const noteRoom = valueRoom - valueWidth - 2;
    const clip = (value: string, width: number) => stripVTControlCharacters(truncateToWidth(value, width, "…"));
    const pad = (value: string, width: number) => " ".repeat(Math.max(0, width - visibleWidth(value)));
    for (const entry of entries) {
      if (typeof entry === "string") { rows.push(entry); continue; }
      const { index, label, value, note, affordance, disabled, detail, shortLabel, shortValue = value } = entry;
      const active = index === this.cursor;
      const suffix = affordance && tableWidth >= 20 ? ` ${affordance}` : "";
      const suffixWidth = visibleWidth(suffix);
      let shownLabel = label;
      let shownValue = value;
      let gap = "";
      let description = "";
      if (valueRoom >= 19) {
        gap = pad(label, labelWidth) + "  ";
        const showNote = note && visibleWidth(note) <= noteRoom && visibleWidth(value) + suffixWidth <= valueWidth;
        shownValue = clip(value, (showNote ? valueWidth : valueRoom) - suffixWidth);
        if (showNote) description = pad(shownValue + suffix, valueWidth) + "  " + theme.fg("muted", note);
      } else {
        const available = Math.max(0, tableWidth - 2 - suffixWidth);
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
      const marker = active ? theme.fg("accent", tableWidth < 2 ? "›" : "› ") : "  ".slice(0, tableWidth);
      const name = theme.fg(disabled ? "dim" : "text", active ? theme.bold(shownLabel) : shownLabel);
      const current = shownValue ? theme.fg(disabled ? "dim" : active ? "accent" : "muted", shownValue) : "";
      const row = marker + name + gap + current + (suffix ? theme.fg("muted", suffix) : "") + description;
      if (active) {
        focusStart = rows.length;
        focusedDetail = [shownValue !== value ? value : "", detail ?? note].filter(Boolean).join("\n");
      }
      rows.push(active ? theme.bg("selectedBg", row + pad(row, tableWidth)) : row);
      if (active) focusEnd = rows.length;
    }
    const contextOff = t("Project context is off. Conversation history is unaffected.");
    const contextNotice = !enabled && group === "Context" && contentHeight >= 4 && tableWidth >= 23
      ? [theme.fg("muted", visibleWidth(contextOff) <= tableWidth ? contextOff : t("Project context is off."))] : [];
    const listAndDetailsHeight = contentHeight - contextNotice.length;
    const details = focusedDetail ? wrapTextWithAnsi(sanitizeTerminalText(focusedDetail), tableWidth) : [];
    const usualDetailHeight = listAndDetailsHeight >= 12 ? 2 : listAndDetailsHeight >= 3 ? 1 : 0;
    const fitDetails = group === "Optimizer" || this.cursor === 12;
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
    body.push(...details.slice(detailStart, detailStart + detailSize).map((line) => theme.fg("muted", line)));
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
    while (this.settingsFrames.size > 32) this.settingsFrames.delete(this.settingsFrames.keys().next().value!);
    return lines;
  }
}
