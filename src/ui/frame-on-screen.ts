import { stripVTControlCharacters } from "node:util";
import type { TUI, TuiAltScreen, TuiMainScreen } from "@earendil-works/pi-tui";

export function frameOnScreen(tui: TUI, lines: readonly string[]): boolean {
  const host = tui as TUI & Partial<Pick<TuiAltScreen, "getScreenLines"> & Pick<TuiMainScreen, "captureRenderState">>;
  const state = host.captureRenderState?.();
  const screen = state ? state.previousLines.slice(state.previousViewportTop, state.previousViewportTop + tui.terminal.rows)
    : host.getScreenLines?.();
  if (!screen) return true;
  const plain = (line: string) => stripVTControlCharacters(line).trimEnd().normalize("NFKD");
  const expected = lines.map(plain);
  const visible = screen.map(plain);
  return visible.some((line, start) => line === expected[0] && expected.every((text, i) => visible[start + i] === text));
}
