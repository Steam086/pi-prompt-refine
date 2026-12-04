import { Input, Text, TuiAltScreen, TuiMainScreen } from "@earendil-works/pi-tui";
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
    const ready = record(1);
    ready.candidate!.text = "First line\n".repeat(40) + "Last line";
    const pending = { ...ready, status: "generating" as const, candidate: undefined };
    let target: typeof ready = pending;
    const keys: string[] = [];
    const component = {
      focused: false,
      render: (width: number) => reader.render(width, terminal.rows, target, undefined, false, 0, getThemeByName("dark")!, "overlay"),
      handleInput: (key: string) => { keys.push(key); },
      invalidate() {},
    };
    tui.start();
    const overlay = tui.showOverlay(component, REFINE_OVERLAY_OPTIONS);
    try {
      for (const [columns, rows, footerText, run, height] of [
        [100, 40, "footer", pending, 16], [100, 40, "widget\nfooter\nextra", ready, 16], [60, 20, "footer", ready, 9],
      ] as const) {
        target = run;
        Object.assign(terminal, { columns, rows }); footer.setText(footerText); tui.requestRender(); tui.renderNow();
        const bounds = overlay.getBounds()!;
        expect(bounds.height).toBe(height);
        expect(bounds.row).toBe(Math.floor((rows - height) / 2));
        expect(overlay.isFocused()).toBe(true);
        input("a");
        expect(editor.getValue()).toBe("host draft");
      }
      expect(keys).toEqual(["a", "a", "a"]);
      overlay.hide(); tui.renderNow();
      expect(editor.focused).toBe(true);
    } finally { tui.stop(); }
  });
});
