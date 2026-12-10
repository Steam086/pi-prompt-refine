import { decodeKittyPrintable, getKeybindings, isKeyRelease, Input, parseKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type KeybindingsManager, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { focusHeading, focusLabel, panelConfirmation, panelHeader, panelLayout, type PanelLayout, type PanelLayoutProvider } from "./panel-layout.js";
import { confirmationKeyHints, fittingKeyHints, keyHelpSections, type KeyHelpSection, type KeyHint } from "./key-hints.js";
import { makePromptInput, type PromptInput } from "./prompt-input.js";
import { requirementsDocument } from "./ui/requirements-document.js";
import { sanitizeTerminalText } from "./presentation.js";
import { selectionWindow } from "./selection-window.js";
import { PREFERENCE_SOURCE_LABELS, renderPreferenceRow, renderPreferenceSummary } from "./preference-row.js";
import type { SessionPreferenceChange, SessionPreferenceTarget } from "./app/session-preferences.js";
import { DelayedProgress } from "./ui/delayed-progress.js";
import { PreferenceDefaultsView } from "./ui/preference-defaults-view.js";
import { PreferenceClicks, preferenceHeading, preferencePanes, preferenceTabWidth } from "./ui/preference-navigation.js";
import { preferenceListGrouping, preferenceRankingWarning, rankPreferenceChoices, recordPreferenceSelection } from "./ui/preference-list.js";
import { t } from "./i18n/index.js";
import { preferenceGroup, RESULT_NOTE_HINT, composeRevision, preferenceContentKey, preferenceKey, preferenceSelectionLabel,
  preferenceValidationIssue, searchPreferences, selectPreference, PREFERENCE_SELECTION_LIMIT,
  type PreferenceLibrary, type PreferenceMetadata, type PreferenceRepository, type PreferenceScope, type PreferenceValue, type RevisionPreference, type SelectedPreference } from "./revision-preferences.js";

type TextField = "name" | "instruction" | "description";
type ChoiceField = "scope" | "type";
const FORM_FIELDS = ["name", "instruction", "scope", "type", "description", "save"] as const;
type FormField = typeof FORM_FIELDS[number];
type Form = {
  kind: "new" | "library";
  expected?: RevisionPreference;
  scope: PreferenceScope;
  name: Input;
  rawName: string;
  initialEditorName: string;
  body: PromptInput;
  description: Input;
  rawDescription: string;
  initialEditorDescription: string;
  metadata?: PreferenceMetadata;
  rawBody: string;
  initialEditorBody: string;
  focus: FormField;
  editing: boolean;
  top: number;
};

type DocumentPart = { text: string; color: "text" | "muted" | "warning" | "error"; heading?: boolean };
type PreferenceDocument = DocumentPart[];
type Page = { kind: "list" | "defaults" } | { kind: "read"; title: string; document: PreferenceDocument; scroll: number }
  | { kind: "help"; sections: KeyHelpSection[]; scroll: number }
  | { kind: "form"; form: Form }
  | { kind: "temporary"; input: PromptInput }
  | { kind: "delete"; entry: RevisionPreference; document: PreferenceDocument };
type Action = "new" | "edit" | "delete";
const ACTIONS = [
  { id: "new", key: "n" },
  { id: "edit", key: "e" },
  { id: "delete", key: "x" },
] as const;
const KINDS = ["rewrite", "result"] as const;
const SCOPES = ["project", "global"] as const;
const TYPE_LABELS = KINDS.map((kind) => preferenceGroup({ metadata: { kind, description: "", activation: "manual" } }));
const SHORT_TYPES = [t("Rewrite"), t("Result")];
const TYPE_HELP = {
  rewrite: t("Guides how Refine rewrites the prompt."),
  result: RESULT_NOTE_HINT,
};
const textEditBindings = ["cursorLineStart", "cursorLineEnd", "deleteToLineStart", "deleteToLineEnd",
  "deleteCharBackward", "deleteCharForward", "yank"] as const;
const isTextField = (field: FormField): field is TextField => field === "name" || field === "instruction" || field === "description";
const scopeLabel = (scope: PreferenceScope) => scope === "project" ? t("Project") : t("Global");

function moveFormFocus(form: Form, step: number): void {
  const fields: readonly FormField[] = form.kind === "new" ? FORM_FIELDS : FORM_FIELDS.filter((field) => field !== "scope");
  form.focus = fields[(fields.indexOf(form.focus) + step + fields.length) % fields.length]!;
  form.editing = false;
}

function cycleChoice<T>(values: readonly T[], current?: T): T {
  const index = current === undefined ? -1 : values.indexOf(current);
  return values[(index + 1) % values.length]!;
}

export interface PreferenceAudit {
  scope?: "Original" | "Revision";
  unavailable?: string;
}
type PreferencePanelActions = {
  back(): void;
  updateSelection?(selected: SelectedPreference[], temporaryInstruction?: string): string | undefined;
  session?: SessionPreferenceTarget;
  audit?: PreferenceAudit;
};

export class PreferencePanel {
  private page: Page = { kind: "list" };
  private library: PreferenceLibrary = { entries: [], errors: {} };
  private allSearch = new Input({ prompt: "" });
  private selectedSearch = new Input({ prompt: "" });
  private get search(): Input { return this.selectedOnly ? this.selectedSearch : this.allSearch; }
  private selected: SelectedPreference[];
  private get selectable(): boolean { return this.purpose !== "manage" && this.purpose !== "audit"; }
  private get canManageEntries(): boolean { return this.purpose !== "audit" && !this.selectedOnly; }
  private readonly defaults: PreferenceDefaultsView;
  private readonly clicks = new PreferenceClicks();
  private quick = false;
  private detailKey?: string;
  private detailScroll = 0;
  private detailViewport?: { x: number; y: number; width: number; height: number; maxScroll: number };
  private get canOpenDefaults(): boolean { return this.purpose !== "audit" && this.defaults.supported; }
  private focus: "search" | "list" = "list";
  private index = 0;
  private top = 0;
  private navigationDirection = 1;
  private selectedOnly = false;
  private allView: { index: number; top: number; direction: number; key?: string } = { index: 0, top: 0, direction: 1 };
  private contentVersion = 0;
  private entriesCache?: { query: string; version: number; entries: RevisionPreference[] };
  private descriptionCache?: { entry: RevisionPreference; version: number; compact: boolean; document: PreferenceDocument };
  private documents: { document: PreferenceDocument; width: number; lines: string[] }[] = [];
  private notice = "";
  private noticeColor: "muted" | "warning" | "error" = "muted";
  private loading = false;
  private readonly progress = new DelayedProgress(() => this.redraw());
  private disposed = false;
  private hasFocus = false;
  private viewport = 1;
  private requirementsChars = 0;

  constructor(
    private readonly tui: TUI, private readonly theme: Theme, private readonly keys: KeybindingsManager,
    private readonly repository: PreferenceRepository, selected: readonly SelectedPreference[],
    private freeText: string, private readonly maxChars: number,
    private readonly actions: PreferencePanelActions,
    private readonly purpose: "revise" | "refine" | "nextRun" | "session" | "manage" | "audit" = "revise",
    private readonly layout: PanelLayoutProvider = (width) => panelLayout(width, this.tui.terminal.rows),
  ) {
    this.defaults = new PreferenceDefaultsView(repository, () => this.library, (library) => this.setLibrary(library),
      () => this.loading, () => this.redraw());
    this.selected = structuredClone([...selected]);
    this.selectedOnly = purpose === "audit";
    this.requirementsChars = composeRevision(this.selected, freeText).length;
    if (!actions.audit?.unavailable) {
      this.loading = true;
      void this.reload();
    }
  }

  set focused(value: boolean) { this.hasFocus = value; this.updateFocus(); }
  private updateFocus(): void {
    const searching = this.hasFocus && this.page.kind === "list" && this.focus === "search";
    this.allSearch.focused = searching && !this.selectedOnly;
    this.selectedSearch.focused = searching && this.selectedOnly;
    if (this.page.kind === "temporary") this.page.input.editor.focused = this.hasFocus;
    const form = "form" in this.page ? this.page.form : undefined;
    if (form) {
      const editing = this.hasFocus && this.page.kind === "form" && form.editing;
      form.name.focused = editing && form.focus === "name";
      form.body.editor.focused = editing && form.focus === "instruction";
      form.description.focused = editing && form.focus === "description";
    }
  }
  dispose(): void { this.focused = false; this.disposed = true; this.clicks.clear(); this.progress.stop(); this.defaults.dispose(); }
  invalidate(): void {
    this.clicks.clear();
    this.allSearch.invalidate();
    this.selectedSearch.invalidate();
    this.documents = [];
    if ("form" in this.page) this.page.form.body.editor.invalidate();
  }
  private redraw(): void { if (!this.disposed) { this.updateFocus(); this.tui.requestRender(); } }
  private entries(): RevisionPreference[] {
    const query = this.search.getValue();
    if (this.entriesCache?.query === query && this.entriesCache.version === this.contentVersion) return this.entriesCache.entries;
    // Keep deleted sources visible until their snapshots are explicitly deselected.
    const keys = new Set(this.library.entries.map(preferenceKey));
    const candidates = this.selectedOnly ? this.selected
      : [...this.library.entries, ...this.selected.filter((entry) => !keys.has(preferenceKey(entry)))];
    const matches = searchPreferences(candidates, query);
    // Selected snapshots are audited in composeRevision order, never search rank.
    const matchedKeys = new Set(matches.map(preferenceKey));
    const entries = this.selectedOnly ? this.selected.filter((entry) => matchedKeys.has(preferenceKey(entry)))
      : rankPreferenceChoices(matches, this.library.usage);
    this.entriesCache = { query, version: this.contentVersion, entries };
    return entries;
  }
  private highlighted(): RevisionPreference | undefined { return this.entries()[this.index]; }
  private toggleView(): void {
    if (!this.selectedOnly) {
      const entry = this.highlighted();
      this.allView = { index: this.index, top: this.top, direction: this.navigationDirection, key: entry && preferenceKey(entry) };
      this.navigationDirection = 1;
      this.selectedOnly = true;
      // Each audit starts unfiltered, including snapshots hidden by the all-view query.
      this.selectedSearch = new Input({ prompt: "" });
      this.index = 0;
      this.top = 0;
      this.contentVersion++;
    } else {
      this.selectedOnly = false;
      this.contentVersion++;
      const index = this.entries().findIndex((entry) => preferenceKey(entry) === this.allView.key);
      this.index = index >= 0 ? index : Math.min(this.allView.index, Math.max(0, this.entries().length - 1));
      this.top = this.allView.top;
      this.navigationDirection = this.allView.direction;
    }
  }
  private local(entry?: RevisionPreference): SelectedPreference | undefined {
    return entry && this.selected.find((item) => preferenceKey(item) === preferenceKey(entry));
  }
  /** Only rewrap literal documents when content or width changes, not on Tab/scroll. */
  private document(document: PreferenceDocument, width: number): string[] {
    const cached = this.documents.find((item) => item.document === document && item.width === width);
    if (cached) return cached.lines;
    const lines = document.flatMap((part) => wrapTextWithAnsi(sanitizeTerminalText(part.text), width)
      .map((line) => this.theme.fg(part.color, part.heading ? this.theme.bold(line) : line)));
    if (this.documents.length >= 3) this.documents.shift();
    this.documents.push({ document, width, lines });
    return lines;
  }
  private setNotice(text: string, color: "muted" | "warning" | "error" = "muted"): void {
    this.notice = text;
    this.noticeColor = color;
  }
  private async reload(): Promise<void> {
    const identity = this.highlighted();
    try {
      const library = await this.repository.load();
      if (this.disposed) return;
      this.setLibrary(library);
      const index = identity ? this.entries().findIndex((entry) => preferenceKey(entry) === preferenceKey(identity)) : 0;
      this.index = Math.max(0, index);
    } catch (error) {
      if (!this.disposed) this.setLibrary({ ...this.library, errors: { project: this.error(error), global: this.error(error) } });
    } finally {
      if (this.loading) { this.loading = false; this.redraw(); }
    }
  }
  private error(error: unknown): string { return error instanceof Error ? error.message : t("Could not access preference library."); }
  private setLibrary(library: PreferenceLibrary): void {
    this.library = library;
    if (this.actions.session) this.setSelection(this.actions.session.read(library));
    else this.contentVersion++;
  }
  private setSelection(selected: SelectedPreference[]): void {
    this.selected = selected;
    this.contentVersion++;
    this.requirementsChars = composeRevision(selected, this.freeText).length;
    this.index = Math.min(this.index, Math.max(0, this.entries().length - 1));
  }
  private updateSelection(selected: SelectedPreference[], temporaryInstruction?: string): boolean {
    if (!this.actions.updateSelection) return false;
    const snapshot = structuredClone(selected);
    const error = temporaryInstruction === undefined ? this.actions.updateSelection(snapshot)
      : this.actions.updateSelection(snapshot, temporaryInstruction);
    if (error) { this.setNotice(error, "warning"); return false; }
    if (temporaryInstruction !== undefined) this.freeText = temporaryInstruction;
    this.setSelection(selected);
    return true;
  }
  private changeSessionSelection(change: SessionPreferenceChange): boolean {
    const session = this.actions.session;
    if (!session) return false;
    const error = session.change(this.library, change);
    if (error) { this.setNotice(error, "warning"); return false; }
    this.setSelection(session.read(this.library));
    return true;
  }
  private get choosingRefinement() { return this.purpose === "refine" || this.purpose === "nextRun"; }
  private toggle(): void {
    const entry = this.highlighted();
    if (!entry) return;
    const index = this.selected.findIndex((item) => preferenceKey(item) === preferenceKey(entry));
    if (index < 0 && (!this.source(entry) || this.library.errors[entry.scope])) {
      this.setNotice(t("Library entry unavailable or deleted; no selection applied."), "warning");
    } else if (index < 0 && this.selected.some((item) => preferenceContentKey(item) === preferenceContentKey(entry))) {
      this.setNotice(t("Same requirements already selected. Use Selected only (s) to inspect or remove them."), "warning");
    } else if (this.actions.session) {
      if (this.changeSessionSelection({ kind: "set", key: preferenceKey(entry), enabled: index < 0 }) && index < 0) this.recordSelection(entry);
    } else if (index >= 0) this.updateSelection(this.selected.filter((_, i) => i !== index));
    else if (this.selected.length >= PREFERENCE_SELECTION_LIMIT) this.setNotice(t("Select at most {limit} preferences for one {kind}.", { limit: PREFERENCE_SELECTION_LIMIT, kind: this.choosingRefinement ? t("refinement") : t("revision") }), "warning");
    else if (this.updateSelection([...this.selected, selectPreference(entry)])) this.recordSelection(entry);
  }
  private recordSelection(entry: RevisionPreference): void {
    void recordPreferenceSelection(this.repository, entry, (message) => {
      if (!this.disposed) { this.setNotice(message, "warning"); this.redraw(); }
    });
  }
  private switchDefaults(): void {
    if (!this.canOpenDefaults || this.loading || this.progress.active || this.defaults.saving) return;
    this.clicks.clear();
    if (this.page.kind === "defaults") this.page = { kind: "list" };
    else if (this.page.kind === "list") {
      const entry = this.highlighted();
      this.defaults.open(entry && preferenceKey(entry));
      this.page = { kind: "defaults" };
    }
    this.redraw();
  }
  private source(entry: RevisionPreference): RevisionPreference | undefined {
    return this.library.entries.find((item) => preferenceKey(item) === preferenceKey(entry));
  }
  private description(entry: RevisionPreference, compact = false): PreferenceDocument {
    if (this.descriptionCache?.entry === entry && this.descriptionCache.version === this.contentVersion &&
      this.descriptionCache.compact === compact) return this.descriptionCache.document;
    const local = this.local(entry);
    const source = this.source(entry);
    const changed = local && source && (source.version !== local.version || source.body !== local.sourceBody || source.name !== local.name ||
      JSON.stringify(source.metadata) !== JSON.stringify(local.metadata));
    const unavailable = !!this.library.errors[entry.scope];
    const status = local ? [local.body !== local.sourceBody ? t("Edited for this revision") : t("Saved snapshot"),
      unavailable ? t("Library unavailable") : !source ? t("Source deleted") : changed ? t("Library changed; snapshot kept") : ""].filter(Boolean).join(" · ") : t("Library entry");
    const gap = { text: "", color: "text" } as const;
    const details = (value: RevisionPreference, state: PreferenceDocument): PreferenceDocument => {
      const adoption = value === local && local.selectionSource ? preferenceSelectionLabel(local).toLowerCase() : "manual";
      const group = value.metadata || compact ? `${preferenceGroup(value)}${compact ? "" : ` · ${adoption}`}` : "";
      const metadata = compact ? [group, PREFERENCE_SOURCE_LABELS[value.scope]] : [`${value.scope} · ${value.id}`, group];
      const description = [
        compact && value.metadata?.description === value.name ? "" : value.metadata?.description,
        value.metadata?.kind === "result" ? RESULT_NOTE_HINT : "",
      ].filter((text): text is string => !!text);
      return [
        { text: value.name, color: "text", heading: true },
        ...metadata.filter(Boolean).map((text) => ({ text, color: "muted" as const })),
        ...state,
        ...(description.length ? [gap, ...description.map((text) => ({ text, color: "muted" as const }))] : []),
        ...(value.body ? [gap, { text: t("Instructions"), color: "muted" as const, heading: true }, { text: value.body, color: "text" as const }] : []),
      ];
    };
    let document: PreferenceDocument;
    if (this.actions.session) {
      const override = this.actions.session.override(preferenceKey(entry));
      document = details(entry, [{ text: override === undefined ? t("Inherits defaults") : t("Override · {state}", { state: override ? "On": t("Off") }), color: "muted" },
        ...(!source || unavailable ? [{ text: unavailable ? t("Library unavailable") : t("Deleted source"), color: "warning" as const }] : [])]);
    } else if (this.selectedOnly && local) {
      document = [{ text: t("Selected snapshot"), color: "text", heading: true }, ...details(local, [
        { text: status, color: unavailable || !source || changed ? "warning" : "muted" },
        ...(!compact || local.selectionSource ? [{ text: preferenceSelectionLabel(local), color: "muted" as const }] : []),
      ])];
      if (source && !unavailable && (changed || source.body !== local.body)) document.push(
        { text: "", color: "text" }, { text: "Current library entry", color: "text", heading: true }, ...details(source, []));
    } else {
      const differentSnapshot = local && (changed || local.body !== entry.body);
      document = details(entry, differentSnapshot ? [{ text: t("Current library version · not the selected snapshot"), color: "warning" }]
        : compact && source && !unavailable ? [] : [{ text: unavailable ? t("Library unavailable") : source ? t("Library entry") : t("Deleted source"),
          color: unavailable || !source ? "warning" : "muted" }]);
      if (local && (!compact || differentSnapshot || !source || unavailable)) document.push({ text: "", color: "text" }, { text: "Selected snapshot", color: "text", heading: true },
        { text: status, color: unavailable || !source || changed ? "warning" : "muted" },
        ...(!local.metadata && !compact ? [{ text: preferenceSelectionLabel(local), color: "muted" as const }] : []),
        ...(local.metadata ? compact ? [
          { text: preferenceGroup(local), color: "muted" as const },
          { text: local.metadata.description, color: "muted" as const },
        ] : [{ text: `${local.metadata.kind} · ${preferenceSelectionLabel(local)} · ${local.metadata.description}`, color: "muted" as const }] : []),
        gap, { text: t("Instructions"), color: "muted", heading: true }, { text: local.body, color: "text" });
    }
    this.descriptionCache = { entry, version: this.contentVersion, compact, document };
    return document;
  }
  private renderDetail(entry: RevisionPreference, width: number, height: number, x: number, y: number): string[] {
    const key = `${this.selectedOnly ? "selected" : "library"}:${preferenceKey(entry)}`;
    if (this.detailKey !== key) { this.detailKey = key; this.detailScroll = 0; }
    const lines = this.document(this.description(entry, true), width);
    const maxScroll = Math.max(0, lines.length - height);
    this.detailScroll = Math.min(this.detailScroll, maxScroll);
    if (maxScroll) this.detailViewport = { x, y, width, height, maxScroll };
    const detail = lines.slice(this.detailScroll, this.detailScroll + height);
    if (this.detailScroll < maxScroll) {
      detail[detail.length - 1] = truncateToWidth(detail.at(-1)!, width - 1, "") + this.theme.fg("muted", "…");
    }
    return detail;
  }
  private read(title: string, document: PreferenceDocument): void { this.page = { kind: "read", title, document, scroll: 0 }; }
  private listHelp(): KeyHelpSection[] {
    const browse: KeyHint[] = [
      ["Tab / Shift+Tab", t("Switch between list and Search")],
      ["/", "Search by name, description, or instruction"],
      ["↑↓ / PgUp / PgDn", t("Browse entries")],
      [this.quick ? "o / Enter" : "Enter", t("Read the highlighted entry; leave Search first")],
      ["Esc", t("Go back; leave Search first")],
    ];
    if (this.purpose !== "audit") browse.push(["s", "Switch between All and Selected only"]);
    const session = this.actions.session;
    const selection: KeyHint[] = this.selectable ? [["Space", session ? t("Toggle the highlighted preference for this session") : t("Toggle and save the highlighted selection")],
      ["c", "Clear selections"]] : [];
    if (this.selectable && session) selection.push(["r", "Reset the override and follow the effective default"],
      ["", "S marks a session override in Library"]);
    if (this.choosingRefinement) selection.push(["t", "Edit temporary requirements"]);
    if (this.choosingRefinement || this.purpose === "audit") selection.push(["v", "Review full requirements"]);
    const library: KeyHint[] = [];
    if (this.canOpenDefaults) library.push(["→", "Open Defaults for future drafts"]);
    if (this.purpose !== "audit") library.push(["n / e / x", t("Add, edit, or delete in Library (All)")]);
    return [{ title: t("Browse"), hints: browse }, { title: t("Selection"), hints: selection }, { title: t("Library & defaults"), hints: library }];
  }
  private bodyText(form: Form): string {
    const text = form.body.editor.getExpandedText();
    // Native Editor normalizes tabs on setText; preserve untouched saved literals.
    return text === form.initialEditorBody ? form.rawBody : text;
  }
  private formValue(form: Form): PreferenceValue {
    const editedName = form.name.getValue();
    // Display sanitization must not silently rewrite an untouched saved name.
    const name = editedName === form.initialEditorName ? form.rawName : editedName;
    const edited = form.description.getValue();
    const description = edited === form.initialEditorDescription ? form.rawDescription : edited;
    return { name, body: this.bodyText(form), ...(form.metadata ? { metadata: { ...form.metadata,
      description: description.trim() ? description : name } } : {}) };
  }
  private openForm(kind: Form["kind"], entry?: RevisionPreference): void {
    const body = makePromptInput(this.tui, this.theme);
    const rawBody = entry?.body ?? this.freeText;
    body.editor.setText(rawBody);
    const rawName = entry?.name ?? "";
    const name = new Input({ prompt: "" }); name.setValue(sanitizeTerminalText(rawName).replace(/\n/g, " "));
    const rawDescription = entry?.metadata?.description ?? "";
    const description = new Input({ prompt: "" }); description.setValue(sanitizeTerminalText(rawDescription).replace(/\n/g, " "));
    const form: Form = { kind, scope: entry?.scope === "global" ? "global" : "project", name, rawName, initialEditorName: name.getValue(),
      body, rawBody, initialEditorBody: body.editor.getExpandedText(),
      description, rawDescription, initialEditorDescription: description.getValue(),
      metadata: entry ? entry.metadata && structuredClone(entry.metadata) : { kind: "rewrite", description: "", activation: "manual" },
      expected: kind === "library" ? structuredClone(entry) : undefined,
      focus: kind === "library" ? "instruction" : "name", editing: false, top: 0 };
    this.page = { kind: "form", form }; this.setNotice("");
  }
  private activate(action: Action): void {
    const entry = this.highlighted();
    this.setNotice("");
    if (action === "new") this.openForm("new");
    else {
      const source = entry && this.source(entry);
      if (!source) { this.setNotice(t("Select a saved preference to edit or delete."), "warning"); return; }
      if (source.scope === "builtin") {
        if (action === "edit") {
          this.openForm("new", source);
          this.setNotice(t("Editing a new copy of this built-in preference."));
        } else this.setNotice(t("Built-in preferences cannot be deleted."), "warning");
        return;
      }
      if (action === "edit") this.openForm("library", source);
      else this.page = { kind: "delete", entry: structuredClone(source), document: [
        { text: `${source.name.replace(/\n/g, " ")} · ${source.scope === "global" ? "Global" : "Project"}`, color: "muted" },
        { text: source.body.trim(), color: "text" },
        ...(this.local(source) ? [{ text: t("Selected snapshot kept"), color: "muted" } as const] : []),
      ] };
    }
  }
  private async save(form: Form): Promise<void> {
    const value = this.formValue(form);
    const issue = preferenceValidationIssue(value);
    if (issue) {
      form.focus = issue.field;
      form.editing = isTextField(issue.field);
      this.setNotice(issue.message, "warning");
      this.redraw();
      return;
    }
    this.progress.start();
    try {
      const saved = await this.repository.save(form.scope, value, form.expected);
      if (this.disposed) return;
      if (form.kind === "new") {
        const reset = !!this.allSearch.getValue().trim();
        this.allSearch = new Input({ prompt: "" });
        this.top = 0;
        this.navigationDirection = 1;
        // The write result is authoritative even if the subsequent read fails.
        this.library.entries = this.library.entries.filter((entry) => preferenceKey(entry) !== preferenceKey(saved)).concat(saved);
        this.contentVersion++;
        await this.reload();
        if (this.disposed) return;
        const errors = Object.values(this.library.errors);
        if (this.library.errors[saved.scope] && !this.source(saved)) {
          this.library.entries.push(saved);
          this.contentVersion++;
        }
        const index = this.entries().findIndex((entry) => preferenceKey(entry) === preferenceKey(saved));
        this.index = Math.max(0, index);
        const feedback = t("Saved; not selected.{reset}", { reset: reset ? " Filters reset to All.": "" });
        const missing = index < 0 ? " Saved entry no longer in library; could not reveal it.": "";
        this.setNotice(errors.length ? t("Refresh failed after save; not selected.{reset} {errors}{missing}", { reset: reset ? " Filters reset to All.": "", errors: errors.join(" · "), missing })
          : feedback + missing,
          errors.length ? "error" : index < 0 ? "warning" : "muted");
      } else {
        await this.reload();
        if (this.disposed) return;
        this.setNotice(t("Saved to library; current selection unchanged."));
      }
      this.page = { kind: "list" };
    } catch (error) { if (!this.disposed) this.setNotice(this.error(error), "error"); }
    finally { this.progress.stop(); this.redraw(); }
  }
  private async remove(entry: RevisionPreference): Promise<void> {
    this.progress.start();
    try {
      await this.repository.remove(entry);
      if (this.disposed) return;
      await this.reload();
      if (this.disposed) return;
      this.setNotice(this.actions.session ? t("Deleted from library; existing prompts unchanged.") : t("Deleted from library; selected snapshots kept."));
    } catch (error) { if (!this.disposed) this.setNotice(this.error(error), "error"); }
    finally {
      if (!this.disposed) this.page = { kind: "list" };
      this.progress.stop(); this.redraw();
    }
  }

  private handleForm(form: Form, data: string, key: string | undefined, cancel: boolean, enter: boolean, step: number): void {
    if (key === "tab" || key === "shift+tab") {
      moveFormFocus(form, key === "tab" ? 1 : -1);
    } else if (cancel) {
      if (form.editing) form.editing = false;
      else { this.page = { kind: "list" }; this.setNotice(""); }
    } else if (form.editing && isTextField(form.focus)) {
      if (enter && form.focus !== "instruction") moveFormFocus(form, 1);
      else this.editFormField(form, form.focus, data);
    } else if (step) {
      moveFormFocus(form, step);
    } else if (enter || key === "space") {
      if (isTextField(form.focus)) form.editing = true;
      else if (form.focus === "save") void this.save(form);
      else if (form.focus === "type") form.metadata = { kind: cycleChoice(KINDS, form.metadata?.kind),
        description: form.description.getValue(), activation: "manual" };
      else if (form.kind === "new") form.scope = cycleChoice(SCOPES, form.scope);
    } else if (isTextField(form.focus) &&
      (data.startsWith("\x1b[200~") || decodeKittyPrintable(data) !== undefined || /^[^\p{Cc}]+$/u.test(data) ||
        textEditBindings.some((action) => getKeybindings().matches(data, `tui.editor.${action}`)))) {
      form.editing = true;
      this.editFormField(form, form.focus, data);
    }
  }

  private editFormField(form: Form, field: TextField, data: string): void {
    if (field === "instruction") {
      form.body.handleInput(data);
    } else {
      const input = form[field];
      const before = input.getValue();
      input.handleInput(data);
      if (field === "description" && input.getValue() !== before) form.metadata ??= { kind: "rewrite", description: "", activation: "manual" };
    }
  }

  handleMouse(event: TuiMouseEvent) {
    if (this.disposed || !this.hasFocus) return;
    const detail = this.page.kind === "list" && this.detailViewport;
    if (detail && event.type === "wheel" && event.wheelDelta &&
      event.x >= detail.x && event.x < detail.x + detail.width && event.y >= detail.y && event.y < detail.y + detail.height) {
      this.detailScroll = Math.max(0, Math.min(detail.maxScroll, this.detailScroll + event.wheelDelta));
      return { handled: true, render: true };
    }
    return this.clicks.handle(event);
  }

  handleInput(data: string, refineKey = false): void {
    if (this.disposed || isKeyRelease(data)) return;
    this.clicks.clear();
    const key = parseKey(data)?.toLowerCase();
    if (key && /(^|\+)f\d+$/.test(key)) return;
    const cancel = this.keys.matches(data, "tui.select.cancel") || refineKey;
    if (this.actions.audit?.unavailable) {
      if (cancel) this.actions.back();
      return;
    }
    if (this.loading || this.progress.active) {
      if (cancel && this.page.kind === "list") { this.actions.back(); this.redraw(); }
      return;
    }
    if (this.page.kind === "defaults") {
      if (cancel || key === "left") this.switchDefaults();
      else { this.defaults.handleInput(data, this.keys); this.redraw(); }
      return;
    }
    if (this.page.kind === "temporary") {
      if (cancel) { this.page = { kind: "list" }; this.setNotice(""); }
      else if (key === "ctrl+s") {
        if (this.updateSelection(this.selected, this.page.input.editor.getExpandedText())) {
          this.page = { kind: "list" };
          this.setNotice(t("Temporary requirements saved."));
        }
      } else this.page.input.handleInput(data);
      this.redraw();
      return;
    }
    if (key === "ctrl+s") {
      if (this.page.kind === "form") { void this.save(this.page.form); return; }
      this.setNotice(this.purpose === "manage" ? t("Library management only; no request sent.") : this.purpose === "audit" ? t("Read-only snapshot; no request sent.") : this.purpose === "session" ? t("Session choices are saved on Space; no request sent.") : this.purpose === "nextRun" ? t("Choices saved on Space for the next run of this original.") : this.purpose === "refine" ? t("Return to the Unsent original and press Enter to refine.") : t("Return to Revise to request revision with Ctrl+S."));
      this.redraw(); return;
    }
    const enter = this.keys.matches(data, "tui.input.submit");
    if (this.page.kind === "list" && key && key !== "tab" && key !== "shift+tab") this.setNotice("");
    if (this.page.kind === "read" || this.page.kind === "help") {
      if (cancel) this.page = { kind: "list" };
      else if (key === "up" || key === "pageup") this.page.scroll = Math.max(0, this.page.scroll - (key === "up" ? 1 : this.viewport));
      else if (key === "down" || key === "pagedown") this.page.scroll += key === "down" ? 1 : this.viewport;
      else if (key === "home") this.page.scroll = 0;
      else if (key === "end") this.page.scroll = Number.MAX_SAFE_INTEGER;
    } else if (this.page.kind === "delete") {
      if (key === "y") void this.remove(this.page.entry);
      else if (cancel || key === "n") this.page = { kind: "list" };
    } else if (this.page.kind === "form") {
      const step = this.keys.matches(data, "tui.select.up") ? -1 : this.keys.matches(data, "tui.select.down") ? 1 : 0;
      this.handleForm(this.page.form, data, key, cancel, enter, step);
    } else if (cancel) {
      if (this.focus === "search" && !refineKey) this.focus = "list";
      else this.actions.back();
    } else if (key === "alt+enter") return;
    else if (key === "tab" || key === "shift+tab") {
      this.focus = this.focus === "search" ? "list" : "search";
    } else if (this.focus === "search") {
      if (enter || key === "down") this.focus = "list";
      else { this.search.handleInput(data); this.index = 0; this.top = 0; this.navigationDirection = 1; }
    } else if (key === "t" && this.choosingRefinement) {
      const input = makePromptInput(this.tui, this.theme);
      input.editor.setText(this.freeText);
      this.page = { kind: "temporary", input };
    } else if (key === "v" && (this.choosingRefinement || this.purpose === "audit")) {
      this.read(t("Full requirements"), [{ text: requirementsDocument(this.selected, this.freeText), color: "text" }]);
    } else if (key === "s" && this.purpose !== "audit") this.toggleView();
    else if (key === "?") this.page = { kind: "help", sections: this.listHelp(), scroll: 0 };
    else if (key === "c" && this.selectable) {
      const cleared = this.actions.session ? this.changeSessionSelection({ kind: "clear" }) : this.selected.length && this.updateSelection([]);
      if (cleared) this.setNotice(t("Selection cleared; defaults unchanged."));
    } else if (key === "right" && this.canOpenDefaults) { this.switchDefaults(); return; }
    else if (key === "r" && this.selectable && this.actions.session) {
      const entry = this.highlighted();
      if (entry && this.changeSessionSelection({ kind: "inherit", key: preferenceKey(entry) })) this.setNotice(t("Session now follows the effective default for this item."));
    } else if (key === "/") this.focus = "search";
    else {
      const action = this.canManageEntries && ACTIONS.find((action) => action.key === key);
      if (action) { this.activate(action.id); this.redraw(); return; }
      const max = Math.max(0, this.entries().length - 1);
      if (key === "up" || key === "pageup" || key === "home") this.navigationDirection = -1;
      else if (key === "down" || key === "pagedown" || key === "end") this.navigationDirection = 1;
      if (key === "up") this.index = this.index <= 0 ? max : this.index - 1;
      else if (key === "down") this.index = this.index >= max ? 0 : this.index + 1;
      else if (key === "pageup") this.index = Math.max(0, this.index - this.viewport);
      else if (key === "pagedown") this.index = Math.min(max, this.index + this.viewport);
      else if (key === "home") this.index = 0;
      else if (key === "end") this.index = max;
      else if (key === "space") {
        if (this.selectable) this.toggle();
        else this.setNotice(this.purpose === "audit" ? t("Read-only snapshot. Edit future choices in Prompts.") : t("Select an Unsent original or open Revise to change preferences."), "warning");
      } else if (enter || (this.quick && key === "o")) {
        const entry = this.highlighted();
        if (entry) this.read(this.purpose === "audit" ? t("Adopted preference") : this.purpose === "manage" || this.purpose === "session" ? t("Preference details") : this.choosingRefinement ? t("Full editing instruction") : t("Full revision instruction"), this.description(entry));
      }
    }
    this.redraw();
  }

  private textField(input: Input, label: string, width: number, active: boolean, search = false): string {
    if (width < 3) return active && input.focused ? input.render(width)[0]! : focusLabel(this.theme, width, label, active);
    const labelWidth = width - Math.min(4, width - 2);
    const prefix = (search ? focusHeading(this.theme, labelWidth, label, active, { fill: false }) : focusLabel(this.theme, labelWidth, label, active)) + " ";
    const remaining = width - visibleWidth(prefix);
    const value = active && input.focused ? input.render(remaining)[0]!
      : truncateToWidth(sanitizeTerminalText(input.getValue()).replace(/\n/g, " "), remaining, "…");
    return prefix + this.theme.fg("text", value);
  }

  private renderChoiceField(form: Form, field: ChoiceField, width: number, height: number): string[] {
    const { theme } = this;
    const active = field === form.focus;
    if (field === "scope" && form.kind === "library") {
      return [focusLabel(theme, width, t("Scope: {scope} (fixed)", { scope: scopeLabel(form.scope) }), false)];
    }

    const label = field === "scope" ? t("Scope:") : t("Type:");
    const scopeLabels = SCOPES.map(scopeLabel);
    const labels = field === "scope" ? scopeLabels : TYPE_LABELS;
    const short = field === "scope" ? scopeLabels : SHORT_TYPES;
    const selected = field === "scope" ? SCOPES.indexOf(form.scope)
      : form.metadata ? KINDS.indexOf(form.metadata.kind) : -1;
    const prefix = (active ? "" : "  ") + focusLabel(theme, width, label.padEnd(6), active) + " ";
    const available = width - visibleWidth(prefix);
    if (available < 1) return [focusLabel(theme, width, label, active)];

    const cell = (name: string, index: number) => {
      const checked = index === selected;
      return checked ? theme.fg("accent", "●") + theme.fg("text", ` ${name}`) : theme.fg("muted", `○ ${name}`);
    };
    const pack = (names: readonly string[]) => {
      const lines: string[] = [];
      for (const [index, name] of names.entries()) {
        const option = cell(name, index);
        const last = lines.at(-1);
        if (last && visibleWidth(last + "  " + option) <= available) lines[lines.length - 1] = last + "  " + option;
        else lines.push(option);
      }
      return lines;
    };
    const names = labels.map((name, i) => visibleWidth(name) + 2 <= available ? name : short[i]!);
    const full = pack(names);
    const lines = full.length <= height ? full : pack(short);
    if (lines.length > height) {
      const value = selected < 0 ? t("Unclassified") : `● ${short[selected]}`;
      return [prefix + theme.fg("text", truncateToWidth(value, available, "…"))];
    }
    const indent = " ".repeat(visibleWidth(prefix));
    return lines.map((line, i) => (i === 0 ? prefix : indent) + truncateToWidth(line, available, "…"));
  }

  private renderForm(form: Form, width: number, height: number): string[] {
    const scope = this.renderChoiceField(form, "scope", width, height);
    const type = this.renderChoiceField(form, "type", width, height);
    const fixedRows = scope.length + type.length + 4;
    if (width >= 32 && height >= fixedRows + 2) {
      const help = form.metadata ? TYPE_HELP[form.metadata.kind] : t("Current type: Unclassified (legacy)");
      type.push(this.theme.fg("muted", "  " + truncateToWidth(help, width - 2, "…")));
    }

    const active = form.focus === "instruction";
    const instructionLabel = focusLabel(this.theme, width, t("Instruction:"), active);
    const instruction = height > 1
      ? [instructionLabel, ...form.body.render(width, Math.max(1, height - scope.length - type.length - 4))]
      : form.body.editor.focused ? form.body.render(width, 1) : [instructionLabel];
    const blocks: Record<FormField, string[]> = {
      name: [this.textField(form.name, t("Name:"), width, form.focus === "name")],
      instruction,
      scope,
      type,
      description: [this.textField(form.description, t("Description:"), width, form.focus === "description")],
      save: [focusLabel(this.theme, width, t("Save to library"), form.focus === "save")],
    };
    const rows = FORM_FIELDS.flatMap((field) => blocks[field]);
    const focusStart = FORM_FIELDS.slice(0, FORM_FIELDS.indexOf(form.focus))
      .reduce((index, field) => index + blocks[field].length, 0);
    const focusEnd = focusStart + blocks[form.focus].length;
    const maxStart = Math.max(0, rows.length - height);
    const start = Math.min(form.top, maxStart);
    form.top = Math.max(0, Math.min(focusStart, Math.max(start, focusEnd - height), maxStart));
    return rows.slice(form.top, form.top + height);
  }

  render(width: number, quickLayout?: PanelLayout): string[] {
    this.clicks.clear();
    this.detailViewport = undefined;
    if (width < 1) return [];
    const layout = quickLayout ?? this.layout(width);
    const quick = this.quick = quickLayout !== undefined;
    const { innerWidth: w } = layout;
    const clean = (text: string) => sanitizeTerminalText(text);
    const wrap = (text: string, columns = w) => wrapTextWithAnsi(clean(text), columns);
    const { selectable } = this;
    const managing = this.purpose === "manage";
    const audit = this.purpose === "audit";
    const session = this.purpose === "session";
    const searching = this.focus === "search";
    const shortTarget = this.purpose === "refine" ? t("Unsent") : this.purpose === "nextRun" ? t("Next run") : t("Revision");
    const target = this.purpose === "refine" ? t("Unsent original") : this.purpose === "nextRun" ? shortTarget : t("This {target}", { target: shortTarget.toLowerCase() });
    const selectionLabel = `${this.selected.length} selected`;
    const count = ` · ${selectionLabel}`;
    const summarySuffixes = session ? [`${count} · Future prompts in this session`, `${count} · This session`,
      ...(this.selectedOnly ? [t(" · This session")] : []), count]
      : selectable ? [count] : [`${count} (read-only)`, count];
    const auditScope = this.actions.audit?.scope;
    const auditTitle = auditScope ? t("Adopted preferences · {scope}", { scope: t(auditScope) }) : t("Adopted preferences");
    const shortAuditTitle = auditScope ? t("{scope} audit", { scope: t(auditScope) }) : t("Adopted");
    let title = managing && !this.canOpenDefaults ? t("Preferences library") : managing || session ? t("Preferences") : audit ? auditTitle : t("Preferences · {target}", { target });
    const tabWidth = preferenceTabWidth(t("Library")) + 2;
    const showTabs = this.canOpenDefaults && w >= tabWidth - 2 && layout.headerHeight > 0;
    const unavailable = this.actions.audit?.unavailable;
    const border = (line: string) => this.theme.fg("borderMuted", line);
    const heading = (text: string) => this.theme.fg("text", this.theme.bold(text));
    const libraryHeading = (text: string, defaults: boolean) => this.canOpenDefaults
      ? preferenceHeading(layout, this.theme, heading(text), t("Library"), defaults, this.clicks, () => this.switchDefaults()) : heading(text);
    const shortTitle = managing ? t("Preferences") : audit ? shortAuditTitle : session ? t("Preferences") : shortTarget;
    const libraryTitle = visibleWidth(title) > w - (showTabs ? tabWidth : 0) ? shortTitle : title;
    if (this.page.kind === "defaults") {
      const chrome = panelHeader(layout, [libraryHeading(libraryTitle, true)], [], this.defaults.hints(w, this.theme));
      const { bodyHeight, inset, topSeparatorHeight, headerHeight, separatorHeight } = chrome.layout;
      return chrome.render(this.defaults.render(w, bodyHeight, this.theme, this.clicks, inset,
        topSeparatorHeight + headerHeight + separatorHeight), border);
    }
    if (unavailable) {
      const hints = fittingKeyHints([["Esc", t("Back")]], w, this.theme);
      const chrome = panelHeader(layout, [heading(visibleWidth(auditTitle) <= w ? auditTitle : shortAuditTitle)], [], hints);
      return chrome.render(wrap(unavailable).map((line) => this.theme.fg("muted", line)), border);
    }
    let subtitle = "";
    let subtitleColor: DocumentPart["color"] = "muted";
    let rankingAdvisory = false;
    let renderBody: (height: number) => string[];
    const back: KeyHint = ["Esc", t("Back")];
    let hints: KeyHint[];
    const page = this.page;
    if (page.kind === "read" || page.kind === "help") {
      title = page.kind === "read" ? page.title : t("Preferences keys");
      renderBody = (h) => {
        const lines = page.kind === "read" ? this.document(page.document, Math.min(w, 90)) : keyHelpSections(page.sections, w, this.theme);
        this.viewport = h;
        page.scroll = Math.min(page.scroll, Math.max(0, lines.length - h));
        return lines.slice(page.scroll, page.scroll + h);
      };
      hints = [w < 8 ? ["Esc", ""] : back, [w >= 37 ? "↑↓ / PgUp / PgDn" : "↑↓", t("Scroll")]];
    } else if (page.kind === "delete") {
      title = this.progress.visible ? t("Deleting…") : w < 21 ? t("Delete entry?") : t("Delete library entry?");
      const actions = this.progress.visible ? "" : confirmationKeyHints(["Esc", "Back"], ["y", "Delete"], w, this.theme);
      const detail = this.document(page.document, Math.min(w, 56)).slice(0, 5);
      return panelConfirmation(layout, this.theme.fg("warning", this.theme.bold(title)), actions, detail, border);
    } else if (page.kind === "temporary") {
      title = t("Temporary requirements");
      hints = [back, [w < 30 ? "^S" : "Ctrl+S", t("Save")], [w < 40 ? "↵" : "Enter", t("Newline")]];
      renderBody = (h) => page.input.render(w, h);
    } else if (page.kind === "form") {
      const form = page.form;
      title = form.kind === "library" ? t("Edit library entry") : t("Save new preference");
      renderBody = (h) => this.renderForm(form, w, h);
      const compact = w < 30;
      const editing = form.editing;
      const action: KeyHint = [w < 46 ? "↵" : "Enter",
        editing ? form.focus === "instruction" ? compact ? "NL": t("Newline") : "Next": form.focus === "scope" || form.focus === "type" ? w >= 72 ? t("Next option") : "Next": form.focus === "save" ? t("Save") : t("Edit")];
      hints = [["Esc", w < 20 ? "" : editing ? t("Done") : t("Back")], [w < 30 ? "^S" : "Ctrl+S", w >= 11 ? t("Save") : ""],
        ...(editing ? [] : [["↑↓", w >= 56 ? t("Fields") : ""] as const]), action];
    } else {
      const entries = this.entries();
      this.index = Math.min(this.index, Math.max(0, entries.length - 1));
      const errors = Object.values(this.library.errors);
      const status = this.selectedOnly && !this.selected.length
        ? audit ? t("No adopted preferences") : "No selections": !this.library.entries.length && !this.selected.length
          ? t("Library is empty") : !entries.length ? t("No matches") : "";
      const compact = w < 36;
      hints = [compact ? ["Esc", ""] : back];
      if (searching) hints.push(["Enter", compact ? "" : t("Browse")]);
      else {
        hints.push(["?", compact ? "" : "Keys"]);
        if (this.choosingRefinement) hints.push(["t", compact ? "" : "Edit"]);
        if (this.choosingRefinement || audit) hints.push(["v", compact ? "" : "Review"]);
        if (selectable && entries.length) hints.push(["Space", compact ? "" : this.selectedOnly ? t("Deselect") : t("Toggle")]);
        if (entries.length) hints.push(quick ? ["o", "Read"] : compact ? ["↵", ""] : ["Enter", "Read"]);
        if (this.canOpenDefaults) hints.push(["→", compact ? "" : "Defaults"]);
        hints.push(["/", compact ? "" : "Search"]);
      }
      renderBody = (h) => {
        const pinFeedback = !quick && !audit && h >= 6;
        const statusRows = !quick && (pinFeedback || subtitle && (!rankingAdvisory || h >= 3)) ? [feedback] : [];
        const height = h - statusRows.length;
        const before = pinFeedback ? [] : statusRows;
        const after = pinFeedback ? statusRows : [];
        const room = height >= 3;
        const showFeedback = quick && !!subtitle && (!rankingAdvisory || height > 3);
        const showSummary = room && (height > 3 || entries.length <= 1 || showFeedback);
        const listHeaderHeight = Number(room) + Number(showSummary);
        const panes = preferencePanes(w, height, quick, this.theme);
        const { leftWidth, rightWidth } = panes;
        const available = Math.max(1, height - listHeaderHeight);
        const search = [this.textField(this.search, t("Search:"), leftWidth, searching, true)];
        const { group } = preferenceListGrouping(entries, this.library.usage, this.selectedOnly || quick);
        const window = selectionWindow(entries.length, this.index, available, this.top, group, !quick && available >= 10 ? 1 : 0, this.navigationDirection);
        this.top = window.start;
        const rows = window.rows;
        this.viewport = Math.max(1, rows.filter((row) => typeof row === "number").length);
        const bodyY = chrome.layout.topSeparatorHeight + chrome.layout.headerHeight + chrome.layout.separatorHeight + before.length;
        const listY = bodyY + listHeaderHeight;
        const list = rows.map((row, line) => {
          if (typeof row === "string") return this.theme.fg("text", this.theme.bold(truncateToWidth(row, leftWidth, "…")));
          const entry = entries[row]!;
          const current = row === this.index;
          const active = !searching && current;
          const local = this.local(entry);
          const source = this.source(entry);
          const unavailable = !!this.library.errors[entry.scope];
          const changed = local && source && (local.version !== source.version || local.name !== source.name || local.sourceBody !== source.body ||
            JSON.stringify(local.metadata) !== JSON.stringify(source.metadata));
          const warning = unavailable ? t("unavailable") : !source ? t("deleted") : changed ? t("snapshot kept") : "";
          const cursor = active ? "›" : " ";
          if (!this.loading && !this.progress.active && (room || !searching)) {
            const toggleOnClick = selectable && !searching;
            this.clicks.add(layout.inset, listY + line, leftWidth, () => {
              this.setNotice(""); this.focus = "list"; this.index = row;
              if (toggleOnClick) this.toggle();
              this.redraw();
            });
          }
          return renderPreferenceRow({ width: leftWidth, name: entry.name, scope: entry.scope,
            selected: !!local, selectionEditable: selectable, focused: active, current, cursor, prefixColor: active ? "accent" : "muted",
            warning, hideSource: quick && !session && !audit,
            sessionOverride: this.selectedOnly ? undefined : this.actions.session?.override(preferenceKey(entry)) }, this.theme);
        });
        if (!entries.length && !errors.length) {
          list.push(...wrap(status, searching ? leftWidth : Math.max(1, leftWidth - 2)).map((line, i) => i === 0 && !searching
            ? focusHeading(this.theme, leftWidth, line, true) : this.theme.fg("muted", line)));
        }
        if (!room) {
          const cramped = searching ? search : list;
          if (showFeedback && (!cramped.length || height >= 2)) cramped.push(truncateToWidth(feedback, w, "…"));
          return [...before, ...cramped.slice(0, Math.max(1, height)), ...after];
        }
        const entry = entries[this.index];
        const detail = !entry || !rightWidth ? [] : quick && !session && !audit
          ? renderPreferenceSummary(entry, rightWidth, height, this.theme, false)
          : this.renderDetail(entry, rightWidth, height, layout.inset + panes.rightOffset, bodyY);
        const listName = audit ? t("Adopted ") : this.selectedOnly ? t("Selected only ") : session || showTabs ? "" : t("Library ");
        const position = heading(`${listName}${entries.length ? this.index + 1 : 0}/${entries.length}`);
        const summary = !managing || this.selected.length ? summarySuffixes.map((suffix) =>
          position + this.theme.fg("muted", suffix)).find((line) => visibleWidth(line) <= leftWidth) : undefined;
        const listHeading = truncateToWidth(summary ?? (selectable ? this.theme.fg("muted", selectionLabel) : position), leftWidth, "");
        const left = [...search,
          ...(showSummary ? [showFeedback ? truncateToWidth(feedback, leftWidth, "…") : listHeading] : []), ...list];
        const rowsInPanes = panes.join(left, detail);
        return [...before, ...Array.from({ length: height }, (_, i) => rowsInPanes[i] ?? ""), ...after];
      };
      if (errors.length) { subtitle = t("Load failed · {errors}", { errors: errors.join(" · ") }); subtitleColor = "error"; }
      else if (selectable && this.selected.length > PREFERENCE_SELECTION_LIMIT) {
        subtitle = t("Too many selected · limit {limit}", { limit: PREFERENCE_SELECTION_LIMIT }); subtitleColor = "warning";
      } else if (selectable && this.requirementsChars > this.maxChars) {
        subtitle = t("Too long · {used}/{max} chars", { used: this.requirementsChars, max: this.maxChars }); subtitleColor = "warning";
      } else if (!this.selectedOnly && this.library.usageError) {
        subtitle = preferenceRankingWarning(this.library); subtitleColor = "warning"; rankingAdvisory = true;
      }
    }
    if (this.loading || this.progress.visible) { subtitle = t("Working…"); subtitleColor = "muted"; rankingAdvisory = false; }
    else if (this.notice && (this.noticeColor !== "muted" || subtitleColor === "muted" || rankingAdvisory)) {
      subtitleColor = this.noticeColor;
      subtitle = this.notice;
      rankingAdvisory = false;
    }
    const severe = subtitleColor !== "muted";
    const feedback = this.theme.fg(subtitleColor, clean(`${severe ? "⚠ " : ""}${subtitle}`));
    let headline = heading(clean(title));
    const bodyRoom = layout.height - layout.topSeparatorHeight - layout.separatorHeight - Number(layout.headerHeight > 0);
    const actions = page.kind === "list" && severe && !rankingAdvisory && bodyRoom < 3 ? "" : fittingKeyHints(hints, w, this.theme, w < 30 && hints.every(([, label]) => !label) ? " " : " · ");
    if (page.kind === "list") headline = libraryHeading(libraryTitle, false);
    const formFeedback = (page.kind === "form" || page.kind === "temporary") && !!subtitle;
    const chrome = panelHeader(layout, [formFeedback && layout.headerHeight === 1 ? feedback : headline,
      formFeedback ? feedback : ""], [], actions);
    const body = renderBody(chrome.layout.bodyHeight);
    if (formFeedback && layout.headerHeight === 0) body.unshift(feedback);
    return chrome.render(body, border);
  }
}
