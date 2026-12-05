import { CURSOR_MARKER, Editor, isKeyRelease, matchesKey, renderFakeCursor, truncateToWidth, type EditorTheme, type TUI } from "@earendil-works/pi-tui";

import type { Theme } from "@earendil-works/pi-coding-agent";

export function makePromptInput(tui: TUI, theme: Theme): PromptInput {
  return new PromptInput(tui, {
    borderColor: (text) => theme.fg("borderMuted", text),
    selectList: {
      selectedPrefix: (text) => theme.fg("accent", text), selectedText: (text) => theme.fg("accent", text),
      description: (text) => theme.fg("muted", text), scrollInfo: (text) => theme.fg("muted", text),
      noMatch: (text) => theme.fg("warning", text),
    },
  });
}

const [cursorStart, cursorEnd] = renderFakeCursor("\0").split("\0") as [string, string];

export function withoutFakeCursor(line: string): string {
  return line.replaceAll(cursorStart, "").replaceAll(cursorEnd, "");
}

/** Adapt Pi's editor (which budgets 30% of terminal rows) to our shared viewport.
 * The scoped terminal facade never changes the real terminal's dimensions.
 * Keep this compatibility adapter covered when upgrading pi-tui.
 */
export class PromptInput {
  readonly editor: Editor;
  private height = 1;

  constructor(tui: TUI, theme: EditorTheme) {
    const terminal = new Proxy(tui.terminal, {
      get: (target, key) => key === "rows" ? Math.ceil(this.height / 0.3) : Reflect.get(target, key),
    });
    const scoped = new Proxy(tui, {
      get: (target, key) => {
        if (key === "terminal") return terminal;
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    this.editor = new Editor(scoped, theme, { paddingX: 0 });
    this.editor.disableSubmit = true;
  }

  handleInput(data: string): void {
    if (isKeyRelease(data)) return;
    if (matchesKey(data, "enter")) this.editor.insertTextAtCursor("\n");
    else this.editor.handleInput(data);
  }

  render(width: number, height: number): string[] {
    this.height = Math.max(1, height);
    // Editor owns wrapping, paste expansion, scrolling, undo and IME cursor placement.
    // Pi reserves one column for its cursor. Give its wrapper at least two more
    // for a wide grapheme; tiny viewports retain a cursor without recursive wrap.
    const lines = this.editor.render(Math.max(3, width)).slice(1, -1).map((rendered) => {
      const line = this.editor.focused ? rendered : withoutFakeCursor(rendered);
      if (width >= 3) return line;
      return line.includes(CURSOR_MARKER) ? CURSOR_MARKER + renderFakeCursor(" ") : truncateToWidth(line, width, "");
    });
    // Pi enforces a five-line minimum; tiny viewports must still show the cursor.
    const cursor = lines.findIndex((line) => line.includes(CURSOR_MARKER));
    const start = Math.max(0, cursor - this.height + 1);
    return lines.slice(start, start + this.height);
  }
}
