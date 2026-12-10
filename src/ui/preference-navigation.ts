import { truncateToWidth, visibleWidth, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { t } from "../i18n/index.js";
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { PanelLayout } from "../panel-layout.js";

export class PreferenceClicks {
  private regions: { x: number; y: number; width: number; action: () => void }[] = [];

  clear(): void { this.regions = []; }
  add(x: number, y: number, width: number, action: () => void): void { this.regions.push({ x, y, width, action }); }

  handle(event: TuiMouseEvent) {
    if (event.button !== "left" || event.shift || event.alt || event.ctrl || (event.type !== "press" && event.type !== "click")) return;
    const hit = this.regions.find(({ x, y, width }) => event.y === y && event.x >= x && event.x < x + width);
    if (!hit) return;
    if (event.type === "press") return { handled: true, render: false };
    this.clear();
    hit.action();
    return { handled: true, render: true };
  }
}

const PANE_GAP = " │ ";

export function preferencePanes(width: number, height: number, quick: boolean, theme: Theme) {
  const split = height >= (quick ? 4 : 5) && width >= (quick ? 64 : 76);
  const listCap = quick ? 80 : 100;
  const splitCap = quick ? 100 : 132;
  const content = Math.min(width, split ? splitCap : listCap);
  const leftWidth = split ? Math.floor(content * (quick ? 0.55 : 0.43)) : content;
  const rightOffset = leftWidth + visibleWidth(PANE_GAP);
  const rightWidth = split ? Math.min(90, content - rightOffset) : 0;
  return { leftWidth, rightWidth, rightOffset, join: (left: readonly string[], right: readonly string[]) => {
    if (!split) return left;
    const divider = theme.fg("borderMuted", PANE_GAP);
    return Array.from({ length: height }, (_, index) => {
      const line = left[index] ?? "";
      return line + " ".repeat(Math.max(0, leftWidth - visibleWidth(line))) + divider + (right[index] ?? "");
    });
  } };
}

const tabLabels = (primary: string) => [` ${primary} `, " Defaults "];
export const preferenceTabWidth = (primary: string) => visibleWidth(tabLabels(primary).join("  "));

export function preferenceHeading(layout: PanelLayout, theme: Theme, title: string, primary: string, defaults: boolean,
  clicks: PreferenceClicks, switchView: () => void, align: "start" | "end" = "end"): string {
  const labels = tabLabels(primary);
  const tabWidth = preferenceTabWidth(primary);
  const { innerWidth: width } = layout;
  if (!layout.headerHeight || width < tabWidth + (align === "start" ? visibleWidth(title) + 1 : 0)) {
    return align === "end" ? defaults ? theme.fg("text", theme.bold(t("Defaults"))) : title
      : title + theme.fg("text", defaults ? " Defaults" : ` ${primary}`);
  }
  const active = Number(defaults);
  const x = layout.inset + (align === "start" ? visibleWidth(title) : width - tabWidth);
  clicks.add(x + (defaults ? 0 : labels[0]!.length + 2), layout.topSeparatorHeight, labels[1 - active]!.length, switchView);
  const tabs = labels.map((label, i) => i === active
    ? theme.bg("selectedBg", theme.fg("text", theme.bold(label))) : theme.fg("muted", label)).join("  ");
  if (align === "start") return title + tabs;
  const left = truncateToWidth(title, Math.max(0, width - tabWidth - 2), "…");
  return left + " ".repeat(width - tabWidth - visibleWidth(left)) + tabs;
}
