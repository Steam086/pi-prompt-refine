import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { KeyId } from "@earendil-works/pi-tui";
import type { ShortcutAction } from "./config.js";
import { bindingLabels } from "./shortcut-bindings.js";
import { createRefineApplication } from "./app/runtime.js";
import { createSlashAdapter } from "./adapters/slash.js";
import { createSessionEventsBridge } from "./adapters/session-events.js";

export { modelPickerItems } from "./app/model-selection.js";

export default async function promptRefineExtension(pi: ExtensionAPI): Promise<void> {
  const app = await createRefineApplication(pi);
  for (const [action, shortcut] of Object.entries(app.shortcuts) as [ShortcutAction, KeyId | null][]) {
    if (shortcut === null) continue;
    pi.registerShortcut(shortcut, {
      description: `Prompt Refine: ${bindingLabels[action]}`,
      handler: (ctx) => app.actions[action](ctx),
    });
  }
  pi.registerCommand("refine", {
    description: "Prompt Refine: rewrite a draft, review results, or open settings",
    getArgumentCompletions: app.getArgumentCompletions,
    handler: app.command,
  });
  let apiCommandAvailable = false;
  const slash = createSlashAdapter(app.api);
  const collisionNotice = "The /refine-api command is unavailable or registered more than once. Resolve the conflicting extension; no Refine API operation was executed.";
  pi.registerCommand("refine-api", {
    description: "Refine application: status, tasks, runs, drafts, models, optimizer, optimize",
    handler: async (args, ctx) => {
      if (!apiCommandAvailable) { ctx.ui.notify(collisionNotice, "warning"); return; }
      await slash(args, ctx);
    },
  });
  const bridge = createSessionEventsBridge(app.api, pi.events);
  pi.on("input", async (event, ctx) => {
    // Pi's command dispatcher splits on a literal space. Consume RPC forms with other separators too.
    if (ctx.mode === "rpc" && event.source === "rpc" && /^\/refine(?:\s|$)/.test(event.text)) {
      await app.command(event.text.replace(/^\/refine(?:\r\n|\s)?/, ""), ctx);
      return { action: "handled" as const };
    }
    // An unresolved command name must not fall through to ordinary agent execution.
    if (!apiCommandAvailable && /^\/refine-api(?:\s|$)/.test(event.text)) {
      ctx.ui.notify(collisionNotice, "warning");
      return { action: "handled" as const };
    }
    return app.input(ctx, event.text, event.source, event.streamingBehavior);
  });
  pi.on("ui_prompt_start", (_event, ctx) => { if (ctx.mode === "rpc") app.setRpcPromptActive(true); });
  pi.on("ui_prompt_end", (_event, ctx) => { if (ctx.mode === "rpc") app.setRpcPromptActive(false); });
  pi.on("agent_settled", (_event, ctx) => { if (ctx.mode === "rpc") app.rpcHostSettled(); });
  // Only user message_start commits a round boundary; input is preflight.
  pi.on("message_start", (event, ctx) => app.messageStarted(event.message, ctx));
  pi.on("session_start", async (event, ctx) => {
    // Pi resolves extension-name collisions after registration (including suffixed aliases).
    // Inspect only after runtime initialization; never replace another command.
    apiCommandAvailable = pi.getCommands().filter((command) => command.name === "refine-api").length === 1;
    if (!apiCommandAvailable) ctx.ui.notify(collisionNotice, "warning");
    // Pi exposes its resolved editor bindings at session start, before installing extension shortcuts.
    const draftPreferencesKey = app.draftPreferenceBinding(ctx);
    if (draftPreferencesKey) pi.registerShortcut(draftPreferencesKey, {
      description: "Prompt Refine: Refine / Open (alternate)",
      handler: app.actions.optimize,
    });
    await app.lifecycle.start(event, ctx, draftPreferencesKey);
  });
  pi.on("session_before_tree", (_event, ctx) => app.lifecycle.beforeTransition(ctx));
  pi.on("session_tree", (_event, ctx) => app.lifecycle.tree(ctx));
  pi.on("session_before_switch", (_event, ctx) => app.lifecycle.beforeTransition(ctx));
  pi.on("session_before_fork", (_event, ctx) => app.lifecycle.beforeTransition(ctx));
  pi.on("session_shutdown", async (_event, ctx) => {
    bridge.dispose();
    await app.lifecycle.shutdown(ctx);
  });
}
