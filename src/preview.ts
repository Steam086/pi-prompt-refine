import { Markdown, ScrollView, Text, truncateToWidth, visibleWidth, wrapTextWithAnsi, type Component, type MarkdownTheme } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { compactKey, COMPACT_HINT_WIDTH, COMPACT_SEPARATOR_WIDTH, fittingKeyHints, keyHelpSections, hintSeparator, type KeyHint } from "./key-hints.js";
import { panelHeader, panelLayout, workspaceTabs, type PanelLayoutProvider } from "./panel-layout.js";
import { formatRunUsage, formatTokenUsage } from "./usage.js";
import type { ResultNote } from "./revision-preferences.js";
import { resultNoteHint, resultNoteLines, resultHeading, sanitizeTerminalText, READING_WIDTH, type SummaryOptions } from "./presentation.js";
import { runSpinnerFrame, type AnimateRun } from "./ui/run-spinner.js";

export interface PreviewOptions extends SummaryOptions {
  additional?: ResultNote[];
  skillName?: string;
  draft?: string;
  revisionInstruction?: string;
  editingInstruction?: string;
  /** Literal candidate sent to Revise; absent/empty in restored minimal history. */
  previousCandidate?: string;
  canRestore: boolean;
  /** An accepted snapshot is read-only, not an actionable candidate. */
  accepted?: { editorChanged: boolean };
  draftChanged?: boolean;
  /** Pending metadata, never part of the editable prompt or an accepted snapshot. */
  sessionTitle?: string;
  notice?: string;
  navigation?: { index: number; count: number; label: string };
  viewKey?: string;
  thinkingLevel?: string;
  contextUnavailable?: boolean;
}

type PreviewTheme = Pick<Theme, "bg" | "fg" | "bold" | "italic" | "underline" | "strikethrough">;

function markdownTheme(theme: PreviewTheme): MarkdownTheme {
  return {
    heading: (text) => theme.fg("text", theme.bold(text)),
    link: (text) => theme.fg("mdLink", text),
    linkUrl: (text) => theme.fg("mdLinkUrl", text),
    code: (text) => theme.fg("mdCode", text),
    codeBlock: (text) => theme.fg("mdCodeBlock", text),
    codeBlockBorder: (text) => theme.fg("borderMuted", text),
    quote: (text) => theme.fg("mdQuote", text),
    quoteBorder: (text) => theme.fg("borderMuted", text),
    hr: (text) => theme.fg("borderMuted", text),
    listBullet: (text) => theme.fg("accent", text),
    bold: (text) => theme.bold(text),
    italic: (text) => theme.italic(text),
    strikethrough: (text) => theme.strikethrough(text),
    underline: (text) => theme.underline(text),
  };
}

/** Read-only result view. Actions and candidate/session guards remain in the extension. */
export class PreviewPanel implements Component {
  private restorePosition?: number;
  private originalVisible = false;
  private beforeHelp?: number;
  get helpVisible(): boolean { return this.beforeHelp !== undefined; }
  private sourceVisible = false;
  private referenceOnly = false;
  private revealOriginal = false;
  private originalLine = 0;
  private document: Component = new Text("", 0, 0);
  private draftDocument = new Text("", 0, 0);
  private revisionDocument = new Text("", 0, 0);
  private editingDocument = new Text("", 0, 0);
  private previousDocument = new Text("", 0, 0);
  private scroll: ScrollView;
  private cachedBody?: { width: number; lines: string[] };
  private layout: PanelLayoutProvider = (width) => panelLayout(width, this.rows());
  private expansionHint?: () => KeyHint | undefined;
  private heightAnchor?: number;
  private lastBodyHeight?: number;
  setLayoutProvider(layout: PanelLayoutProvider, expansionHint?: () => KeyHint | undefined): void {
    this.layout = layout; this.expansionHint = expansionHint;
  }
  private shortcutHelp: readonly string[] = [];
  setShortcutHelp(lines: readonly string[]) { this.shortcutHelp = lines; this.cachedBody = undefined; }
  canExpand(): boolean { return !this.referenceOnly && !this.helpVisible; }
  preferredBodyHeight(width: number): number { return this.renderBody(width).length; }

