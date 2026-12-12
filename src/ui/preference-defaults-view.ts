import { stripVTControlCharacters } from "node:util";
import { parseKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type KeybindingsManager } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { COMPACT_SEPARATOR_WIDTH, fittingKeyHints, hintSeparator, type KeyHint } from "../key-hints.js";
import { PREFERENCE_SOURCE_LABELS as scopeLabel } from "../preference-row.js";
import { DelayedProgress } from "./delayed-progress.js";
import type { PreferenceClicks } from "./preference-navigation.js";
import { sanitizeTerminalText } from "../presentation.js";
import { preferenceDefaultState, preferenceGroupOrder, preferenceKey,
  type PreferenceLibrary, type PreferenceRepository, type PreferenceScope, type RevisionPreference } from "../revision-preferences.js";

const scopes = ["project", "global"] as const;
const NAME_WIDTH = 34;
const cellWidths = { project: 11, global: 10 };
const valueLabel = (value: boolean | undefined) => value === undefined ? "Inherit" : value ? "On" : "Off";

export class PreferenceDefaultsView {
  private preferredScope: PreferenceScope;
  private index = 0;
  private top = 0;
  private viewport = 1;
  private key?: string;
  private disposed = false;
  private readonly progress = new DelayedProgress(() => this.redraw());
  private feedback?: { text: string; color: "muted" | "error" };
  private cached?: { library: PreferenceLibrary; entries: RevisionPreference[]; available: Set<string> };

  constructor(private readonly repository: PreferenceRepository, private readonly readLibrary: () => PreferenceLibrary,
    private readonly updateLibrary: (library: PreferenceLibrary) => void, private readonly loading: () => boolean,
    private readonly redraw: () => void) {
    this.preferredScope = repository.setProjectDefault ? "project" : "global";
  }

  get supported(): boolean { return !!(this.repository.setProjectDefault || this.repository.setGlobalDefault); }
  get saving(): boolean { return this.progress.active; }
  dispose(): void { this.disposed = true; this.progress.stop(); }

  open(key?: string): void {
    if (key) this.key = key;
    this.feedback = undefined;
  }

  private entries() {
    const library = this.readLibrary();
    if (this.cached?.library === library) return this.cached;
    const entries = library.entries.filter((entry) => !library.errors[entry.scope]);
    const available = new Set(entries.map(preferenceKey));
    const saved = new Set([...(library.globalDefaults ?? []), ...(library.projectOverrides ?? []).map(({ key }) => key)]);
    const missing = [...saved].filter((key) => !available.has(key)).map((key) => {
      const [scope, id] = key.split(":") as [RevisionPreference["scope"], string];
      return { scope, id, name: `Unavailable default · ${id}`, body: "", version: 1 };
    });
    return this.cached = { library, entries: [...entries.sort((a, b) => preferenceGroupOrder(a) - preferenceGroupOrder(b)), ...missing], available };
  }

  private highlight(entries: RevisionPreference[]): void {
    if (!entries.length && this.loading()) return;
    const index = entries.findIndex((entry) => preferenceKey(entry) === this.key);
    this.move(entries, index < 0 ? this.index : index);
  }

  private move(entries: RevisionPreference[], index: number): void {
    this.index = Math.min(Math.max(0, index), Math.max(0, entries.length - 1));
    this.key = entries[this.index] && preferenceKey(entries[this.index]!);
  }

  private value(entry: RevisionPreference, scope: PreferenceScope) {
    const { library, available } = this.entries();
    const present = available.has(preferenceKey(entry));
    const state = preferenceDefaultState(library, entry);
    const project = scope === "project";
    const stored = project ? state.project : state.global;
    const readable = project ? !library.errors.projectDefaults || library.projectOverrides !== undefined
      : entry.scope !== "project" && (!library.errors.globalDefaults || library.globalDefaults !== undefined);
    const editable = readable && !!(project ? this.repository.setProjectDefault : this.repository.setGlobalDefault)
      && (present || (project ? stored !== undefined : stored === true));
    const nextProject = stored === undefined ? true : stored ? false : undefined;
    const next = project ? present ? nextProject : undefined : present && !stored;
    return { label: readable ? valueLabel(stored) : "—", editable, next };
  }

