import { KeybindingsManager, TUI_KEYBINDINGS, type TUI } from "@earendil-works/pi-tui";
import { vi } from "vitest";
import type { RefineRecord } from "../../src/history.js";
import { PreviewPanel, type PreviewOptions } from "../../src/preview.js";
import { workspaceHeight, workspaceLayout, workspaceViewport } from "../../src/workspace-overlay.js";
import { RefineWorkspace, type SettingsResult } from "../../src/workspace.js";
import type { SettingsOptimizer } from "../../src/ui/settings-page.js";
import { getThemeByName } from "./pi-theme.js";

// Outer bounds and body offsets include the single shell, unlike child geometry.
export const panelLayout = (width: number, rows: number) => ({ ...workspaceLayout(width, rows), height: workspaceHeight(rows),
  topSeparatorHeight: workspaceViewport(width, rows).framed ? 1 : 0 });

export { frameHints as footer } from "./panel-chrome.js";

export const options: PreviewOptions = {
  state: { phase: "ready", requestId: 1, pendingSend: false },
  candidateText: Array.from({ length: 80 }, (_, i) => `Result ${i}`).join("\n"),
  draft: "Original draft", contextLabel: "Draft only", elapsedSeconds: 0, openHint: "ctrl+\\", canRestore: false,
};

export function create(rows = 40, themeName = "dark", optimizer = false, inputText = "", prompts = false) {
  const terminal = { rows, columns: 80 };
  const tui = { terminal, requestRender: vi.fn() } as unknown as TUI;
  const theme = getThemeByName(themeName)!;
  const panel = new PreviewPanel(options, theme, () => terminal.rows, () => tui.requestRender());
  const history = vi.fn((): RefineRecord[] => []);
  const actions = {
    inputDraft: { text: inputText, save: vi.fn() },
    history,
    ...(prompts ? {
      tasks: { records: history, appliedId: () => undefined, activate: () => false, run: vi.fn(), stop: vi.fn() },
      historyStorage: () => ({ state: "no-session-file" as const, savedIds: [], memoryOnlyIds: [], omittedIds: [] }),
    } : {}),
    context: () => ({ instructions: "always" as const, tree: true, skills: false }), contextEnabled: () => true,
    ...(optimizer ? {
      optimizer: (): SettingsOptimizer => ({
        model: "provider/long-model-identifier-with-extra-details", thinking: "high", thinkingEnabled: true,
        thinkingDetail: "Extension setting. Changes save immediately.",
      }),
      chooseModel: vi.fn(), editSystemPrompt: vi.fn(), cycleThinking: vi.fn(async (): Promise<SettingsResult> => ({ message: "Thinking level saved", persisted: true })),
    } : {}),
    saveContext: vi.fn(async (): Promise<SettingsResult> => ({ message: "Context saved", persisted: true })),
    submit: vi.fn((_text: string): string | undefined => undefined),
    revision: vi.fn((): { key: string; submit(text: string): string | undefined } | undefined => undefined),
  };
  const keys = new KeybindingsManager({
    ...TUI_KEYBINDINGS,
    "app.thinking.cycle": { defaultKeys: "shift+tab", description: "Cycle thinking level" },
  });
  const workspace = new RefineWorkspace(panel, tui, theme, keys, actions);
  workspace.focused = true;
  return { workspace, panel, terminal, actions, theme };
}

export const textOf = (lines: string[]) => lines.join("\n");
