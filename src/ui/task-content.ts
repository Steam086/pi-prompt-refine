import { Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { stripVTControlCharacters } from "node:util";
import type { TaskDisplayRecord } from "../history.js";
import { formatKeyHint } from "../key-hints.js";
import { compactFocusHeading, focusHeading } from "../panel-layout.js";
import { READING_WIDTH, formatCount, resultNoteHint, resultNoteLines, sanitizeTerminalText } from "../presentation.js";
import { cacheHitRate, formatReferenceCost, totalInputTokens, truncatedOutputHint } from "../usage.js";
import { runSpinnerFrame, type AnimateRun } from "./run-spinner.js";

export interface TaskRow { record: TaskDisplayRecord; original: boolean; records: TaskDisplayRecord[] }
export const pending = (record: TaskDisplayRecord) => record.status === "queued" || record.status === "generating";

const STATUS_BADGES = {
  unsent: "◦ Unsent", queued: "▫ Queued", generating: "◌ Refining", timedOut: "! Timed out", error: "! Failed",
  cancelled: "× Cancelled", interrupted: "× Interrupted", sent: "✓ Sent to Pi", accepted: "✓ Accepted",
  edit: "✓ Edited", revise: "✓ Revised", refine: "✓ Ready",
};
const RUN_BADGE_WIDTH = Math.max(...Object.values(STATUS_BADGES).map(visibleWidth));
const budgetWarning = (record: TaskDisplayRecord) => record.input.budget && (record.input.budget.status !== "ok" || record.input.budget.message) ? "⚠ " : "";

// The Tasks summary stays a single pane; only its prose gets a shorter measure.
const TASK_PREVIEW_READING_WIDTH = 88;

interface HeaderOptions {
  taskPreview?: boolean;
  inline: boolean;
  preferences: boolean;
  inspecting: boolean;
  referenceOnly: boolean;
  headingFocused?: boolean;
}
interface PaneOptions extends HeaderOptions {
  original: boolean;
  scroll: number;
  referenceScroll: number;
  animateRun?: AnimateRun;
}
export interface TaskPane {
  lines: string[];
  viewport: number;
  offsets: { reference: boolean; offset: number }[];
  documents: { reference: boolean; x: number; y: number; width: number; lines: string[]; offset: number; maxOffset: number }[];
}

/** Literal task documents and their bounded wrapping cache; never owns a selected identity. */
export class TaskContent {
  private cache = new Map<string, readonly string[]>();
  constructor(private readonly theme: Theme) {}
  preferenceSummary(record: TaskDisplayRecord): string {
    const selected = record.input.preferences ?? [];
    return `Preferences: ${selected.length ? `${selected.length} · ${selected.map((entry) => entry.name).join(", ")}` : "None"}`;
  }
  invalidate(): void { this.cache.clear(); }
  optimizerQuotaHint(width: number): string {
    const labels = ["May use optimizer quota or incur charges", "May use optimizer quota", "May use quota", "Quota"];
    return this.theme.fg("warning", labels.find((label) => visibleWidth(label) <= width) ?? "⚠");
  }
  badge(record: TaskDisplayRecord): string {
    return budgetWarning(record) + this.statusBadge(record);
  }
  styledBadge(record: TaskDisplayRecord, spinner?: string): string {
    const warning = budgetWarning(record);
    const badge = spinner ? `${spinner} Refining` : this.statusBadge(record);
    return (warning ? this.theme.fg("warning", warning) : "") + this.theme.fg(this.color(record), badge);
  }
  private statusBadge(record: TaskDisplayRecord): string {
    if (record.status === "error" && record.error === "timeout") return STATUS_BADGES.timedOut;
    if (record.status !== "generated") return STATUS_BADGES[record.status];
    if (record.sentAt !== undefined) return STATUS_BADGES.sent;
    if (record.acceptedAt !== undefined) return STATUS_BADGES.accepted;
    return STATUS_BADGES[record.kind];
  }
  color(record: TaskDisplayRecord): "error" | "warning" | "accent" | "success" | "muted" {
    return record.status === "error" ? "error" : record.status === "interrupted" ? "warning"
      : record.status === "unsent" || record.status === "cancelled" ? "muted"
      : pending(record) ? "accent" : "success";
  }
  heading(text: string): string { return this.theme.fg("text", this.theme.bold(sanitizeTerminalText(text))); }
  muted(text: string): string { return this.theme.fg("muted", sanitizeTerminalText(text)); }
  wrapped(document: string, width: number): readonly string[] {
    const key = JSON.stringify([document, width]);
    let lines = this.cache.get(key);
    if (!lines) {
      lines = new Text(document, 0, 0).render(width);
      if (this.cache.size >= 12) this.cache.delete(this.cache.keys().next().value!);
      this.cache.set(key, lines);
    }
    return lines;
  }
  /** Measure content, never render a pane: rendering can clamp its reading position. */
  originalHeight(row: TaskRow, width: number, options: HeaderOptions): number {
    const body = row.record.input.draft || "Empty prompt · i Edit original";
    const bodyWidth = Math.min(width, options.taskPreview ? TASK_PREVIEW_READING_WIDTH : READING_WIDTH);
    return this.paneHeader(row, width, options).length + (options.taskPreview ? 2 : 1)
      + this.wrapped(sanitizeTerminalText(body), bodyWidth).length;
  }
  private resultPreviewHeading({ record, records }: TaskRow, width: number, model: string, focused?: boolean): string {
    const title = record.kind === "revise" ? "Revised result" : "Result";
    const sameModelName = records.some(({ input }) => input.model.id === record.input.model.id && input.model.provider !== record.input.model.provider);
    const provider = sameModelName ? this.muted(` · ${record.input.model.provider}`) : "";
    if (focused !== undefined) {
      const heading = compactFocusHeading(this.theme, width, title, focused);
      const room = width - visibleWidth(heading);
      const label = ` · ${stripVTControlCharacters(model)}`.replace(/\n/g, " ");
      const qualified = label + stripVTControlCharacters(provider).replace(/\n/g, " ");
      const metadata = visibleWidth(qualified) <= room ? qualified : label;
      return room > 3 ? heading + this.muted(truncateToWidth(metadata, room, "…")) : heading;
    }
    const heading = this.heading(title) + this.muted(" · ") + model;
    const line = [heading + provider, model + provider, heading].find((label) => visibleWidth(label) <= width) ?? model;
    return truncateToWidth(line, width, "…");
  }
  paneHeader(row: TaskRow, width: number, options: HeaderOptions, previewDetails = false,
    animation?: { redraw: AnimateRun; fixedRows: number }): string[] {
    const { record, records } = row;
    const { headingFocused } = options;
    const title = row.original ? "Original prompt" : record.input.model.id;
    const warningWidth = visibleWidth(budgetWarning(record));
    let status: string;
    if (row.original && record.status !== "unsent") {
      const runs = records.filter((r) => r.status !== "unsent").length;
      status = this.muted(`${runs} run${runs === 1 ? "" : "s"} · ${records.filter(pending).length} active`);
    } else status = this.styledBadge(record);
    const runPreview = options.taskPreview && !row.original;
    const titleText = previewDetails || runPreview ? this.theme.fg("text", sanitizeTerminalText(title)) : this.heading(title);
    const resultPreview = runPreview && record.status === "generated" && !!record.candidate;
    const statusWidth = row.original ? visibleWidth(status) : RUN_BADGE_WIDTH + warningWidth;
    const originalHeading = row.original && headingFocused !== undefined
      ? compactFocusHeading(this.theme, width, title, headingFocused) : undefined;
    const besideTitle = visibleWidth(originalHeading ?? titleText) + statusWidth + (originalHeading ? 2 : 3) <= width;
    if (animation && !row.original && record.status === "generating" && animation.fixedRows > (besideTitle ? 0 : 1) && width > warningWidth + 1) {
      animation.redraw(record.id);
      status = this.styledBadge(record, runSpinnerFrame());
    }
    const header: string[] = previewDetails && !row.original
      ? [...this.wrapped([
        status,
        this.muted(`${record.input.model.provider} · Thinking ${record.input.thinkingLevel ?? "default"}`),
        record.elapsedSeconds !== undefined && record.status !== "queued" && record.status !== "unsent"
          ? this.muted(`${record.elapsedSeconds}s`) : "",
      ].filter(Boolean).join(this.muted(" · ")), width)]
      : resultPreview ? [this.resultPreviewHeading(row, width, titleText, headingFocused)]
      : originalHeading
        ? (besideTitle ? [originalHeading + "  " + status] : [originalHeading, status])
        : besideTitle
      ? [titleText + (previewDetails ? this.muted(" · ") : " ".repeat(width - visibleWidth(titleText) - visibleWidth(status))) + status]
      : [truncateToWidth(titleText, width, "…"), row.original ? status : truncateToWidth(status, width, "…")];
    if (!row.original && !resultPreview && headingFocused !== undefined) {
      header.unshift(compactFocusHeading(this.theme, width, "Preview", headingFocused));
    }
    const identityLines = header.length;
    if (row.original && !options.inline && (record.input.preferences?.length || record.status === "unsent" && options.preferences)) {
      header.push(...this.wrapped(this.muted(this.preferenceSummary(record)), width));
    }
    if (!row.original && !resultPreview && !previewDetails) {
      const elapsed = record.elapsedSeconds;
      const duration = elapsed !== undefined && record.status !== "queued" && record.status !== "unsent"
        ? this.muted(`${elapsed}s`) : "";
      const model = this.muted(`${record.input.model.provider} · Thinking ${record.input.thinkingLevel ?? "default"}`);
      const revision = record.kind === "revise" && record.parentId ? this.muted(`Revision of run #${record.parentId}`) : "";
      const lines = [model, duration, revision].filter(Boolean);
      header.push(...this.wrapped(lines.join(options.taskPreview ? "\n" : this.muted(" · ")), width));
    }
    const diagnostics: string[] = [];
    if (record.input.contextUnavailable && options.inspecting) {
      diagnostics.push(...this.wrapped(this.theme.fg("warning", "Restored history · background not saved"), width));
    }
    if (record.error) diagnostics.push(...this.wrapped(this.theme.fg("error", sanitizeTerminalText(`Error: ${record.error}`)), width));
    if (!row.original && record.error === "truncated") {
      diagnostics.push(...this.wrapped(this.theme.fg("warning", truncatedOutputHint(record.usage)), width));
    }
    if (!row.original && record.input.budget?.message) {
      const message = record.input.budget.status === "blocked"
        ? "Request not sent · budget exceeded" : record.input.budget.status === "trimmed"
          ? "Background reduced · token budget" : "Shared output limit · thinking may exhaust it";
      diagnostics.push(...this.wrapped(this.theme.fg("warning", sanitizeTerminalText(`⚠ ${message}`)), width));
    }
    for (const warning of record.input.projectDiagnostics?.warnings ?? record.input.project?.snapshot.warnings ?? []) {
      diagnostics.push(...this.wrapped(this.theme.fg("warning", sanitizeTerminalText(`Context warning: ${warning}`)), width));
    }
    header.splice(identityLines, 0, ...diagnostics);
    return header;
  }
  pane(row: TaskRow, width: number, height: number, options: PaneOptions, previewDetails = false): TaskPane {
    const { record } = row;
    const { headingFocused } = options;
    const header = this.paneHeader(row, width, options, previewDetails,
      options.animateRun ? { redraw: options.animateRun, fixedRows: Math.max(0, height - 2 - Number(headingFocused !== undefined)) } : undefined);
    if (previewDetails) return this.previewDetails(row, width, height, header, options);
    const original = row.original || options.original || !record.candidate;
    const runPreview = options.taskPreview && !row.original;
    const bodyWidth = Math.min(width, options.taskPreview ? TASK_PREVIEW_READING_WIDTH : READING_WIDTH);
    if (runPreview && original) header.push(...this.wrapped(this.heading("Original prompt"), bodyWidth));
    const body = [
      ...(!row.original && !runPreview ? [this.heading(original ? "Original prompt" : record.kind === "revise" ? "Revised result" : "Result"), ""] : []),
      original && !record.input.draft ? this.muted("Empty prompt · ") + formatKeyHint(["i", "Edit original"], this.theme)
        : this.theme.fg("text", sanitizeTerminalText(original ? record.input.draft : record.candidate!.text)),
    ];
    if (!original) body.push(...resultNoteLines(record.candidate?.additional, this.theme));
    if (options.inspecting && original && record.input.editingInstruction) {
      body.push("", this.heading("Initial editing instruction"), "", this.theme.fg("text", sanitizeTerminalText(record.input.editingInstruction)));
    }
    const pinned = Math.max(Number(headingFocused !== undefined && height > 0), height - 2);
    const fixed = header.slice(0, pinned);
    // Run previews use a single reading gap when space permits.
    if (options.taskPreview && row.original && height >= header.length + 5) fixed.push(this.muted("─".repeat(bodyWidth)), "");
    else if (height > fixed.length + 2 || (row.original && height === fixed.length + 2)) fixed.push("");
    // Overflow diagnostics belong to the scrollable document, never a clipped header.
    return this.documentPane(fixed, [...header.slice(pinned), ...body].join("\n"), bodyWidth, height, options.scroll);
  }
  editorDraftPane(text: string, width: number, height: number, scroll: number, focused = true): TaskPane {
    const bodyWidth = Math.min(width, TASK_PREVIEW_READING_WIDTH);
    const fixed = height > 1 ? [compactFocusHeading(this.theme, width, "Original prompt", focused)] : [];
    if (height >= 6) fixed.push(this.muted("─".repeat(bodyWidth)), "");
    else if (height >= 3) fixed.push("");
    return this.documentPane(fixed, this.theme.fg("text", sanitizeTerminalText(text)), bodyWidth, height, scroll);
  }
  private documentPane(fixed: string[], text: string, width: number, height: number, scroll: number): TaskPane {
    const available = Math.max(1, height - fixed.length);
    const lines = this.wrapped(text, width);
    const maxOffset = Math.max(0, lines.length - available);
    const offset = Math.min(scroll, maxOffset);
    const visible = lines.slice(offset, offset + available);
    return { lines: [...fixed, ...visible], viewport: available, offsets: [{ reference: false, offset }],
      documents: [{ reference: false, x: 0, y: fixed.length, width, lines: visible, offset, maxOffset }] };
  }
  usageDetails(row: TaskRow, width: number): string[] {
    const { record } = row;
    const body: string[] = [];
    const value = (n: number | undefined) => n === undefined ? "—" : n.toLocaleString("en-US");
    const pairs = [
      ["Input (total)", value(totalInputTokens(record.usage)), "Output (total)", value(record.usage?.output)],
      ["Uncached input", value(record.usage?.input), "Cache hit", cacheHitRate(record.usage) === undefined ? "—" : `${cacheHitRate(record.usage)!.toFixed(1)}%`],
      ["Cache read", value(record.usage?.cacheRead), "Cache write", value(record.usage?.cacheWrite)],
      ["Reasoning", value(record.usage?.reasoning), "Total", value(record.usage?.totalTokens)],
    ];
    if (!row.original && record.status !== "unsent") {
      body.push("", this.heading(record.kind === "edit" ? "Manual edit · no model call" : "Usage · tokens"));
      for (const [a, b, c, d] of pairs) {
        const cell = (label: string, count: string, w: number) => this.muted(label + " ".repeat(Math.max(1, w - label.length - count.length)) + count);
        if (width >= 44) {
          const half = Math.floor((width - 3) / 2);
          body.push(cell(a!, b!, half) + "   " + cell(c!, d!, width - half - 3));
        } else body.push(cell(a!, b!, width), cell(c!, d!, width));
      }
      if (record.kind !== "edit") {
        body.push(this.muted("Input includes cache read/write; reasoning is included in output."), "", this.heading("Reference cost · USD"), this.muted(formatReferenceCost(record.usage)));
        if (record.usage?.cost) {
          for (const [key, label] of [["input", "Uncached input"], ["output", "Output"], ["cacheRead", "Cache read"], ["cacheWrite", "Cache write"]] as const) {
            const cost = record.usage.cost[key];
            body.push(this.muted(`${label}: ${cost === undefined ? "—" : `$${cost.toFixed(6)}`}`));
          }
          body.push(this.muted("Request-time SDK estimate; not actual billing or subscription quota."));
        } else body.push(this.muted("No reliable SDK cost estimate; pricing or usage may be unavailable. Zero-price catalog defaults are treated as unknown."));
      }
    }
    if (!row.original && record.input.budget) {
      const budget = record.input.budget;
      body.push("", this.heading("Request budget · conservative token estimate"),
        this.muted(`Input ${formatCount(budget.inputTokens)} + output ${formatCount(budget.outputTokens)} + safety ${formatCount(budget.safetyTokens)} / window ${formatCount(budget.contextWindow)}`));
      if (budget.message) body.push(this.theme.fg("warning", sanitizeTerminalText(`⚠ ${budget.message}`)));
    }
    if (!row.original && record.input.contextAudit) {
      const { stage, groups } = record.input.contextAudit;
      body.push("", this.heading("Context"), this.muted(stage));
      for (const { summary, entries } of groups) {
        body.push(this.muted(summary), ...entries.map((entry) => this.muted(`  ${sanitizeTerminalText(entry)}`)));
      }
    }
    body.push("", this.heading("Record"), this.muted(`Round ${record.input.roundId ?? "?"} · Task ${record.taskId}${record.archivedAt !== undefined ? " · Earlier context" : ""}`));
    if (record.input.contextUnavailable) body.push(this.muted("Restored history · background not saved. Press i to copy the original into the current round."));
    if (!row.original) body.push(this.muted(`#${record.id} · ${record.kind}${record.parentId ? ` from #${record.parentId}` : ""}`));
    body.push(this.muted(`Created ${new Date(record.createdAt).toLocaleTimeString()}`));
    if (record.acceptedAt !== undefined) body.push(this.muted(`Accepted into Pi editor: ${new Date(record.acceptedAt).toLocaleTimeString()}`));
    if (record.sentAt !== undefined) body.push(this.muted(`Pi started send: ${new Date(record.sentAt).toLocaleTimeString()}`));
    return body;
  }
  reference(row: TaskRow): string[] {
    const { record } = row;
    const literal = (text: string) => this.theme.fg("text", sanitizeTerminalText(text));
    const lines = [this.heading("Original prompt"), "", literal(record.input.draft)];
    if (record.input.editingInstruction) lines.push("", this.heading("Initial editing instruction"), "", literal(record.input.editingInstruction));
    if (record.input.revision) {
      lines.push("", this.heading("Revision instruction"), "", literal(record.input.revision.instruction),
        "", this.muted(`Revision${record.parentId ? ` of run #${record.parentId}` : ""}`),
        "", this.heading("Before revision"), "", record.input.revision.previousCandidate
          ? literal(record.input.revision.previousCandidate)
          : this.muted("Before-revision text was not retained in this record."));
    }
    return lines;
  }
  private previewDetails(row: TaskRow, width: number, height: number, header: string[], options: PaneOptions): TaskPane {
    const { record } = row;
    // Split only when the reference retains a useful reading width.
    const wide = width >= 90;
    const leftWidth = wide ? Math.floor((width - 3) * 0.65) : width;
    const rightWidth = wide ? width - leftWidth - 3 : width;
    const fixed = header.slice(0, Math.max(0, height - 2));
    const available = Math.max(0, height - fixed.length - 1);
    const offsets: TaskPane["offsets"] = [];
    const documents: TaskPane["documents"] = [];
    const literal = (text: string) => this.theme.fg("text", sanitizeTerminalText(text));
    const resultTitle = record.kind === "revise" ? "Revised result" : "Result";
    const result = [...header.slice(fixed.length), literal(record.candidate!.text), ...resultNoteLines(record.candidate?.additional, this.theme)];
    const reference = this.reference(row);
    const clip = (body: string[], columns: number, isReference: boolean, x = 0): string[] => {
      const lines = this.wrapped(body.join("\n"), columns);
      const maxOffset = Math.max(0, lines.length - available);
      const offset = Math.min(isReference ? options.referenceScroll : options.scroll, maxOffset);
      const visible = lines.slice(offset, offset + available);
      offsets.push({ reference: isReference, offset });
      documents.push({ reference: isReference, x, y: fixed.length + 1, width: columns, lines: visible, offset, maxOffset });
      return visible;
    };
    const resultHeading = focusHeading(this.theme, leftWidth, resultTitle, !options.original && !options.referenceOnly,
      { status: resultNoteHint(record.candidate?.additional, this.theme) });
    const referenceHeading = focusHeading(this.theme, rightWidth, "Reference", options.original && !options.referenceOnly);
    if (!wide) return { lines: [...fixed, options.original ? referenceHeading : resultHeading,
      ...clip(options.original ? reference : result, width, options.original)], viewport: Math.max(1, available), offsets, documents };
    const left = clip(result, leftWidth, false);
    const right = clip(reference, rightWidth, true, leftWidth + 3);
    return { lines: [...fixed, resultHeading + this.muted(" │ ") + referenceHeading, ...Array.from({ length: available }, (_, i) => {
      const line = left[i] ?? "";
      return line + " ".repeat(Math.max(0, leftWidth - visibleWidth(line))) + this.muted(" │ ") + (right[i] ?? "");
    })], viewport: Math.max(1, available), offsets, documents };
  }
}
