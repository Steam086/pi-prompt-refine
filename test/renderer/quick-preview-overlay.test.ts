import { Input, stripTerminalSequences, Text, TuiAltScreen, TuiMainScreen } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { QuickReader } from "../../src/quick-preview.js";
import { REFINE_OVERLAY_OPTIONS } from "../../src/workspace-overlay.js";
import { createRecordingTerminal } from "../support/recording-terminal.js";
import { getThemeByName } from "../support/pi-theme.js";
import { record } from "../support/task-panel.js";

describe.each(["regular", "fullscreen"] as const)("centered quick reader fallback (%s)", mode => {
  it("composites one focused overlay independently of host editor and footer height", () => {
    const { terminal, input } = createRecordingTerminal({ columns: 100, rows: 40 });
    const tui = mode === "regular" ? new TuiMainScreen(terminal) : new TuiAltScreen(terminal);
    const editor = new Input(); editor.setValue("host draft");
    const footer = new Text("footer", 0, 0);
    tui.addChild(new Text("conversation\n".repeat(45), 0, 0));
    tui.addChild(editor); tui.addChild(footer); tui.setFocus(editor);
    const reader = new QuickReader();
    const keys: string[] = [];
    const component = {
      focused: false,
      render: (width: number) => reader.render(width, terminal.rows, record(1), undefined, false, 0, getThemeByName("dark")!),
      handleInput: (key: string) => { keys.push(key); },
      invalidate() {},
    };
    tui.start();
    const overlay = tui.showOverlay(component, REFINE_OVERLAY_OPTIONS);
    try {
      for (const [columns, rows, footerText] of [[100, 40, "footer"], [100, 40, "widget\nfooter\nextra"], [60, 20, "footer"]] as const) {
        Object.assign(terminal, { columns, rows }); footer.setText(footerText); tui.requestRender(); tui.renderNow();
        const bounds = overlay.getBounds()!;
        expect(bounds.row).toBe(Math.floor((rows - bounds.height) / 2));
        expect(overlay.isFocused()).toBe(true);
        input("a");
        expect(editor.getValue()).toBe("host draft");
      }
      expect(keys).toEqual(["a", "a", "a"]);
      overlay.hide(); tui.renderNow();
      expect(editor.focused).toBe(true);
    } finally { tui.stop(); }
  });

  it("grows a short expanded result only when needed and keeps the frame through scrolling and run switches", () => {
    const { terminal } = createRecordingTerminal({ columns: 100, rows: 40 });
    const tui = mode === "regular" ? new TuiMainScreen(terminal) : new TuiAltScreen(terminal);
    const theme = getThemeByName(mode === "regular" ? "dark" : "light")!;
    const reader = new QuickReader();
    const short = record(1), long = record(2);
    short.candidate!.text = "Short result";
    long.candidate!.text = "Long result\n" + "More text\n".repeat(42) + "End of result";
    let target = short;
    const render = (width: number) => reader.render(width, terminal.rows, target, { current: target.id, total: 2 },
      false, 0, theme, "overlay");
    tui.addChild(new Text("Conversation\n".repeat(50), 0, 0));
    tui.start();
    const overlay = tui.showOverlay({ render, invalidate() {} }, REFINE_OVERLAY_OPTIONS);
    const frame = () => {
      tui.renderNow();
      return overlay.getBounds()!;
    };
    try {
      const compact = frame();
      reader.expanded = true;
      expect(frame().height).toBe(compact.height + 1);
      target = long;
      const expanded = frame();
      expect(expanded.height).toBeGreaterThan(compact.height + 1);
      reader.scroll("end");
      expect(frame()).toEqual(expanded);
      const lines = tui.mode === "fullscreen" ? tui.getScreenLines() : tui.captureRenderState().previousLines;
      expect(stripTerminalSequences(lines.join("\n"))).toContain("End of result");
      target = short;
      expect(frame()).toEqual(expanded);
    } finally { overlay.hide(); tui.stop(); }
  });
});