  constructor(
    private options: PreviewOptions,
    private readonly theme: PreviewTheme,
    private readonly rows: () => number,
    private readonly requestRender: () => void,
    private readonly positions = new Map<string, number>(),
  ) {
    this.restorePosition = options.viewKey ? positions.get(options.viewKey) : undefined;
    this.scroll = new ScrollView({ render: (width) => this.renderBody(width), invalidate: () => this.invalidate() }, { scrollbar: "hidden" });
    this.rebuildDocument();
  }

  update(options: PreviewOptions): void {
    if (options.viewKey !== this.options.viewKey) {
      this.rememberPosition();
      this.restorePosition = options.viewKey ? this.positions.get(options.viewKey) ?? 0 : 0;
      this.originalVisible = false;
      this.revealOriginal = false;
    }
    const changed = options.state.requestId !== this.options.state.requestId || options.state.phase !== this.options.state.phase ||
      options.candidateText !== this.options.candidateText;
    const textChanged = options.candidateText !== this.options.candidateText || options.draft !== this.options.draft ||
      options.revisionInstruction !== this.options.revisionInstruction || options.editingInstruction !== this.options.editingInstruction || options.previousCandidate !== this.options.previousCandidate;
    if (options.state.requestId !== this.options.state.requestId || options.viewKey !== this.options.viewKey) this.beforeHelp = undefined;
    if (options.state.requestId !== this.options.state.requestId ||
      (this.options.state.phase === "generating" && options.state.phase !== "generating")) {
      this.originalVisible = false;
      this.revealOriginal = false;
    }
    // Elapsed time and notices affect chrome, not document layout. Keep the long
    // body cached during progress ticks and background refreshes while scrolling.
    const bodyChanged = JSON.stringify(options.additional) !== JSON.stringify(this.options.additional) || textChanged || changed || options.viewKey !== this.options.viewKey ||
      JSON.stringify(options.navigation) !== JSON.stringify(this.options.navigation) ||
      options.draftChanged !== this.options.draftChanged || options.sessionTitle !== this.options.sessionTitle ||
      options.errorLabel !== this.options.errorLabel || !!options.accepted !== !!this.options.accepted ||
      options.accepted?.editorChanged !== this.options.accepted?.editorChanged ||
      JSON.stringify(options.state.usage) !== JSON.stringify(this.options.state.usage) ||
      ((this.helpVisible || this.isEmptyState()) && (options.contextLabel !== this.options.contextLabel ||
        options.state.model?.provider !== this.options.state.model?.provider || options.state.model?.id !== this.options.state.model?.id ||
        options.canRestore !== this.options.canRestore || options.contextUnavailable !== this.options.contextUnavailable ||
        options.skillName !== this.options.skillName));
    this.options = options;
    if (textChanged) this.rebuildDocument();
    else if (bodyChanged) this.cachedBody = undefined;
    if (changed) { this.scroll.scrollToStart(); this.heightAnchor = 0; }
  }

  rememberPosition(): void {
    if (this.options.viewKey) this.positions.set(this.options.viewKey, this.originalVisible ? 0 : this.beforeHelp ?? this.heightAnchor ?? this.scroll.scrollTop);
    if (this.positions.size > 100) this.positions.delete(this.positions.keys().next().value!);
  }

  setNotice(notice: string): void { this.options = { ...this.options, notice }; }

  /** A revision's source view must not follow later background completions. */
  snapshot(referenceOnly = false): PreviewPanel {
    const panel = new PreviewPanel(structuredClone(this.options), this.theme, this.rows, () => {});
    panel.layout = this.layout;
    panel.shortcutHelp = this.shortcutHelp;
    panel.referenceOnly = referenceOnly;
    panel.originalVisible = this.originalVisible;
    panel.beforeHelp = referenceOnly ? undefined : this.beforeHelp;
    panel.sourceVisible = this.sourceVisible;
    panel.rebuildDocument();
    panel.restorePosition = (referenceOnly ? this.beforeHelp : undefined) ?? this.restorePosition ?? this.heightAnchor ?? this.scroll.scrollTop;
    return panel;
  }

