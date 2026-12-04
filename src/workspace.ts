import { matchesKey, parseKey, visibleWidth, type Component, type Focusable, type KeybindingsManager, type KeyId, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { PreviewPanel } from "./preview.js";
import { panelHeader, WORKSPACE_PAGES, type WorkspacePage } from "./panel-layout.js";
import { quickPanelHeight, workspaceFrame, workspaceLayout, workspaceOverlayWidth, workspaceViewport, type PanelPlacement } from "./workspace-overlay.js";
import { fittingKeyHints, formatBindingKey } from "./key-hints.js";
import { PromptInput } from "./prompt-input.js";
import { READING_WIDTH, sanitizeTerminalText } from "./presentation.js";
import type { AnimateRun } from "./ui/run-spinner.js";
import { TaskPanel, type TaskPanelActions, type TaskPanelPosition } from "./task-panel.js";
import type { HistoryStorageStatus } from "./history-store.js";
import { PreferencePanel, type PreferenceAudit } from "./preference-panel.js";
import { InlinePreferences } from "./inline-preferences.js";
import type { PreferenceRepository, RevisionDraft, SelectedPreference } from "./revision-preferences.js";
import { DEFAULT_SHORTCUTS } from "./config.js";
import { bindingHelp, piBindingOwner, resolvePreferenceShortcut } from "./shortcut-bindings.js";
import type { ContextSettings, SettingsResult } from "./settings.js";
import { SettingsPage, type SettingsOptimizer, type SettingsPageActions } from "./ui/settings-page.js";
import { RevisePage, type RevisionTarget } from "./ui/revise-page.js";
import type { SessionPreferenceTarget } from "./app/session-preferences.js";
export type { ContextSettings, SettingsResult } from "./settings.js";

interface WorkspaceActions {
  preferences?: { repository: PreferenceRepository; key?: KeyId | null; maxChars: number };
  sessionPreferences?: SessionPreferenceTarget;
  displayedRecordId?(): number | undefined;
  /** No save capability means this record is an adopted snapshot, never a selection target. */
  draftPreferences?(id?: number, original?: boolean, submitted?: boolean): {
    selected: SelectedPreference[];
    save?(selected: SelectedPreference[]): string | undefined;
    audit?: PreferenceAudit;
    nextRun?: boolean;
  } | undefined;
  original?(id?: number): { text: string; save(text: string): string | undefined; cancel(): void } | undefined;
  /** Session-owned text, independent of request snapshots and revision feedback. */
  inputDraft?: { text: string; save(text: string): void };
  inputCaptureOnly?(): boolean;
  historyStorage?(): HistoryStorageStatus;
  tasks?: TaskPanelActions;
  taskPosition?: TaskPanelPosition;
  context(): ContextSettings;
  contextEnabled(): boolean;
  optimizer?(): SettingsOptimizer;
  chooseModel?(context: ContextSettings): void;
  shortcutSettings?: SettingsPageActions["shortcutSettings"];
  editSystemPrompt?: SettingsPageActions["editSystemPrompt"];
  cycleThinking?(): Promise<SettingsResult>;
  saveContext(selected: ContextSettings): Promise<SettingsResult>;
  /** Undefined means the request was accepted; errors stay beside the retained input. */
  submit(text: string): string | undefined;
  /** Captures one actionable candidate; the callback rejects stale targets. */
  revision?(id?: number): RevisionTarget | undefined;
  /** Bounded in-memory drafts survive closing the overlay, never persisted to history. */
  revisionDrafts?: Map<string, RevisionDraft>;
}

/** One custom UI lifetime: internal navigation never restores the host editor/card. */
export class RefineWorkspace implements Component, Focusable {
  private mode: "main" | "result" | "context" | "input" = "main";
  private taskPanel?: TaskPanel;
  private returnToTasks = false;
  private inputReturnMode: "main" | "result" = "main";
  private settingsInitialized = false;
  private hasFocus = false;
  private readonly settings: SettingsPage;
  private readonly revise: RevisePage;
  private disposed = false;
  private inputError = "";
  private beforeInput = "";
  private readonly input: PromptInput;
  private readonly originalInput: PromptInput;
  private cancellingOriginal = false;
  private originalTarget?: ReturnType<NonNullable<WorkspaceActions["original"]>>;
  private inputKind: "draft" | "revision" | "original" = "draft";
  private preferencePanel?: PreferencePanel;
  private inlinePreferences?: InlinePreferences;
  private preferencesKey?: KeyId | null;
  readonly shortcutHelp: readonly string[];
  private preferencesKeyNotice = "";
  private lastWidth?: number;
  private outerWidth?: number;
  private frameEdge = { x: 0, y: 0 };
  private quickPanel = false;
  private get heightLimit() { return this.quickPanel ? quickPanelHeight(this.tui.terminal.rows) : undefined; }
  private readonly layout = (width: number) => workspaceLayout(this.outerWidth ?? width + 2, this.tui.terminal.rows, this.placement(), this.heightLimit);

  private get activeInput(): PromptInput { return this.inputKind === "original" ? this.originalInput : this.input; }

  constructor(
    private readonly panel: PreviewPanel,
    private readonly tui: TUI,
    private readonly theme: Theme,
    private readonly keys: KeybindingsManager,
    private readonly actions: WorkspaceActions,
    private readonly copyReadingText?: (text: string) => void,
    private readonly placement: () => PanelPlacement = () => "overlay",
  ) {
    this.panel.setLayoutProvider(this.layout);
    this.preferencesKey = actions.preferences?.key;
    if (actions.preferences && this.preferencesKey === undefined && actions.shortcutSettings) {
      this.preferencesKey = resolvePreferenceShortcut(actions.shortcutSettings.active, keys).key;
    }
    if (this.preferencesKey && piBindingOwner(keys, this.preferencesKey)) {
      this.preferencesKey = null;
      this.preferencesKeyNotice = "Preferences key conflicts with Pi bindings; use p in Prompts or Tab then Enter in Revise. ";
    }
    this.shortcutHelp = actions.shortcutSettings ? bindingHelp({ ...actions.shortcutSettings.active, preferencesKey: this.preferencesKey ?? null }) : [];
    panel.setShortcutHelp(this.shortcutHelp);
    if (actions.tasks && actions.preferences && actions.draftPreferences) {
      this.inlinePreferences = new InlinePreferences(actions.preferences.repository,
        (id) => actions.draftPreferences!(id, true), theme, keys, () => { if (!this.disposed) this.tui.requestRender(); });
    }
    if (actions.tasks) {
      const taskActions: TaskPanelActions = { ...actions.tasks,
        historyStorage: actions.historyStorage,
        inlinePreferences: this.inlinePreferences,
        sessionPreferences: !!actions.sessionPreferences,
        preferences: actions.preferences ? (id, original) => this.openDraftPreferences(id, original) : undefined,
        auditPreferences: actions.preferences ? (id, original) => this.openDraftPreferences(id, original, true) : undefined,
        preferencesKey: this.preferencesKey, shortcutHelp: this.shortcutHelp,
        revise: (id) => this.openRevision(id),
        editOriginal: (id) => this.openOriginal(id), activate: (id) => {
        const applied = actions.tasks!.activate(id);
        if (applied) this.showApplied(id);
        return applied;
      } };
      this.taskPanel = new TaskPanel(taskActions, theme, () => tui.terminal.rows, keys, false, actions.taskPosition, this.layout);
    }
    this.input = this.makeInput();
    this.input.editor.setText(actions.inputDraft?.text ?? "");
    this.settings = new SettingsPage(theme, keys, {
      context: () => actions.context(), contextEnabled: () => actions.contextEnabled(),
      get optimizer() { return actions.optimizer; },
      get chooseModel() { return actions.chooseModel; },
      shortcutSettings: actions.shortcutSettings,
      get editSystemPrompt() { return actions.editSystemPrompt; },
      get cycleThinking() { return actions.cycleThinking; },
      saveContext: (selected) => actions.saveContext(selected),
    }, () => this.makeInput(), this.layout, tui);
    this.revise = new RevisePage(theme, keys, {
      get preferences() { return !!actions.preferences; }, preferencesKey: this.preferencesKey, preferencesKeyNotice: this.preferencesKeyNotice,
      openPreferences: () => this.openPreferences(), back: () => this.switchMode(this.inputReturnMode),
      submitted: () => this.switchMode("result"),
    }, actions.revisionDrafts ?? new Map(), () => this.makeInput(), this.layout, tui);
    this.originalInput = this.makeInput();
    for (const input of [this.input, this.originalInput]) {
      input.editor.onSubmit = () => {
        const text = this.beforeInput;
        const error = input === this.originalInput ? (this.originalTarget ? this.originalTarget.save(text) : "Original prompt changed; reopen the editor.")
          : this.actions.submit(text);
        // Native Editor clears on submit. Submission reads our draft; it never consumes it.
        input.editor.setText(text);
        if (error) {
          this.inputError = error;
        } else {
          this.inputError = "";
          if (input === this.originalInput) {
            this.originalTarget = undefined;
            this.openTasks();
          } else this.switchMode("main");
        }
      };
    }
  }

  private makeInput(): PromptInput {
    const theme = this.theme;
    return new PromptInput(this.tui, {
      borderColor: (text) => theme.fg("borderMuted", text),
      selectList: {
        selectedPrefix: (text) => theme.fg("accent", text), selectedText: (text) => theme.fg("accent", text),
        description: (text) => theme.fg("muted", text), scrollInfo: (text) => theme.fg("muted", text),
        noMatch: (text) => theme.fg("warning", text),
      },
    });
  }

  get focused(): boolean { return this.hasFocus; }
  set focused(value: boolean) {
    this.hasFocus = value;
    this.input.editor.focused = value && !this.preferencePanel && this.mode === "input" && this.inputKind === "draft";
    this.revise.focused = value && !this.preferencePanel && this.mode === "input" && this.inputKind === "revision";
    this.originalInput.editor.focused = value && this.mode === "input" && this.inputKind === "original";
    this.settings.focused = value && this.mode === "context";
    if (this.preferencePanel) this.preferencePanel.focused = value;
    if (this.inlinePreferences) this.inlinePreferences.focused = value && !this.preferencePanel && this.mode === "main";
  }

  openRevision(id?: number, excerpt?: string): void {
    const target = this.actions.revision?.(id);
    if (!target) {
      const notice = "Result unavailable or send pending; reopen an actionable result to revise.";
      this.panel.setNotice(notice); this.taskPanel?.setNotice(notice);
      this.tui.requestRender();
      return;
    }
    this.inputKind = "revision";
    this.inputReturnMode = this.mode === "result" ? "result" : "main";
    const source = excerpt !== undefined ? undefined : this.inputReturnMode === "main"
      ? this.taskPanel?.snapshot(true) ?? this.panel.snapshot(true) : this.panel.snapshot(true);
    this.revise.open(target, source, excerpt);
    this.switchMode("input");
  }

  private openPreferences(): void {
    const options = this.actions.preferences;
    if (!options || this.preferencePanel) return;
    const draft = this.revise.preferenceDraft();
    this.preferencePanel = new PreferencePanel(this.tui, this.theme, this.keys, options.repository,
      draft.selected, draft.freeText, options.maxChars, {
        updateSelection: draft.updateSelection,
        back: () => this.closePreferences(),
      }, "revise", this.layout);
    this.focused = this.hasFocus;
    this.tui.requestRender();
  }

  openDraftPreferences(id?: number, original?: boolean, submitted = false): void {
    const options = this.actions.preferences;
    if (!options || this.preferencePanel) return;
    const target = this.actions.draftPreferences ? this.actions.draftPreferences(id, original, submitted) : { selected: [] };
    if (!target) {
      this.taskPanel?.setNotice("Preferences target changed; reopen Preferences.", "warning");
      return;
    }
    const save = submitted ? undefined : target.save;
    const session = !submitted && !save ? this.actions.sessionPreferences : undefined;
    this.preferencePanel = new PreferencePanel(this.tui, this.theme, this.keys, options.repository,
      session ? [] : target.selected, "", options.maxChars, {
        session,
        audit: submitted ? target.audit : undefined,
        updateSelection: save && ((selected) => {
          const error = save(selected);
          if (!error) this.taskPanel?.setNotice("", "muted");
          return error;
        }),
        back: () => this.closePreferences(),
      }, save ? target.nextRun ? "nextRun" : "refine" : session ? "session" : submitted ? "audit" : "manage", this.layout);
    this.focused = this.hasFocus;
    this.tui.requestRender();
  }

  private closePreferences(): void {
    this.preferencePanel?.dispose(); this.preferencePanel = undefined;
    void this.inlinePreferences?.refresh();
    this.focused = this.hasFocus;
    if (!this.disposed) this.tui.requestRender();
  }

  private openOriginal(id?: number): void {
    const target = this.actions.original?.(id);
    if (!target) return;
    if (id !== undefined) this.taskPanel?.openList();
    this.originalTarget = target;
    this.originalInput.editor.setText(target.text);
    this.inputKind = "original";
    this.inputReturnMode = "main";
    this.inputError = "";
    this.switchMode("input");
  }

  dispose(): void { this.disposed = true; this.settings.dispose(); this.inlinePreferences?.dispose(); this.preferencePanel?.dispose(); this.originalTarget?.cancel(); this.originalTarget = undefined; this.focused = false; }
  invalidate(): void {
    this.panel.invalidate();
    this.taskPanel?.invalidate();
    this.input.editor.invalidate();
    this.revise.invalidate();
    this.originalInput.editor.invalidate();
    this.preferencePanel?.invalidate();
    this.inlinePreferences?.invalidate();
    this.settings.invalidate();
    this.refreshSettings();
  }

  /** Called by host state refreshes; arrow navigation never queries the model registry. */
  refreshSettings(): void {
    if (this.mode !== "context") return;
    this.settings.refreshSettings();
  }

  private switchMode(mode: "main" | "result" | "context" | "input"): void {
    this.mode = mode;
    this.focused = this.hasFocus;
    this.tui.requestRender();
  }

  openHistory(focusEarlier = false): void {
    this.taskPanel?.openEarlier(focusEarlier);
    this.switchMode("main");
  }

  private showApplied(id: number): void {
    this.taskPanel?.openList();
    if (this.actions.taskPosition) {
      this.actions.taskPosition.selectedId = id;
      this.actions.taskPosition.selectedTaskId = undefined;
      this.actions.taskPosition.scroll = 0;
    }
    this.openResult(true);
  }

  choosingPreferences(): boolean { return !!this.preferencePanel; }
  inQuickChild(): boolean { return !!this.preferencePanel || this.mode === "input"; }
  get copyingSinglePane(): boolean {
    return this.mode === "main" && !this.preferencePanel && !!this.taskPanel?.copyingSinglePane;
  }
  isSettings(): boolean { return this.mode === "context"; }
  keepsOpenOnIdle(): boolean { return this.isSettings() || this.cancellingOriginal; }
  openTasks(): void { this.taskPanel?.openList(); this.switchMode("main"); }

  openResult(fromTasks = false): void { this.returnToTasks = fromTasks; this.switchMode("result"); }

  private navigatePage(direction: number): void {
    const page: WorkspacePage = this.mode === "context" ? "Settings" : "Prompts";
    const next = WORKSPACE_PAGES[(WORKSPACE_PAGES.indexOf(page) + direction + WORKSPACE_PAGES.length) % WORKSPACE_PAGES.length];
    if (next === "Settings") {
      if (!this.settingsInitialized) this.openSettings();
      else { this.switchMode("context"); this.refreshSettings(); }
    } else this.switchMode("main");
  }

  openSettings(selected = this.actions.context(), cursor?: number): void {
    this.settingsInitialized = true;
    this.settings.open(selected, cursor);
    this.switchMode("context");
  }

  /** Unhandled keys go to the host for overlay dismissal or guarded actions. */
  handleInput(data: string): boolean | "close" {
    if (this.disposed) return true;
    this.taskPanel?.clearReadingSelection();
    const shortcut = (this.actions.shortcutSettings?.active ?? DEFAULT_SHORTCUTS).optimize;
    const refineKey = !!shortcut && matchesKey(data, shortcut);
    if (this.preferencePanel) { this.preferencePanel.handleInput(data, refineKey); return true; }
    if (this.settings.editingNumber) { this.settings.handleInput(data, refineKey); return true; }
    const key = parseKey(data);
    if (this.mode === "input") {
      if (this.inputKind === "revision") return this.revise.handleInput(data, this.lastWidth, refineKey);
      if (this.keys.matches(data, "tui.select.cancel") || refineKey) {
        if (this.originalTarget) {
          // Discarding the only provisional record synchronously notifies the host that it is idle.
          this.cancellingOriginal = true;
          try { this.originalTarget.cancel(); }
          finally { this.cancellingOriginal = false; }
          this.originalTarget = undefined;
        }
        this.switchMode(this.inputReturnMode); // Back never discards the independent input draft.
      } else {
        this.beforeInput = this.activeInput.editor.getExpandedText();
        this.inputError = "";
        const input = this.activeInput;
        input.editor.handleInput(data);
        // Observe the final expanded value, not Editor's transient empty onSubmit value
        // or collapsed paste markers. Cursor movement and request refreshes do not save.
        const text = input.editor.getExpandedText();
        if (input === this.input && text !== this.beforeInput) this.actions.inputDraft?.save(text);
        this.tui.requestRender();
      }
      return true;
    }
    const activeTasks = this.mode === "main" ? this.taskPanel : undefined;
    if (activeTasks?.ownsInput()) {
      activeTasks.handleInput(data, refineKey);
      this.tui.requestRender();
      return true;
    }
    if (this.settings.busy) return true;
    if (this.mode === "context") {
      const handled = this.settings.handleInput(data, refineKey);
      if (handled) return handled;
      if (key !== "left" && key !== "right") return false;
    }
    if (refineKey) {
      if (!activeTasks?.handleInput(data, true)) return false;
      this.tui.requestRender();
      return true;
    }
    if (key === "left" || key === "right") {
      this.navigatePage(key === "left" ? -1 : 1);
      return true;
    }
    if (activeTasks?.handleInput(data)) {
      this.tui.requestRender();
      return true;
    }
    if (this.mode === "result" && this.returnToTasks && (key === "q" || this.keys.matches(data, "tui.select.cancel"))) {
      this.switchMode("main");
      return true;
    }
    if (key?.toLowerCase() === "f") {
      this.openRevision();
      return true;
    }
    if (this.mode === "result" && this.actions.sessionPreferences && (key === "P" || key === "shift+p")) {
      this.openDraftPreferences();
      return true;
    }
    if (key?.toLowerCase() === "p" || (this.mode === "result" && this.preferencesKey && matchesKey(data, this.preferencesKey))) {
      if (this.mode === "result" && this.actions.sessionPreferences) {
        this.openDraftPreferences(this.actions.displayedRecordId?.());
        return true;
      }
      this.panel.setNotice(`Press f to revise, then open Preferences with ${this.preferencesKey ? formatBindingKey(this.preferencesKey) + " or " : ""}Tab.`);
      this.tui.requestRender();
      return true;
    }
    if (key?.toLowerCase() === "i") {
      this.inputKind = "draft";
      this.inputReturnMode = this.mode === "result" ? "result" : "main";
      this.inputError = "";
      this.switchMode("input");
      return true;
    }
    return false;
  }

  handleMouse(event: TuiMouseEvent) {
    if (this.disposed || !this.hasFocus) return;
    const inner = { ...event, x: event.x - this.frameEdge.x, y: event.y - this.frameEdge.y };
    if (this.preferencePanel) return this.preferencePanel.handleMouse(inner);
    if (!this.copyReadingText) return;
    const panel = this.mode === "main" ? this.taskPanel : undefined;
    return panel?.handleReadingMouse(inner, this.copyReadingText);
  }

  render(width: number, animateRun?: AnimateRun, quickPanel = false): string[] {
    if (width < 1) return [];
    const copying = this.copyingSinglePane;
    // Keep the normal wrap width while the overlay covers the terminal's outer columns.
    const contentWidth = copying ? Math.min(width, workspaceOverlayWidth(this.tui.terminal.columns)) : width;
    this.outerWidth = contentWidth;
    const rows = this.tui.terminal.rows;
    const placement = this.placement();
    this.quickPanel = quickPanel;
    const preferences = quickPanel ? this.preferencePanel : undefined;
    const cap = this.heightLimit;
    const viewport = workspaceViewport(contentWidth, rows, placement, cap);
    const sideInset = Math.floor((width - contentWidth) / 2);
    this.frameEdge = { x: Number(viewport.framed) + sideInset, y: Number(viewport.framed) };
    const content = preferences ? preferences.render(viewport.width, workspaceLayout(contentWidth, rows, placement, cap))
      : this.renderContent(viewport.width, animateRun);
    const frame = workspaceFrame(contentWidth, rows, content, this.theme, placement, this.hasFocus, cap, { blankSides: copying });
    return sideInset ? frame.map(line => " ".repeat(sideInset) + line) : frame;
  }

  private renderContent(width: number, animateRun?: AnimateRun): string[] {
    this.lastWidth = width;
    if (this.preferencePanel) return this.preferencePanel.render(width);
    if (this.mode === "context") return this.settings.render(width);
    if (this.mode === "input" && this.inputKind === "revision") return this.revise.render(width);
    if (this.mode === "result") return this.panel.render(width, animateRun);
    if (this.mode === "main") return this.taskPanel?.render(width, animateRun) ?? this.panel.render(width, animateRun);
    const layout = this.layout(width);
    const { innerWidth } = layout;
    const { theme } = this;
    if (this.mode !== "input") return [];
    const cursor = this.activeInput.editor.getCursor();
    const action = this.inputKind === "original" ? "Save" : this.actions.inputCaptureOnly?.() ? "Add unsent" : "Refine";
    const title = theme.fg("text", theme.bold(this.inputKind === "original" ? "Edit original prompt" : "Input"));
    const position = theme.fg("muted", `Ln ${cursor.line + 1}`);
    const metadata = visibleWidth(title) + visibleWidth(position) + 2 <= innerWidth ? [position] : [];
    const status = theme.fg(this.inputError ? "warning" : "muted", sanitizeTerminalText(this.inputError || (this.inputKind === "original"
      ? "Saves without running" : "Not sent to main agent")));
    const header = [layout.headerHeight === 1 && this.inputError ? status : title, status];
    const hints = innerWidth < 30
      ? fittingKeyHints([["Esc", innerWidth >= 20 ? "Back" : ""], ["↵", action], ["⇧↵", "NL"]], innerWidth, theme, " ")
      : fittingKeyHints([["Esc", "Back"], ["Enter", action], ["Shift+Enter", "Newline"]], innerWidth, theme);
    const chrome = panelHeader(layout, header, this.inputError && layout.headerHeight < 2 ? [] : metadata, hints);
    const body = this.activeInput.render(Math.min(innerWidth, READING_WIDTH), chrome.layout.bodyHeight);
    if (this.inputError && !layout.headerHeight) body.unshift(status);
    return chrome.render(body, (text) => theme.fg("borderMuted", text));
  }
}
