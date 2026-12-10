import type { Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth } from "@earendil-works/pi-tui";
import type { HistoryStorageStatus } from "../history-store.js";
import { fittingHints, panelHeader, type PanelLayout } from "../panel-layout.js";
import { fittingKeyHints, keyHelpSections, type KeyHint } from "../key-hints.js";
import { READING_WIDTH, sanitizeTerminalText } from "../presentation.js";
import { truncatedOutputHint } from "../usage.js";
import { pending, type TaskContent, type TaskRow } from "./task-content.js";
import { t } from "../i18n/index.js";

interface TaskDocumentOptions {
  row?: TaskRow;
  shortcutHelp?: readonly string[];
  storage?: () => HistoryStorageStatus;
  notice: string;
  noticeColor: "muted" | "warning" | "error";
  inspecting: boolean;
  reading: boolean;
  retainedEarlier: boolean;
  earlier: boolean;
  editorDraft?: "selected" | "available";
  audit: boolean;
  compareId?: number;
  inline: boolean;
  preferences: boolean;
  sessionPreferences?: boolean;
  revise: boolean;
  deleteRecords: boolean;
  expansion?: KeyHint;
}

export type TaskDocument = { kind: "help" | "storage"; scroll: number }
  | { kind: "usage" | "reference"; row: TaskRow; scroll: number };

