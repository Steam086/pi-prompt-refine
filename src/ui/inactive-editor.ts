import type { Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, type TUI, type TuiMainScreen } from "@earendil-works/pi-tui";

type FocusAwareTui = TUI & Partial<Pick<TuiMainScreen, "getFocusedComponent">>;

export function muteInactiveEditor(tui: FocusAwareTui, theme: Theme): (() => void) | undefined {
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
    return !active || tui.getFocusedComponent?.() === editor ? lines
      : lines.map(line => theme.fg("muted", stripTerminalSequences(line)));
  };
  if (!Reflect.defineProperty(editor, "render", { configurable: true, writable: true, ...descriptor, value: render })) return;
  return () => {
    active = false;
    if (editor.render !== render) return;
    if (descriptor) Reflect.defineProperty(editor, "render", descriptor);
    else Reflect.deleteProperty(editor, "render");
  };
}
