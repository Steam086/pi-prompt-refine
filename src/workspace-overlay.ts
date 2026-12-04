import { truncateToWidth, visibleWidth, type OverlayOptions } from "@earendil-works/pi-tui";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { panelGeometry } from "./panel-layout.js";

const HEIGHT_PERCENT = 75;
const WIDTH_PERCENT = 96;
const PI_DOCK_AND_TRANSCRIPT_ROWS = 7; // Widget spacer, editor, footer, and one transcript row.

export type PanelPlacement = "overlay" | "compact-overlay" | "dock";

/** One native modal, not a replacement terminal or a stack of child overlays. */
export const REFINE_OVERLAY_OPTIONS = {
  anchor: "center", width: `${WIDTH_PERCENT}%`, maxHeight: `${HEIGHT_PERCENT}%`, margin: 0,
} satisfies OverlayOptions;

export function workspaceOverlayWidth(columns: number, placement?: PanelPlacement): number {
  const max = Math.max(1, Math.floor(columns * WIDTH_PERCENT / 100));
  return placement === "compact-overlay" ? Math.min(max, 96, Math.max(72, Math.floor(columns * .8))) : max;
}

export function workspaceHeight(rows: number, placement: PanelPlacement = "overlay"): number {
  if (placement === "dock") return Math.max(1, Math.min(Math.floor(rows * .6), rows - PI_DOCK_AND_TRANSCRIPT_ROWS));
  // Pi's maxHeight only clips. Budget content and borders before rendering.
  // Match Pi's percentage rounding and minimum of one cell.
  const max = Math.max(1, Math.min(48, Math.floor((rows * HEIGHT_PERCENT) / 100)));
  return placement === "compact-overlay" ? Math.min(max, 28, Math.max(16, Math.floor(rows * 2 / 3))) : max;
}

export function quickPanelHeight(rows: number): number {
  return Math.max(1, Math.min(16, Math.floor(rows * .45), rows - PI_DOCK_AND_TRANSCRIPT_ROWS));
}

export function workspaceViewport(width: number, rows: number, placement?: PanelPlacement, heightLimit?: number) {
  const height = Math.min(workspaceHeight(rows, placement), heightLimit ?? Infinity);
  // Tiny terminals spend every cell on the active content, not decoration.
  const framed = width >= (placement === "dock" ? 48 : 8) && height >= 6;
  return { height, framed, width: Math.max(1, width - (framed ? 2 : 0)),
    rows: Math.max(1, height - (framed ? 2 : 0)) };
}

export function quickDraftHeight(width: number, rows: number, placement: PanelPlacement, warning = false): number {
  const cap = quickPanelHeight(rows);
  const { framed } = workspaceViewport(width, rows, placement, cap);
  return Math.min(cap, 7 + (framed ? 2 : 0) + Number(warning));
}

/** Shared inner geometry for a panel at the current terminal size. */
export function workspaceLayout(width: number, rows: number, placement?: PanelPlacement, heightLimit?: number) {
  const viewport = workspaceViewport(width, rows, placement, heightLimit);
  const compact = heightLimit !== undefined;
  const horizontalPadding = viewport.width >= (compact ? 16 : 40) ? 2 : viewport.width >= 16 ? 1 : 0;
  return panelGeometry(viewport.width, viewport.rows, { maxWidth: 160, centered: true, topSeparator: false, horizontalPadding, compact });
}

export function workspaceFrame(width: number, rows: number, content: string[], theme: Theme,
  placement?: PanelPlacement, focused = false, heightLimit?: number,
  { blankSides = false, border = (text) => theme.fg(focused ? "borderAccent" : "borderMuted", text) }:
    { blankSides?: boolean; border?: (text: string) => string } = {}): string[] {
  const viewport = workspaceViewport(width, rows, placement, heightLimit);
  const fit = (line: string) => {
    const fitted = truncateToWidth(line, viewport.width, "");
    return fitted + "\x1b[0m" + " ".repeat(Math.max(0, viewport.width - visibleWidth(fitted)));
  };
  const body = Array.from({ length: viewport.rows }, (_, index) => fit(content[index] ?? ""));
  if (!viewport.framed) return body;
  const edge = blankSides ? " " : border("│");
  return [border(`╭${"─".repeat(width - 2)}╮`), ...body.map((line) => edge + line + edge),
    border(`╰${"─".repeat(width - 2)}╯`)];
}