/** Read-only documents keep their own scroll anchor. */
export function renderTaskDocument(
  layout: PanelLayout, page: TaskDocument,
  options: TaskDocumentOptions, theme: Theme, content: TaskContent,
): { lines: string[]; scroll: number; viewport: number } {
  const width = Math.min(layout.innerWidth, READING_WIDTH);
  const body: string[] = [];
  let help: string[] = [];
  let title = t("Available actions");
  if (page.kind === "usage" || page.kind === "reference") {
    const { row } = page;
    const { record } = row;
    const label = row.original ? t("Original") : `#${record.id}`;
    title = t("{kind} · {label}", { kind: page.kind === "usage" ? t("Usage") : t("Reference"), label });
    if (page.kind === "reference") body.push(...content.reference(row));
    else {
      body.push(content.muted(t("{model} · Thinking {level}", { model: `${record.input.model.provider}/${record.input.model.id}`, level: record.input.thinkingLevel ?? t("default") })));
      if (options.audit) body.push(content.muted(t("p Submitted preferences · read-only")));
      body.push(...content.usageDetails(row, width));
    }
  } else if (page.kind === "storage") {
    title = t("History storage");
    const status = options.storage!();
    const labels: Record<HistoryStorageStatus["state"], string> = {
      disabled: t("Disabled by historyPersistence=false"), "no-session-file": t("No session file · memory only"),
      unavailable: t("History writer not initialized · reload to enable saving"), empty: status.memoryOnlyIds.length ? t("Enabled · no saved snapshot yet") : t("Enabled · no savable records yet"),
      saving: t("Saving…"), saved: t("Saved"),
      "load-error": t("Load failed · existing file kept · saving paused until reload"),
      "save-error": t("Save failed · saving paused until reload"), cleared: t("Cleared · saving paused until reload"),
      "clear-error": t("Could not clear file · saving paused until reload"),
    };
    const failed = status.state.endsWith("error");
    const warning = status.state === "unavailable";
    const label = theme.fg(failed ? "error" : warning ? "warning" : "muted", labels[status.state]);
    const counts = [
      status.memoryOnlyIds.length ? theme.fg("warning", `${status.memoryOnlyIds.length} memory-only / pending`) : "",
      status.omittedIds.length ? theme.fg("warning", `${status.omittedIds.length} capacity omissions`) : "",
    ].filter(Boolean);
    const separator = theme.fg("muted", " · ");
    const summary = status.state === "saving" || status.state === "saved"
      ? fittingHints([truncateToWidth(label, width, "…"), ...counts], width, separator)
      : [label, ...counts].join(separator);
    body.push(summary,
      "", content.heading("File"), theme.fg("text", sanitizeTerminalText(status.path ?? "Not available")),
      "", content.heading("Confirmed saved runs"), content.muted(status.savedIds.map((id) => `#${id}`).join(", ") || "None"),
      "", content.heading("Memory-only / pending runs"), theme.fg(status.memoryOnlyIds.length ? "warning" : "muted", status.memoryOnlyIds.map((id) => `#${id}`).join(", ") || "None"),
      "", content.heading("Capacity omissions"), theme.fg(status.omittedIds.length ? "warning" : "muted", status.omittedIds.map((id) => `#${id}`).join(", ") || "None"),
      "", content.muted("Memory-only includes changes to previously saved runs whose latest state is not saved yet. Unsent drafts are not saved. Limit: 100 runs / 2 MiB. Minimal prompts/results only; full background is not saved."));
  } else {
    const row = options.row;
    if (options.notice) body.push(content.heading(t("Feedback")), theme.fg(options.noticeColor, sanitizeTerminalText(options.notice)), "");
    if (row) {
      body.push(content.heading(row.original ? t("Original prompt") : `#${row.record.id} · ${row.record.input.model.id}`));
      if (row.record.error) body.push(theme.fg("error", sanitizeTerminalText(t("Error: {error}", { error: row.record.error }))));
      if (row.record.error === "truncated") body.push(theme.fg("warning", truncatedOutputHint(row.record.usage)));
    }
    if (row || options.editorDraft === "selected") body.push(content.muted(t("Focus: {focus}", { focus: options.inspecting || options.reading ? t("Reading · ↑↓ scroll") : t("List · ↑↓ select") })), "");
    const hints: KeyHint[] = [["Esc", options.inspecting || options.retainedEarlier ? t("Back") : options.editorDraft ? t("Back to draft") : t("Close workspace")], ["?", t("Available actions and full feedback")]];
    const expansion = options.expansion;
    if (expansion) hints.push(expansion);
    const inline = options.inline;
    if (!options.inspecting) {
      if (row) hints.push(["Enter", row.original && row.record.status === "unsent" && !row.record.input.contextUnavailable && !options.retainedEarlier ? t("Optimize from original focus") : t("Inspect")], ...(!options.retainedEarlier ? [["Tab", inline ? t("List / Preferences") : options.reading ? t("Select") : t("Read")] as KeyHint] : []));
      if (options.earlier) hints.push(["Enter", t("Expand or collapse Earlier")]);
      if (options.editorDraft === "selected") hints.push(["Enter", t("Continue draft")], ["Tab", options.reading ? t("Select") : t("Read original")]);
      hints.push(["n", t("New")]);
    }
    if (inline) hints.push(["Tab / Shift+Tab", t("Enter preferences; return to tasks without changing selections")], ["Space", t("Toggle at Preferences focus; saved immediately")], ["Enter", t("Optimize this Unsent at Preferences focus; search/read never submit")], ["o", t("Read original or full preference at its focus")], ["/", t("Search at Preferences focus")]);
    if (options.preferences) hints.push(["p", inline ? t("More preferences; l manages the library") : t("Preferences for this original or its next run")]);
    if (options.sessionPreferences) hints.push(["P", t("Session preferences for new prompts")]);
    if (row) {
      hints.push(["i", row.record.input.contextUnavailable ? "Copy to current" : "Edit original"]);
      if (row.record.status !== "unsent") hints.push(["u", "Usage and submitted preferences"]);
      if (!row.record.input.contextUnavailable) hints.push(["m", "Run model"]);
      if (!row.original && pending(row.record)) hints.push(["x", "Stop"]);
      if (!row.original && row.record.candidate) {
        hints.push(["a", "Accept into Pi editor"]);
        if (!row.record.input.contextUnavailable && options.revise) hints.push(["f", "Revise"]);
        if (options.inspecting) {
          hints.push(["e", t("Edit result")], ["o", t("Switch result/reference")]);
          if (row.records.some((record) => record.id !== row.record.id && record.candidate)) hints.push(["c", options.compareId === undefined ? t("Compare") : t("Next comparison")]);
          if (options.compareId !== undefined) hints.push(["Tab", t("Switch compared result")], ["v", t("Read and copy the selected result in one pane")]);
        }
      }
      if (options.deleteRecords) hints.push(["d", t("Delete")]);
    }
    body.push(content.muted(t("Prompts shows the current round and Earlier records.")), "");
    if (!options.inspecting && !options.retainedEarlier) hints.push(["← / →", t("Switch Prompts and Settings")]);
    if (options.storage) hints.push(["b", t("History storage status and file location")]);
    help = [...keyHelpSections([{ title: t("Shortcuts"), hints }], width, theme),
      ...content.wrapped(["", content.muted(t("Read-only help. Return with Esc before using these actions.")),
        ...(options.shortcutHelp?.length ? ["", ...options.shortcutHelp.map(line => content.muted(line))] : []),
      ].join("\n"), width)];
  }
  const lines = [...content.wrapped(body.join("\n"), width), ...help];
  const footer = fittingKeyHints([["Esc", t("Back")], ["↑↓", t("Scroll")],
    ...(page.kind === "usage" && options.audit ? [["p", t("Submitted preferences")] as const] : [])], layout.innerWidth, theme);
  const heading = content.heading(title);
  const last = lines.length;
  const statusWidth = `${last}–${last} / ${last} lines`.length;
  const format = (start: number, end: number) => content.muted(`${start}–${end} / ${last} lines`.padEnd(statusWidth));
  const viewport = panelHeader(layout, [heading, format(last, last)], [], footer).layout.bodyHeight;
  const scroll = Math.min(page.scroll, Math.max(0, lines.length - viewport));
  const chrome = panelHeader(layout, [heading, format(Math.min(last, scroll + 1), Math.min(last, scroll + viewport))], [], footer);
  return { lines: chrome.render(lines.slice(scroll, scroll + viewport), (text) => theme.fg("borderMuted", text)), scroll, viewport };
}
