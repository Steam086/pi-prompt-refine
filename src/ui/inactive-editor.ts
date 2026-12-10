import type { Theme } from "@earendil-works/pi-coding-agent";
import { t } from "../i18n/index.js";
import { stripTerminalSequences, type TUI, type TuiMainScreen } from "@earendil-works/pi-tui";

type FocusAwareTui = TUI & Partial<Pick<TuiMainScreen, "getFocusedComponent">>;

export function muteInactiveEditor(tui: FocusAwareTui, theme: Theme, showReturnHint?: () => boolean): (() => void) | undefined {
  const editor = tui.getFocusedComponent?.();
  if (!editor || !("getText" in editor) || typeof editor.getText !== "function" ||
      !("setText" in editor) || typeof editor.setText !== "function") return;

  // Pi still draws a reverse-video cursor on an unfocused editor. Restyle its
  // output without replacing the host editor or disturbing its editing state.
  const original = editor.render;
  const descriptor = Object.getOwnPropertyDescriptor(editor, "render");
  if (descriptor && !("value" in descriptor)) return;
  let active = true;
  const render = (width: number) => {
    const lines = original.call(editor, width);
    if (!active || tui.getFocusedComponent?.() === editor) return lines;
    return lines.map((line, index) => {
      const plain = stripTerminalSequences(line);
      if (!/^─+$/.test(plain)) return theme.fg("muted", plain);
      const hint = t(" Esc to return ");
      if (index !== 0 || plain.length < hint.length + 2 || !showReturnHint?.()) return theme.fg("borderMuted", plain);
      return theme.fg("borderMuted", plain.slice(0, -hint.length - 1)) + theme.fg("muted", hint) + theme.fg("borderMuted", "─");
    });
  };
  if (!Reflect.defineProperty(editor, "render", { configurable: true, writable: true, ...descriptor, value: render })) return;
  return () => {
    active = false;
    if (editor.render !== render) return;
    if (descriptor) Reflect.defineProperty(editor, "render", descriptor);
    else Reflect.deleteProperty(editor, "render");
  };
}
