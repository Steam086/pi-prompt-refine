import { isDeepStrictEqual } from "node:util";
import { t } from "./i18n/index.js";
import { Input, parseKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type KeybindingsManager } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { sanitizeTerminalText } from "./presentation.js";
import { selectionWindow } from "./selection-window.js";
import { renderPreferenceRow } from "./preference-row.js";
import { formatKeyHint } from "./key-hints.js";
import { DelayedProgress } from "./ui/delayed-progress.js";
import { RESULT_NOTE_HINT, preferenceContentKey, preferenceKey, searchPreferences, selectPreference, PREFERENCE_SELECTION_LIMIT,
  type PreferenceLibrary, type PreferenceRepository, type RevisionPreference, type SelectedPreference } from "./revision-preferences.js";
import { preferenceListGrouping, preferenceRankingWarning, rankPreferenceChoices, recordPreferenceSelection } from "./ui/preference-list.js";

export interface InlinePreferenceTarget {
  selected: SelectedPreference[];
  save?(selected: SelectedPreference[]): string | undefined;
  include?(entry: RevisionPreference): boolean;
  title?: string;
}
interface Document { text: string; scroll: number; renderedScroll?: number; width?: number; lines?: string[] }
interface Position { search: Input; searching: boolean; key?: string; index: number; top: number; direction?: number; reading?: boolean; document?: Document }

/** Checklist for one editable preference target. */
export class InlinePreferences {
  private library: PreferenceLibrary = { entries: [], errors: {} };
  private loaded = false;
  private readonly progress = new DelayedProgress(() => this.redraw());
  private disposed = false;
  private epoch = 0;
  private id?: number;
  private active = false;
  private hostFocused = false;
  private positions = new Map<number, Position>();
  private notice = "";
  private get document(): Document | undefined {
    const position = this.id === undefined ? undefined : this.positions.get(this.id);
    return position?.reading ? position.document : undefined;
  }
  private set document(value: Document | undefined) {
    const position = this.id === undefined ? undefined : this.positions.get(this.id);
    if (position) { if (value) position.document = value; position.reading = !!value; }
  }
  private viewport = 1;
  private cache?: { selected: SelectedPreference[]; include?: InlinePreferenceTarget["include"]; query: string; library: PreferenceLibrary; entries: RevisionPreference[] };
  private previewCache?: { width: number; body: string; description: string; bodyLines: string[]; descriptionLines: string[] };

  constructor(private readonly repository: PreferenceRepository,
    private readonly target: (id: number) => InlinePreferenceTarget | undefined,
    private readonly theme: Theme, private readonly keys: KeybindingsManager, private readonly redraw: () => void,
    private readonly options: { manage?: false; simple?: true } = {}) {}