  toggleOriginal(): void {
    // The source is already the main document while generating or after a failed request.
    if (this.options.draft === undefined || this.options.candidateText === undefined) return;
    this.originalVisible = !this.originalVisible;
    this.cachedBody = undefined;
    // Expansion is an explicit comparison request: reveal the draft, not an off-screen section.
    this.revealOriginal = this.originalVisible;
    if (!this.originalVisible) { this.scroll.scrollToStart(); this.heightAnchor = 0; }
  }

  toggleHelp(): void {
    if (this.beforeHelp === undefined) {
      this.beforeHelp = this.restorePosition ?? this.heightAnchor ?? this.scroll.scrollTop;
      this.restorePosition = 0;
    } else {
      this.restorePosition = this.beforeHelp;
      this.beforeHelp = undefined;
    }
    this.cachedBody = undefined;
  }

  toggleSource(): void {
    this.sourceVisible = !this.sourceVisible;
    this.rebuildDocument();
    this.scroll.scrollToStart(); this.heightAnchor = 0;
  }

  scrollBy(lines: number): void { this.scroll.scrollBy(lines); this.heightAnchor = this.scroll.scrollTop; }
  page(direction: number): void { this.scrollBy(direction * Math.max(1, this.scroll.viewportHeight - 1)); }

  invalidate(): void {
    // Recreate Markdown's style prefixes on theme changes; never retain old ANSI in state.
    this.rebuildDocument();
  }

  private rebuildDocument(): void {
    const literal = (text: string) => new Text(this.theme.fg("text", sanitizeTerminalText(text)), 0, 0);
    this.draftDocument = literal(this.options.draft ?? "");
    this.revisionDocument = literal(this.options.revisionInstruction ?? "");
    this.editingDocument = literal(this.options.editingInstruction ?? "");
    this.previousDocument = literal(this.options.previousCandidate ?? "");
    const text = sanitizeTerminalText(this.options.candidateText ?? "");
    this.document = this.sourceVisible ? new Text(this.theme.fg("text", text), 0, 0) : new Markdown(
      text, 0, 0, markdownTheme(this.theme), { color: (value) => this.theme.fg("text", value) },
      { preserveOrderedListMarkers: true, preserveBackslashEscapes: true, renderLatex: false },
    );
    this.cachedBody = undefined;
  }

  private isEmptyState(): boolean {
    return this.options.state.phase === "idle" && this.options.candidateText === undefined &&
      !this.options.accepted && !this.helpVisible;
  }

  canRefine(): boolean {
    return !this.helpVisible && this.canRefineDraft();
  }

  private canRefineDraft(): boolean {
    return !this.referenceOnly && this.options.state.phase !== "generating" &&
      (!this.options.candidateText || (!this.originalVisible && !this.sourceVisible));
  }

  private hasActionableCandidate(): boolean {
    return this.options.candidateText !== undefined && !this.options.accepted &&
      this.options.state.phase !== "generating";
  }

