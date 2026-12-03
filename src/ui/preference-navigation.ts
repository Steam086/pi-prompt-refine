import { truncateToWidth, visibleWidth, type TuiMouseEvent } from "@earendil-works/pi-tui";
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

const tabLabels = (primary: string) => [` ${primary} `, " Defaults "];
export const preferenceTabWidth = (primary: string) => visibleWidth(tabLabels(primary).join("  "));

export function preferenceHeading(layout: PanelLayout, theme: Theme, title: string, primary: string, defaults: boolean,
  clicks: PreferenceClicks, switchView: () => void): string {
  const labels = tabLabels(primary);
  const tabWidth = preferenceTabWidth(primary);
  const { innerWidth: width } = layout;
  if (!layout.headerHeight || width < tabWidth) return defaults ? theme.fg("text", theme.bold("Defaults")) : title;
  const active = Number(defaults);
  const x = layout.inset + width - tabWidth;
  clicks.add(x + (defaults ? 0 : labels[0]!.length + 2), layout.topSeparatorHeight, labels[1 - active]!.length, switchView);
  const tabs = labels.map((label, i) => i === active
    ? theme.bg("selectedBg", theme.fg("text", theme.bold(label))) : theme.fg("muted", label)).join("  ");
  const left = truncateToWidth(title, Math.max(0, width - tabWidth - 2), "…");
  return left + " ".repeat(width - tabWidth - visibleWidth(left)) + tabs;
}
