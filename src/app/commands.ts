import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem } from "@earendil-works/pi-tui";
import { quickTarget } from "../quick-preview.js";
import type { ShortcutAction } from "../config.js";
import type { RefineController } from "../controller.js";
import type { TaskPanelPosition } from "../task-panel.js";
import type { createWorkspaceHost } from "./workspace-host.js";
import type { createRequestFlows } from "./request-flows.js";
import type { createModelSelection } from "./model-selection.js";
import type { createEditorActions } from "./editor-actions.js";
import type { Notify } from "./contracts.js";

interface CommandDependencies {
  controller: Pick<RefineController,
    "cancelAndDismiss" | "getRoundId" | "getTaskDisplayRecords">;
  taskPositions: Map<string, TaskPanelPosition>;
  useContext(ctx: ExtensionContext): void;
  host: Pick<ReturnType<typeof createWorkspaceHost>, "showPreview" | "isInteracting">;
  requests: Pick<ReturnType<typeof createRequestFlows>, "triggerOptimize">;
  models: Pick<ReturnType<typeof createModelSelection>, "selectModel" | "cycleModel">;
  editor: Pick<ReturnType<typeof createEditorActions>, "restoreDraft">;
  rpcCommand(args: string, ctx: ExtensionContext): Promise<void>;
  clearHistory(ctx: ExtensionContext): Promise<void>;
  notify: Notify;
}

export function createCommands({ controller, taskPositions, useContext, host, requests,
  models, editor, rpcCommand, clearHistory, notify }: CommandDependencies) {
  const { showPreview, isInteracting } = host;
  const { triggerOptimize } = requests;
  const { selectModel, cycleModel } = models;
  const { restoreDraft } = editor;
  const remembered = new Map<number, number>();
  const actions: Record<ShortcutAction, (ctx: ExtensionContext) => void | Promise<void>> = {
    optimize: (ctx) => {
      if (ctx.mode !== "tui") { triggerOptimize(ctx); return; }
      if (isInteracting()) return;
      useContext(ctx);
      const draft = ctx.ui.getEditorText();
      const position = taskPositions.get(ctx.sessionManager.getSessionId());
      const records = controller.getTaskDisplayRecords();
      const tasks = new Set(records.map(record => record.taskId));
      for (const task of remembered.keys()) if (!tasks.has(task)) remembered.delete(task);
      let id = quickTarget(records, controller.getRoundId(), draft, position?.selectedId, remembered, position?.selectedTaskId)?.id;
      if (id === undefined) {
        if (!draft.trim()) return showPreview(ctx, undefined, false, { kind: "empty" });
        const result = triggerOptimize(ctx, false, draft, true, "shortcut");
        if (result?.kind !== "captured" && result?.kind !== "started") return;
        id = result.recordId;
      }
      return showPreview(ctx, undefined, false, { kind: "task", id, remembered });
    },
    view: (ctx) => showPreview(ctx, undefined, true),
    dismiss: (ctx) => {
      useContext(ctx);
      controller.cancelAndDismiss();
      notify(ctx, "Refinement cancelled. Editor unchanged.", "info");
    },
    selectModel: (ctx) => selectModel(ctx),
    cycleModel: (ctx) => cycleModel(ctx),
    restore: (ctx) => restoreDraft(ctx),
  };

  const subcommands: Record<string, { description: string; run(ctx: ExtensionContext): void | Promise<void> }> = {
    optimize: { description: "Refine the editor or supplied text", run: (ctx) => { triggerOptimize(ctx, true); } },
    view: { description: "Review the current result", run: actions.view },
    settings: { description: "Open Refine settings", run: (ctx) => showPreview(ctx, "settings") },
    model: { description: "Choose the optimizer model", run: actions.selectModel },
    cycle: { description: "Cycle optimizer models", run: actions.cycleModel },
    history: { description: "Browse run history", run: (ctx) => showPreview(ctx, "usage") },
    "history clear": { description: "Clear saved Refine history", run: clearHistory },
    usage: { description: "Review usage and run history", run: (ctx) => showPreview(ctx, "usage") },
    cancel: { description: "Cancel the current refinement", run: actions.dismiss },
    dismiss: { description: "Cancel the current refinement", run: actions.dismiss },
    restore: { description: "Restore the draft before acceptance", run: actions.restore },
  };

  function getArgumentCompletions(prefix: string): AutocompleteItem[] | null {
    const query = prefix.trimStart().toLowerCase();
    const matches = Object.entries(subcommands).filter(([value]) => value.startsWith(query))
      .map(([value, { description }]) => ({ value, label: value, description }));
    return matches.length ? matches : null;
  }

  async function command(args: string, ctx: ExtensionContext): Promise<void> {
    if (ctx.mode === "rpc") return rpcCommand(args, ctx);
    const text = args.trim();
    const action = text.toLowerCase();
    if (!action) return showPreview(ctx);
    if (Object.hasOwn(subcommands, action)) return subcommands[action]!.run(ctx);

    // Only exact subcommands are reserved. Preserve prompt case and
    // internal whitespace; `optimize <text>` disambiguates reserved words.
    const explicitDraft = /^optimize\s+([\s\S]+)$/i.exec(text)?.[1];
    triggerOptimize(ctx, true, explicitDraft ?? text);
  }
  function draftPreferences(ctx: ExtensionContext): void | Promise<void> {
    if (ctx.mode !== "tui" || isInteracting()) return;
    useContext(ctx);
    const draft = ctx.ui.getEditorText();
    if (!draft.trim()) { notify(ctx, "Type a draft first to choose preferences for one rewrite."); return; }
    return showPreview(ctx, undefined, false, { kind: "draft-preferences", draft, remembered });
  }
  return { actions, command, getArgumentCompletions, draftPreferences };
}