  private renderBody(width: number): string[] {
    if (this.cachedBody?.width === width) return this.cachedBody.lines;
    const { theme, options } = this;
    const lines: string[] = [];
    const paragraph = (text: string, color: "text" | "muted" | "warning" | "error" = "text") => {
      lines.push(...wrapTextWithAnsi(sanitizeTerminalText(text), width).map((line) => theme.fg(color, line)));
    };
    const usageLabel = this.helpVisible ? formatTokenUsage(options.state.usage) : options.state.usage ? formatRunUsage(options.state.usage) : undefined;
    if (usageLabel && options.state.phase !== "generating") {
      paragraph(usageLabel, "muted");
      lines.push("");
    }
    if (this.helpVisible) {
      lines.push(theme.fg("text", theme.bold("Help · Keyboard reference")), "");
      if (options.accepted) paragraph("Read-only snapshot. Edit or send from the main editor.");
      const actions: KeyHint[] = [];
      if (this.hasActionableCandidate()) {
        actions.push(["a", options.skillName ? "Accept into Pi editor with skill" : "Accept into Pi editor"], ["e", "Edit candidate (no model call)"]);
        if (!options.contextUnavailable) actions.push(["f", "Revise current result with new instructions (model call)"]);
        actions.push(["d", "Discard result"]);
      }
      if (options.state.phase === "generating") actions.push(["x", "Stop request"]);
      if (options.canRestore) actions.push(["z", "Restore draft before acceptance"]);
      const refine: KeyHint[] = [];
      if (this.canRefineDraft()) {
        refine.push(["Enter", "Refine current draft in this round (model call)"]);
      }
      if (!options.contextUnavailable && (options.candidateText || options.navigation)) {
        refine.push(["g", "Generate from the same frozen input (model call)"]);
      }
      refine.push(["m", "Model"], ["c", "Cycle task models + favorites"], ["i", "Input"]);
      const reading: KeyHint[] = [];
      if (options.navigation && options.navigation.count > 1) reading.push(["[ / ]", "Previous / next candidate for this model"]);
      if (options.candidateText !== undefined) {
        if (options.draft !== undefined) reading.push(["o", "Original"]);
        reading.push(["v", "Formatted/source"]);
      }
      reading.push(["←→", "Switch between Prompts and Settings"], ["↑↓", "Scroll"], ["PgUp/PgDn", "Page"]);
      lines.push(...keyHelpSections([
        { title: "Result actions", hints: actions },
        { title: "Refine", hints: refine },
        { title: "Reading", hints: reading },
      ], width, theme), "");
      for (const line of this.shortcutHelp) paragraph(line, "muted");
      const model = options.state.model;
      paragraph(model ? `Model: ${model.provider}/${model.id}` : "No model", "muted");
      paragraph(options.contextLabel, "muted");
    } else if (options.candidateText !== undefined) {
      if (options.contextUnavailable) {
        paragraph("Restored result · background not saved. In the task list, press i to copy the original into the current round.", "muted");
        lines.push("");
      }
      if (options.state.phase === "error") {
        paragraph(`Request failed; previous result kept. ${options.errorLabel ?? "Use g to generate again, or f to revise."}`, "error");
        lines.push("");
      }
      if (options.accepted) {
        paragraph(options.accepted.editorChanged
          ? "Editor changed; this snapshot excludes later edits."
          : "In editor. Viewing makes no model call or draft changes.", options.accepted.editorChanged ? "warning" : "muted");
        lines.push("");
      } else if (options.draftChanged) {
        paragraph("Editor changed; candidate uses the original draft.", "warning");
        lines.push("");
      }
      if (!options.accepted && options.sessionTitle) {
        paragraph(`Title on accept: ${options.sessionTitle}`, "muted");
        lines.push("");
      }
      const revised = options.revisionInstruction !== undefined;
      const title = options.accepted ? `Accepted prompt · read-only${revised ? " · revised" : ""}` : revised ? "Revised prompt" : "Refined prompt";
      lines.push(theme.fg("text", theme.bold(`${title}${this.sourceVisible ? " · source" : ""}`)) + resultNoteHint(options.additional, theme), "");
      lines.push(...this.document.render(width));
      for (const line of resultNoteLines(options.additional, theme)) lines.push(...wrapTextWithAnsi(line, width));
      // Revision provenance is part of the result details, not hidden behind Help.
      // o still jumps straight to the original when a long result pushes it off screen.
      if ((this.originalVisible || revised) && options.draft !== undefined) {
        this.originalLine = lines.length;
        lines.push("", theme.fg("borderMuted", "─".repeat(width)), "");
        paragraph("Original draft · at request time", "muted");
        lines.push("");
        // Keep the comparison literal and legible, rather than dimming its body.
        lines.push(...this.draftDocument.render(width));
      }
      if ((this.originalVisible || revised) && options.editingInstruction) {
        lines.push("", theme.fg("text", theme.bold("Initial editing instruction")), "", ...this.editingDocument.render(width));
      }
      if (revised) {
        lines.push("", theme.fg("text", theme.bold("Revision instruction")), "", ...this.revisionDocument.render(width));
        lines.push("", theme.fg("text", theme.bold("Before revision")), "");
        if (options.previousCandidate) lines.push(...this.previousDocument.render(width));
        else paragraph("Before-revision text was not retained in this record.", "muted");
      }
    } else if (options.state.phase === "generating" || options.state.phase === "error") {
      if (options.state.phase === "error") {
        paragraph(options.errorLabel ?? "Request failed. Retry.", "error");
        paragraph("Draft unchanged.", "muted");
        lines.push("");
      } else if (width >= 60) {
        paragraph("q returns to editing; work continues.", "muted");
        lines.push("");
      }
      if (options.draftChanged) {
        paragraph(width >= 60
          ? "Main editor differs; this request excludes its current edits."
          : "Editor differs; source below.", "warning");
      }
      if (options.draft !== undefined) {
        // Literal request snapshot, not a live editor preview or Markdown interpretation.
        // The existing bounded ScrollView exposes every line without growing the panel.
        const title = options.revisionInstruction !== undefined ? "Original task" : "Submitted original";
        lines.push(theme.fg("text", theme.bold(width >= 40 ? `${title} · ${options.draft.length} chars` : title)));
        lines.push(...this.draftDocument.render(width));
        if (options.editingInstruction) lines.push("", theme.fg("text", theme.bold("Initial editing instruction")), ...this.editingDocument.render(width));
        if (options.revisionInstruction !== undefined) {
          lines.push("", theme.fg("text", theme.bold("Submitted revision instruction")));
          lines.push(...this.revisionDocument.render(width));
        }
      }
    } else {
      const needsModel = this.isEmptyState() && !options.state.model;
      paragraph(needsModel ? "No model selected" : options.navigation ? "No candidate for this model." : "No result yet.", "muted");
      if (options.navigation && !options.contextUnavailable) paragraph("g generates from the same frozen input. Enter refines the current draft.", "muted");
      if (needsModel) paragraph("Choose one with m or /refine model.", "muted");
    }
    const bounded = lines.map((line) => truncateToWidth(line, width, ""));
    this.cachedBody = { width, lines: bounded };
    return bounded;
  }