  private focusedScope(entry: RevisionPreference): PreferenceScope | undefined {
    if (this.value(entry, this.preferredScope).editable) return this.preferredScope;
    return scopes.find((scope) => this.value(entry, scope).editable);
  }

  private async change(entry: RevisionPreference, scope: PreferenceScope): Promise<void> {
    if (this.disposed || this.loading() || this.saving) return;
    const { editable, next } = this.value(entry, scope);
    if (!editable) return;
    this.progress.start();
    try {
      const library = scope === "project" ? await this.repository.setProjectDefault!(entry, next, { explicit: true })
        : await this.repository.setGlobalDefault!(entry, next === true);
      if (this.disposed) return;
      this.updateLibrary(library);
      this.feedback = { text: `${scopeLabel[scope]} default saved: ${this.value(entry, scope).label}`, color: "muted" };
    } catch (error) {
      if (!this.disposed) this.feedback = { text: `${scopeLabel[scope]} default not saved: ${error instanceof Error ? error.message : "Could not access preference library."}`, color: "error" };
    } finally {
      this.progress.stop();
      if (!this.disposed) this.redraw();
    }
  }

  handleInput(data: string, keys: KeybindingsManager): void {
    if (this.saving || this.loading()) return;
    const { entries } = this.entries();
    this.highlight(entries);
    const key = parseKey(data);
    if (key === "tab" || key === "shift+tab") {
      const entry = entries[this.index];
      // With two columns, forward and backward both target the other column.
      const other = this.preferredScope === "project" ? "global" : "project";
      if (entry && scopes.every((scope) => this.value(entry, scope).editable)) this.preferredScope = other;
      return;
    }
    if (key === "up") this.move(entries, this.index - 1);
    else if (key === "down") this.move(entries, this.index + 1);
    else if (key === "pageUp") this.move(entries, this.index - this.viewport);
    else if (key === "pageDown") this.move(entries, this.index + this.viewport);
    else if (key === "home") this.move(entries, 0);
    else if (key === "end") this.move(entries, entries.length - 1);
    else if (key === "space" || keys.matches(data, "tui.input.submit")) {
      const entry = entries[this.index];
      const scope = entry && this.focusedScope(entry);
      if (entry && scope) void this.change(entry, scope);
      return;
    } else return;
    this.feedback = undefined;
  }

  hints(width: number, theme: Theme): string {
    const back: KeyHint = width >= 54 ? ["←/Esc", "Library"] : ["Esc", width >= 24 ? "Back" : ""];
    const change: KeyHint = ["Space", width >= 30 ? "Change" : ""];
    const column: KeyHint = ["Tab", width >= 36 ? "Column" : ""];
    return fittingKeyHints([back, change, column, ["↑↓", "Move"]], width, theme, hintSeparator(width < COMPACT_SEPARATOR_WIDTH));
  }