  available(id: number): boolean { return !this.disposed && !!this.target(id)?.save; }
  /** Unfiltered preview demand; no I/O, target/focus changes or selection movement. */
  preferredHeight(id: number, pendingHeight = 7): number {
    if (!this.loaded) return pendingHeight;
    const entries = this.candidates(this.target(id));
    const groups = preferenceListGrouping(entries, this.library.usage, !!this.options.simple);
    const warningRows = Number(!!(Object.keys(this.library.errors).length || this.rankingWarning));
    return Math.min(7, 1 + warningRows + Math.max(1, entries.length + groups.count));
  }
  get preferenceLibrary(): PreferenceLibrary { return this.library; }
  get loading(): boolean { return this.progress.active; }
  get highlightedEntry(): RevisionPreference | undefined {
    const position = this.id === undefined ? undefined : this.positions.get(this.id);
    const target = this.id === undefined ? undefined : this.target(this.id);
    return position && target && this.highlighted(target, position);
  }
  set focused(value: boolean) { this.hostFocused = value; this.updateFocus(); }
  private updateFocus(): void {
    for (const [id, position] of this.positions) position.search.focused = this.hostFocused && this.active && id === this.id && position.searching && !this.document;
  }
  setTarget(id: number | undefined, active: boolean): Promise<void> | undefined {
    if (this.disposed) return;
    if (id !== this.id) this.notice = "";
    this.id = id; this.active = active;
    if (id !== undefined && !this.positions.has(id)) {
      if (this.positions.size >= 100) this.positions.delete(this.positions.keys().next().value!);
      this.positions.set(id, { search: new Input({ prompt: t("Search: ") }), searching: false, index: 0, top: 0 });
    }
    this.updateFocus();
    if (id !== undefined && !this.loaded && !this.progress.active) return this.refresh();
  }
  dispose(): void {
    this.disposed = true; this.focused = false; this.epoch++;
    this.progress.stop();
  }
  invalidate(): void {
    this.previewCache = undefined;
    for (const position of this.positions.values()) {
      position.search.invalidate();
      if (position.document) position.document.lines = undefined;
    }
  }
  setLibrary(library: PreferenceLibrary): void {
    this.library = { ...library, entries: library.entries.filter((entry) => !library.errors[entry.scope]) };
    this.cache = undefined;
  }
  async refresh(): Promise<void> {
    if (this.disposed) return;
    const epoch = ++this.epoch;
    this.progress.start();
    // A cached comparison must not keep advertising old source text as the current library.
    const wasReading = !!this.document;
    for (const position of this.positions.values()) position.reading = false;
    if (wasReading) { this.updateFocus(); this.redraw(); }
    try {
      const library = await this.repository.load();
      if (this.disposed || epoch !== this.epoch) return;
      // Never present stale entries from an unavailable scope as current library content.
      this.setLibrary(library);
    } catch (error) {
      if (this.disposed || epoch !== this.epoch) return;
      const message = error instanceof Error ? error.message : t("Could not load preference library.");
      this.setLibrary({ entries: [], errors: { project: message, global: message } });
    } finally {
      if (!this.disposed && epoch === this.epoch) {
        this.loaded = true; this.progress.stop(); this.redraw();
      }
    }
  }
  private candidates(target?: InlinePreferenceTarget): RevisionPreference[] {
    const selected = target?.selected ?? [];
    const libraryEntries = this.library.entries;
    const keys = new Set(libraryEntries.map(preferenceKey));
    const snapshots = new Map(selected.map((entry) => [preferenceKey(entry), entry]));
    const candidates = [...libraryEntries.map((entry) => snapshots.get(preferenceKey(entry)) ?? entry),
      ...selected.filter((entry) => !keys.has(preferenceKey(entry)))];
    return target?.include ? candidates.filter(target.include) : candidates;
  }
  private entries(target: InlinePreferenceTarget, position: Position): RevisionPreference[] {
    const { selected, include } = target;
    const query = position.search.getValue();
    // One bounded value snapshot: controller reads are detached, not stable references.
    if (this.cache && this.cache.query === query && this.cache.include === include && this.cache.library === this.library && isDeepStrictEqual(this.cache.selected, selected)) return this.cache.entries;
    const entries = rankPreferenceChoices(searchPreferences(this.candidates(target), query), this.library.usage);
    this.cache = { selected: structuredClone(selected), include, query, library: this.library, entries };
    return entries;
  }
  private highlighted(target: InlinePreferenceTarget, position: Position): RevisionPreference | undefined {
    const entries = this.entries(target, position);
    if (!this.loaded && target.include) return undefined;
    const index = entries.findIndex((entry) => preferenceKey(entry) === position.key);
    position.index = index >= 0 ? index : Math.max(0, Math.min(position.index, entries.length - 1));
    const entry = entries[position.index];
    position.key = entry && preferenceKey(entry);
    return entry;
  }
  private snapshotWarning(entry: SelectedPreference): string | undefined {
    if (!this.loaded) return undefined;
    if (this.library.errors[entry.scope]) return t("Library unavailable; selected snapshot retained.");
    const source = this.library.entries.find((item) => preferenceKey(item) === preferenceKey(entry));
    if (!source) return t("Source deleted; selected snapshot retained.");
    if (source.version !== entry.version || source.body !== entry.sourceBody || source.name !== entry.name || JSON.stringify(source.metadata) !== JSON.stringify(entry.metadata)) {
      return "Source changed; selected snapshot retained. Deselect and reselect to use the current entry.";
    }
    return undefined;
  }
  private toggle(entry: RevisionPreference, target: InlinePreferenceTarget): void {
    const key = preferenceKey(entry);
    const selected = target.selected;
    const existing = selected.some((item) => preferenceKey(item) === key);
    if (!existing && this.progress.active) return;
    this.notice = "";
    if (!existing && selected.some((item) => preferenceContentKey(item) === preferenceContentKey(entry))) this.notice = t("Same requirements already selected.");
    else if (!existing && selected.length >= PREFERENCE_SELECTION_LIMIT) this.notice = t("Select at most {limit} preferences.", { limit: PREFERENCE_SELECTION_LIMIT });
    else {
      const next = existing ? selected.filter((item) => preferenceKey(item) !== key) : [...selected, selectPreference(entry)];
      this.notice = target.save?.(structuredClone(next)) ?? "";
      if (!existing && !this.notice) {
        const id = this.id;
        void recordPreferenceSelection(this.repository, entry, (message) => {
          if (!this.disposed && this.id === id && !this.notice) {
            this.notice = message;
            this.redraw();
          }
        });
      }
    }
  }
  toggleRow(key: string): void {
    if (this.disposed || !this.active || this.document || this.id === undefined) return;
    const position = this.positions.get(this.id);
    const target = this.target(this.id);
    if (!position || !target?.save) return;
    const entries = this.entries(target, position);
    const index = entries.findIndex((item) => preferenceKey(item) === key);
    const entry = entries[index];
    if (!entry) return;
    Object.assign(position, { key, index, searching: false });
    this.toggle(entry, target);
    this.updateFocus();
    this.redraw();
  }
  /** Submission is an explicit intent for the host; search/read never return it. */
  handleInput(data: string, refineKey = false): "back" | "manage" | "submit" | undefined {
    if (this.disposed) return "back";
    const position = this.id === undefined ? undefined : this.positions.get(this.id);
    const target = this.id === undefined ? undefined : this.target(this.id);
    if (!position || !target?.save) { this.notice = t("Original changed or already started; no selection applied."); return "back"; }
    const key = parseKey(data)?.toLowerCase();
    const cancel = this.keys.matches(data, "tui.select.cancel") || refineKey;
    if (this.document) {
      if (cancel || key === "q") this.document = undefined;
      else if (key === "up" || key === "pageup") this.document.scroll = Math.max(0, (this.document.renderedScroll ?? this.document.scroll) - (key === "up" ? 1 : this.viewport));
      else if (key === "down" || key === "pagedown") this.document.scroll = (this.document.renderedScroll ?? this.document.scroll) + (key === "down" ? 1 : this.viewport);
      else if (key === "home") this.document.scroll = 0;
      else if (key === "end") this.document.scroll = Number.MAX_SAFE_INTEGER;
      if (this.document) this.document.renderedScroll = undefined;
    } else if (position.searching) {
      if (cancel || this.keys.matches(data, "tui.input.submit") || key === "down") position.searching = false;
      else { position.search.handleInput(data); position.index = 0; position.key = undefined; position.top = 0; position.direction = 1; }
    } else if (cancel || key === "q" || key === "tab" || key === "shift+tab") return "back";
    else if (key === "p" && this.options.manage !== false) return "manage";
    else if (this.keys.matches(data, "tui.input.submit")) return "submit";
    else if (key === "/") position.searching = true;
    else if (key === "c") this.notice = target.save(target.include ? target.selected.filter((entry) => !target.include!(entry)) : []) ?? "";
    else {
      const entry = this.highlighted(target, position);
      const entries = this.entries(target, position);
      const delta = key === "up" ? -1 : key === "down" ? 1 : key === "pageup" ? -this.viewport : key === "pagedown" ? this.viewport : 0;
      if ((this.loaded || !target.include) && (delta || key === "home" || key === "end")) {
        position.direction = key === "home" ? -1 : key === "end" ? 1 : Math.sign(delta);
        position.index = key === "home" ? 0 : key === "end" ? Math.max(0, entries.length - 1)
          : (key === "up" || key === "down") && entries.length ? (position.index + delta + entries.length) % entries.length
          : Math.max(0, Math.min(entries.length - 1, position.index + delta));
        position.key = entries[position.index] && preferenceKey(entries[position.index]!);
      } else if (entry && key === "space") this.toggle(entry, target);
      else if (entry && key === "o") {
        const local = target.selected.find((item) => preferenceKey(item) === preferenceKey(entry));
        if (this.progress.active && !local) return;
        const warning = !this.progress.active && local ? this.snapshotWarning(local) : undefined;
        const description = this.options.simple && entry.metadata?.description;
        const header = [entry.name, ...(warning ? [warning] : []), local ? t("Selected snapshot") : t("Library entry"),
          ...(description && description !== entry.name && description !== entry.body ? [description] : [])];
        const parts = [header.join(this.options.simple ? "\n" : "\n\n"),
          ...(entry.metadata?.kind === "result" ? [RESULT_NOTE_HINT] : []),
          this.options.simple ? `${t("Instructions")}\n${(local ?? entry).body}` : (local ?? entry).body];
        const source = this.library.entries.find((item) => preferenceKey(item) === preferenceKey(entry));
        if (local && warning && source) parts.push(t("Current library entry"), source.body);
        const text = parts.join("\n\n");
        this.document = position.document?.text === text ? position.document : { text, scroll: 0 };
      }
    }
    this.updateFocus();
    return undefined;
  }
  get hints(): "search" | "read" | "select" {
    return this.document ? "read" : this.id !== undefined && this.positions.get(this.id)?.searching ? "search" : "select";
  }
  get warning(): string {
    const errors = [...new Set(Object.values(this.library.errors))];
    return this.notice || (errors.length ? t("Library unavailable: {errors}", { errors: errors.join(" · ") }) : "");
  }
  get rankingWarning(): string { return preferenceRankingWarning(this.library); }
  /** Read-only summary of the highlighted choice, independent of checked selections. */
  renderDescription(width: number, height: number, showName = true): string[] {
    if (this.disposed || !this.active || width < 1 || height < (showName ? 2 : 1) || this.id === undefined) return [];
    const target = this.target(this.id), position = this.positions.get(this.id);
    const entry = target && position && this.highlighted(target, position);
    if (!entry?.metadata?.description) return [];
    const heading = showName ? [truncateToWidth(this.theme.fg("text", this.theme.bold(sanitizeTerminalText(entry.name))), width, "…")] : [];
    const lines = wrapTextWithAnsi(sanitizeTerminalText(entry.metadata.kind === "result" ? RESULT_NOTE_HINT : entry.metadata.description), width);
    const room = height - heading.length;
    const body = lines.slice(0, room);
    if (lines.length > room) body[room - 1] = truncateToWidth(body[room - 1]! + " …", width, "…");
    return [...heading, ...body.map((line) => this.theme.fg("muted", line))];
  }
  /** Wide selection previews the literal instructions; browsing never changes checks. */
  renderPreview(width: number, height: number): string[] {
    if (this.disposed || !this.active || width < 1 || height < 1 || this.id === undefined) return [];
    const target = this.target(this.id), position = this.positions.get(this.id);
    const entry = target && position && this.highlighted(target, position);
    if (!entry) return [];
    const description = entry.metadata?.kind === "result" ? RESULT_NOTE_HINT + " " + entry.metadata.description : entry.metadata?.description ?? "";
    if (!this.previewCache || this.previewCache.width !== width || this.previewCache.body !== entry.body || this.previewCache.description !== description) {
      this.previewCache = { width, body: entry.body, description,
        bodyLines: wrapTextWithAnsi(sanitizeTerminalText(entry.body), width),
        descriptionLines: description ? wrapTextWithAnsi(sanitizeTerminalText(description), width) : [] };
    }
    const { bodyLines, descriptionLines } = this.previewCache;
    const result = [truncateToWidth(this.theme.fg("text", this.theme.bold(sanitizeTerminalText(entry.name))), width, "…")];
    const local = target.selected.find((item) => preferenceKey(item) === preferenceKey(entry));
    const warning = local && this.snapshotWarning(local);
    if (warning && result.length < height) result.push(truncateToWidth(this.theme.fg("warning", `⚠ ${sanitizeTerminalText(warning)}`), width, "…"));
    // Keep description secondary and reserve readable instruction rows in short panes.
    const descriptionHeight = Math.min(3, Math.max(0, height - result.length - 4));
    const summary = descriptionLines.slice(0, descriptionHeight);
    const clipped = (line: string) => truncateToWidth(line, Math.max(0, width - 2), "") + (width > 1 ? " …" : "…");
    if (summary.length) {
      if (descriptionLines.length > summary.length) summary[summary.length - 1] = clipped(summary[summary.length - 1]!);
      result.push(...summary.map((line) => this.theme.fg("muted", line)), "");
    }
    const room = height - result.length;
    const truncated = bodyLines.length > room;
    const count = Math.max(0, room - (truncated && room > 1 ? 1 : 0));
    const body = bodyLines.slice(0, count);
    if (truncated && room === 1) body[0] = clipped(body[0]!);
    result.push(...body.map((line) => this.theme.fg("text", line)));
    if (truncated && room > 1) result.push(truncateToWidth(this.theme.fg("muted", "… · ") + formatKeyHint(["o", "Read full"], this.theme), width, "…"));
    return result;
  }
  /** A wide host owns the description; narrow selection keeps it below the choices. */
  render(width: number, height: number, showWarning = true, showDescription = true,
    onRow?: (key: string, row: number) => void): string[] {
    if (this.disposed || width < 1 || height < 1 || this.id === undefined) return [];
    const target = this.target(this.id), position = this.positions.get(this.id);
    if (!target || !position) return [];
    const clean = sanitizeTerminalText;
    const muted = (text: string) => this.theme.fg("muted", clean(text));
    const { simple } = this.options;
    const heading = simple ? muted(`${target.title ?? "Preferences"} · `)
      : this.theme.fg("text", this.theme.bold(`${this.active ? "› " : ""}Preferences`)) + muted(" · ");
    const initialLoad = !this.loaded && this.progress.active;
    const showLoading = this.loaded ? this.progress.visible : initialLoad && target.selected.length > 0;
    const selectedCount = target.include ? target.selected.filter(target.include).length : target.selected.length;
    const selectionCount = truncateToWidth(heading + muted(`${selectedCount} selected${showLoading ? " · Loading…" : ""}`), width, "…");
    const result = simple && (height === 1 || this.document) ? [] : [selectionCount];
    const errors = [...new Set(Object.values(this.library.errors))];
    const warning = showWarning
      ? this.warning || (!this.document && height - result.length >= 2 ? this.rankingWarning : "") : "";
    if (warning && result.length < height) result.push(truncateToWidth(this.theme.fg("warning", `⚠ ${clean(warning)}`), width, "…"));
    else if (warning) result[0] = truncateToWidth(this.theme.fg("warning", `⚠ ${clean(warning)}`), width, "…");
    if (this.document && this.active) {
      const doc = this.document;
      if (!doc.lines || doc.width !== width) { doc.lines = wrapTextWithAnsi(this.theme.fg("text", clean(doc.text)), width); doc.width = width; }
      this.viewport = Math.max(1, height - result.length);
      const offset = Math.min(doc.scroll, Math.max(0, doc.lines.length - this.viewport));
      doc.renderedScroll = offset;
      return [...result, ...doc.lines.slice(offset, offset + this.viewport)].slice(0, height);
    }
    if ((position.searching || position.search.getValue()) && result.length < height) {
      const line = position.search.focused ? position.search.render(width)[0]! : muted(t("Search: ")) +
        this.theme.fg("text", clean(position.search.getValue()).replace(/\n/g, " "));
      result.push(truncateToWidth(line, width, "…"));
    }
    const entry = this.highlighted(target, position);
    const entries = this.entries(target, position);
    if (!entry) {
      if (result.length < height) result.push(muted(initialLoad ? t("Loading preferences…") : position.search.getValue() ? t("No matches · / Search") : target.title ? t("No {target} available.", { target: target.title.toLowerCase() }) : errors.length ? t("Selected snapshots remain available.") : this.options.manage === false ? t("No preferences available.") : t("No preferences · p More")));
      return result;
    }
    const available = height - result.length;
    // Use spare rows for larger cells only when every choice still fits. Dense
    // libraries and short panes keep the compact, neighbour-preserving window.
    const groups = preferenceListGrouping(entries, this.library.usage, !!simple);
    const spacious = !simple && width >= 36 && height >= 24 && entries.length * 2 + groups.count <= available;
    // A wide host already owns descriptions in its reference column. Its larger
    // cells use whitespace instead of duplicating that reference content.
    const description = showDescription && !spacious
      ? this.renderDescription(width, Math.max(0, Math.min(4, Math.floor(available / 2), available - 4)), false) : [];
    const count = Math.max(0, available - description.length - (spacious ? entries.length : 0));
    const window = selectionWindow(entries.length, position.index, count, position.top, groups.group, 0, position.direction);
    position.top = window.start;
    this.viewport = Math.max(1, window.end - window.start);
    const groupHeading = (label: string) => this.theme.fg("text", this.theme.bold(clean(label)));
    for (const row of window.rows) {
      if (typeof row === "string") { result.push(groupHeading(row)); continue; }
      const item = entries[row]!;
      const key = preferenceKey(item);
      const local = target.selected.find((selected) => preferenceKey(selected) === key);
      const current = this.active && key === position.key;
      const active = current && !(simple && position.searching);
      const warning = local && this.snapshotWarning(local);
      if (result.length < height) onRow?.(key, result.length);
      result.push(renderPreferenceRow({ width, name: local?.name ?? item.name, scope: item.scope,
        selected: !!local, focused: active, cursor: active ? "›" : current ? "·" : " ", warning: warning || undefined,
        showStatus: false, prefixColor: simple && active ? "accent" : "text", checkedAccent: simple, hideSource: simple }, this.theme));
      if (spacious) {
        const summary = showDescription ? (local ?? item).metadata?.description : undefined;
        const detail = summary ? truncateToWidth(`      ${muted(summary.replace(/\s+/gu, " "))}`, width, "…") : "";
        result.push(active ? this.theme.bg("selectedBg", detail + " ".repeat(Math.max(0, width - visibleWidth(detail)))) : detail);
      }
    }
    result.push(...description);
    return result.slice(0, height);
  }
}