  render(width: number, animateRun?: AnimateRun): string[] {
    if (width < 1) return [];
    const { theme, options } = this;
    const layout = this.layout(width);
    const { innerWidth } = layout;
    const navigation = workspaceTabs(layout, "Prompts", theme);
    const pendingRun = options.state.phase === "generating" && !this.referenceOnly;
    const generating = pendingRun && !options.queued;
    const heading = options.accepted
      ? theme.fg("success", theme.bold(`✓ Accepted · ${options.elapsedSeconds}s`))
      : options.state.phase === "idle" ? "" : resultHeading(options, theme, generating ? runSpinnerFrame() : undefined);
    const header = [theme.fg("text", theme.bold("Refine"))];
    const model = options.state.model;
    // Keep model/thinking in the same place for idle, requests and saved candidates.
    const metadata = sanitizeTerminalText([
      model ? `${model.provider}/${model.id}` : "No model",
      ...(model && options.thinkingLevel ? [options.thinkingLevel] : []),
      ...(options.state.phase === "generating" || options.state.phase === "error" ? [options.contextLabel] : []),
    ].join(" · "));
    const position = options.navigation;
    const record = position ? theme.fg("muted", sanitizeTerminalText(`${position.index}/${position.count} · ${position.label}`)) : "";
    const editorChanged = !this.referenceOnly && (options.draftChanged || options.accepted?.editorChanged)
      ? theme.fg("warning", "Editor changed") : "";
    const notice = this.referenceOnly ? theme.fg("muted", "Read-only reference")
      : options.notice ? theme.fg("muted", sanitizeTerminalText(options.notice)) : "";
    const separator = theme.fg("muted", " · ");
    const skill = options.skillName && this.hasActionableCandidate() && !this.referenceOnly
      ? `Skill  ${sanitizeTerminalText(options.skillName).replaceAll("\n", " ")}` : "";
    const status = (scroll = "") => [editorChanged, skill, pendingRun ? heading : notice || heading, pendingRun ? notice : "", scroll,
      notice ? "" : theme.fg("muted", metadata), record].filter(Boolean).join(separator);
    header.push(status());
    if (layout.headerHeight === 1) header[0] = editorChanged || skill || (pendingRun ? heading : header[0]!);
    const warningWidth = editorChanged ? visibleWidth(editorChanged + separator) : 0;
    const spinnerVisible = layout.headerHeight > 1 ? warningWidth < innerWidth : !editorChanged;
    if (generating && spinnerVisible && options.state.recordId !== undefined) animateRun?.(options.state.recordId);
    // Keep the main decision visible; secondary actions remain available in Help.
    const execute = compactKey("Enter", innerWidth < COMPACT_HINT_WIDTH);
    const primary: KeyHint[] = options.state.phase === "generating"
      ? [["x", "Stop"]]
      : options.accepted
        ? [[execute, innerWidth < 40 ? "Refine" : "Refine draft"], ...(options.canRestore ? [["z", "Restore"] as KeyHint] : [])]
        : this.hasActionableCandidate()
          ? [["a", skill ? "Accept + skill" : innerWidth < 13 ? "" : "Accept"], ["e", "Edit"],
            ...(!options.contextUnavailable ? [["f", "Revise"] as KeyHint] : [])]
          : [[execute, options.state.phase === "error" ? "Retry" : "Refine"], ["m", "Model"], ["i", "Input"]];
    const back: KeyHint = ["Esc", innerWidth <= 20 && !!primary.length ? "" : "Back"];
    const help: KeyHint = ["?", innerWidth < 25 && primary.length ? "" : this.helpVisible
      ? innerWidth < 44 ? "Hide" : "Hide help" : "Help"];
    const secondary: KeyHint[] = [];
    const expansion = this.canExpand() && this.expansionHint?.();
    if (expansion) secondary.push(expansion);
    if (!primary.some(([key]) => key === "i")) secondary.push(["i", "Input"]);
    if (options.state.phase !== "generating") {
      if (!primary.some(([key]) => key === "m")) secondary.push(["m", "Model"]);
      if (options.navigation && !options.contextUnavailable) secondary.push(["g", "Same input"]);
    }
    const keys: KeyHint[] = this.helpVisible ? [back, help, ["↑↓", "Scroll"]] : [back, ...primary.slice(0, 1), help, ...primary.slice(1), ...secondary];
    const hints = this.referenceOnly ? "" : fittingKeyHints(keys, innerWidth, theme, hintSeparator(innerWidth < COMPACT_SEPARATOR_WIDTH));
    // ScrollView owns offsets/clamping. Explicit viewport composition also works in regular
    // mode, where ScrollView.render() alone returns the entire document without clipping.
    const body = this.scroll.render(Math.min(innerWidth, READING_WIDTH));
    let chrome = panelHeader(layout, header, navigation, hints);
    const scrolling = body.length > chrome.layout.bodyHeight && !this.referenceOnly && layout.headerHeight > 1;
    const last = body.length;
    const rangeWidth = visibleWidth(`↑↓ ${last}–${last}/${last}`);
    const withRange = (start: number, end: number) => {
      const range = `↑↓ ${start}–${end}/${last}`.padEnd(rangeWidth);
      return panelHeader(layout, [header[0]!, status(theme.fg("muted", range))], navigation, hints);
    };
    if (scrolling) chrome = withRange(last, last);
    const bodyHeight = chrome.layout.bodyHeight;
    const anchor = this.lastBodyHeight !== bodyHeight ? this.heightAnchor ?? this.scroll.scrollTop : undefined;
    this.scroll.updateLayout(body.length, bodyHeight, this.requestRender);
    this.lastBodyHeight = bodyHeight;
    if (this.restorePosition !== undefined) {
      this.heightAnchor = this.restorePosition;
      this.scroll.scrollTo(this.restorePosition);
      this.restorePosition = undefined;
    } else if (anchor !== undefined) this.scroll.scrollTo(anchor);
    if (this.revealOriginal) {
      this.scroll.scrollTo(this.originalLine);
      this.revealOriginal = false;
      this.heightAnchor = this.scroll.scrollTop;
    }
    this.heightAnchor ??= this.scroll.scrollTop;
    const start = this.scroll.scrollTop;
    let visible = body.slice(start, start + bodyHeight);
    if (this.isEmptyState() && body.length <= bodyHeight) {
      // Keep empty-state guidance quiet and centered, away from navigation.
      visible = [
        ...Array<string>(Math.floor((bodyHeight - body.length) / 2)).fill(""),
        ...visible.map((line) => " ".repeat(Math.max(0, Math.floor((innerWidth - visibleWidth(line)) / 2))) + line),
      ];
    }
    if (scrolling) chrome = withRange(start + 1, Math.min(last, start + bodyHeight));
    if (!layout.headerHeight && (editorChanged || pendingRun)) visible.unshift(editorChanged || heading);
    return chrome.render(visible, (text) => theme.fg("borderMuted", text));
  }
}