  render(width: number, height: number, theme: Theme, clicks: PreferenceClicks, x: number, y: number): string[] {
    if (height < 1) return [];
    const { entries, library } = this.entries();
    this.highlight(entries);
    const entry = entries[this.index];
    const focused = entry && this.focusedScope(entry);
    const scope = focused ? scopeLabel[focused] : "Read-only";
    const timing = [`${scope} · Saves immediately · Applies to future drafts`,
      `${scope} · Saves now · Future drafts`, `${scope} · Saves now`, scope];
    const errors = Object.values(library.errors);
    const warning = this.feedback?.color === "error" ? this.feedback.text : errors.length ? errors.join(" · ") : "";
    const feedback = this.progress.visible ? theme.fg("muted", "Saving default…")
      : warning ? theme.fg("error", width < 3 ? "⚠" : `⚠ ${sanitizeTerminalText(warning)}`)
      : this.feedback ? theme.fg(this.feedback.color, this.feedback.text)
      : entry ? theme.fg("muted", focused ? timing.find(label => visibleWidth(label) <= width) ?? scope : scope) : "";
    if (!entries.length) return [truncateToWidth(feedback || theme.fg("muted", this.loading() ? "Loading preferences…" : "No defaults to manage."), width, "…")];

    if (height === 1 && warning) return [truncateToWidth(feedback, width, "…")];
    const columns = width >= 29 ? scopes.filter((scope) => scope === "project" ? this.repository.setProjectDefault : this.repository.setGlobalDefault)
      : [focused ?? this.preferredScope];
    const nameWidth = Math.min(NAME_WIDTH, Math.max(0, width - columns.reduce((sum, scope) => sum + cellWidths[scope], 0)));
    const fit = (text: string, size: number) => {
      const clipped = stripVTControlCharacters(truncateToWidth(text, size, "…"));
      return clipped + " ".repeat(Math.max(0, size - visibleWidth(clipped)));
    };
    const header = theme.fg("muted", fit("  Preference", nameWidth)) +
      columns.map((scope) => theme.fg("muted", fit(`  ${scopeLabel[scope]}`, cellWidths[scope]))).join("");
    const showHeader = height >= 2;
    const showFeedback = height >= 3;
    const fullName = sanitizeTerminalText(entries[this.index]!.name).replaceAll("\n", " ");
    const detailBudget = Math.max(0, height - Number(showHeader) - 1);
    const nameLines = visibleWidth(fullName) + 3 > nameWidth
      ? wrapTextWithAnsi(fullName, width).map(line => theme.fg("text", line)) : [];
    const details = showFeedback ? (warning || this.feedback || this.progress.visible
      ? [feedback, ...nameLines] : [...nameLines.slice(0, detailBudget - 1), feedback]).slice(0, detailBudget) : [];
    this.viewport = height - Number(showHeader) - details.length;
    this.top = Math.max(0, Math.min(this.index, Math.max(this.top, this.index - this.viewport + 1), Math.max(0, entries.length - this.viewport)));
    const rows = entries.slice(this.top, this.top + this.viewport).map((entry, i) => {
      const index = this.top + i;
      const current = index === this.index;
      const row = y + Number(showHeader) + i;
      const allowed = !this.saving && !this.loading();
      const prefix = current && !focused ? "› " : "  ";
      const name = nameWidth ? fit(prefix + sanitizeTerminalText(entry.name).replaceAll("\n", " "), nameWidth - 1) + " " : "";
      const select = (scope?: PreferenceScope) => {
        if (index !== this.index) this.feedback = undefined;
        this.move(entries, index);
        if (scope) { this.preferredScope = scope; void this.change(entry, scope); }
        this.redraw();
      };
      if (allowed && nameWidth) clicks.add(x, row, nameWidth, () => select());
      let col = x + nameWidth;
      const rowCell = (cell: string) => current ? theme.bg("selectedBg", cell) : cell;
      return rowCell(theme.fg("text", current ? theme.bold(name) : name)) + columns.map((scope) => {
        const { label, editable } = this.value(entry, scope);
        const active = current && focused === scope;
        const size = cellWidths[scope];
        if (allowed && editable) clicks.add(col, row, Math.min(size, width - col + x), () => select(scope));
        col += size;
        const value = fit(label, size - 2);
        return rowCell(active ? theme.fg("accent", "›") + " " + theme.fg("text", theme.bold(value))
          : "  " + theme.fg(editable ? "text" : "muted", value));
      }).join("");
    });
    const result = [...(showHeader ? [!showFeedback && warning ? feedback : header] : []), ...rows];
    if (showFeedback) {
      while (result.length < height - details.length) result.push("");
      result.push(...details);
    }
    return result.map((line) => truncateToWidth(line, width, "…"));
  }
}
