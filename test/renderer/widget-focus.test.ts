import { Input, Text, TuiAltScreen, TuiMainScreen } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { createRecordingTerminal } from "../support/recording-terminal.js";

describe.each(["regular", "fullscreen"] as const)("widget focus lifecycle (%s)", mode => {
  it("routes input to the focused widget, restores it after an overlay, then releases it to the editor", () => {
    const { terminal, input } = createRecordingTerminal({ columns: 100, rows: 40 });
    const tui = mode === "regular" ? new TuiMainScreen(terminal) : new TuiAltScreen(terminal);
    const editor = new Input();
    editor.setValue("draft");
    const widgetKeys: string[] = [];
    const widget = Object.assign(new Text("preview", 0, 0), {
      focused: false,
      handleInput: (data: string) => { widgetKeys.push(data); },
    });
    const overlayKeys: string[] = [];
    const modal = Object.assign(new Text("confirm", 0, 0), {
      focused: false,
      handleInput: (data: string) => { overlayKeys.push(data); },
    });
    tui.addChild(widget);
    tui.addChild(editor);
    tui.setFocus(editor);
    tui.start();
    try {
      tui.setFocus(widget);
      input("a");
      expect(widgetKeys).toEqual(["a"]);
      expect(editor.getValue()).toBe("draft");
      const overlay = tui.showOverlay(modal, { anchor: "center", width: "96%" });
      input("y");
      expect(overlayKeys).toEqual(["y"]);
      expect(widgetKeys).toEqual(["a"]);
      overlay.hide();
      expect(tui.getFocusedComponent()).toBe(widget);
      input("n");
      expect(widgetKeys).toEqual(["a", "n"]);
      tui.setFocus(editor);
      expect(widget.focused).toBe(false);
      expect(editor.focused).toBe(true);
      expect(editor.getValue()).toBe("draft");
    } finally { tui.stop(); }
  });
});
