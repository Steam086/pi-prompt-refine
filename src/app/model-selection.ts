import { decodeKittyPrintable, isKeyRelease, isKeyRepeat, parseKey, SelectList } from "@earendil-works/pi-tui";
import { getSupportedThinkingLevels, type Api, type Model, type ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { modelKey, type ModelRef, type ConfigReader } from "../config.js";
import { formatBindingKey } from "../key-hints.js";
import { renderFramedModelPicker, type ModelChoice, type ModelPickerPosition } from "../model-picker.js";
import { REFINE_OVERLAY_OPTIONS } from "../workspace-overlay.js";
import { muteInactiveEditor } from "../ui/inactive-editor.js";
import type { RefineController } from "../controller.js";
import type { RunModel } from "../request-types.js";
import type { TaskPanelPosition } from "../task-panel.js";
import { RESTORED_CONTEXT_HINT, type ModelPickerPresenter, type Notify, type NotifyCurrent, type NotifyIfSameSession } from "./contracts.js";
import type { createRequestFlows } from "./request-flows.js";

import { sameModel, modelRef, displayModel, effectiveThinkingLevel, resolveAvailableModel, thinkingSource } from "./model-utils.js";
export { sameModel, modelRef, displayModel, effectiveThinkingLevel, thinkingSource } from "./model-utils.js";

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** Order providers by their first ranked model, even when that model is filtered out. */
export function modelPickerItems(models: Model<Api>[], query: string, selected?: ModelRef): ModelChoice[] {
  const providers = new Map<string, ModelChoice[]>();
  const normalized = query.trim().toLocaleLowerCase();
  for (const model of models) {
    let group = providers.get(model.provider);
    if (!group) providers.set(model.provider, group = []);
    const value = modelKey(model);
    const thinkingCapable = getSupportedThinkingLevels(model).length > 1;
    const capabilities = thinkingCapable ? "thinking reasoning 思考 推理" : "";
    if (normalized && !`${value} ${model.name} ${capabilities}`.toLocaleLowerCase().includes(normalized)) continue;
    group.push({ value, label: model.name, provider: model.provider, thinkingCapable, current: !!selected && sameModel(model, selected) });
  }
  return [...providers.values()].flat();
}


export type ModelPickerTarget = { kind: "default" | "settings" }
  | { kind: "run"; id: number; follow(id: number): void }
  | { kind: "draft"; selected?: RunModel; thinking: ReadonlyMap<string, ModelThinkingLevel>; select(choice: RunModel): void };

interface ModelSelectionDependencies {
  saveOptimizer(model: ModelRef, thinking: ModelThinkingLevel | "inherit", expectedVersion?: number): Promise<boolean>;
  optimizerVersion(): number;
  taskVersion(id: number): number;
  startOriginal(id: number, model: ModelRef, thinking: ModelThinkingLevel, expectedVersion: number): { kind: string; recordId?: number };
  controller: Pick<RefineController,
    "getGeneration" | "getHistory" | "getModel" | "getOriginalRecord" | "getRecord" | "getSessionId" |
    "getState" | "getTaskModels">;
  readConfig: ConfigReader<"modelThinkingLevels" | "thinkingLevel" | "favorites">;
  useContext(ctx: ExtensionContext): void;
  setCompletionContext(ctx: ExtensionContext): void;
  checkOptimization: ReturnType<typeof createRequestFlows>["checkOptimization"];
  taskPositions: Map<string, TaskPanelPosition>;
  notify: Notify;
  notifyCurrent: NotifyCurrent;
  notifyIfSameSession: NotifyIfSameSession;
}

export function createModelSelection({ controller, readConfig, useContext, setCompletionContext,
  checkOptimization, taskPositions, notify, notifyCurrent,
  notifyIfSameSession, saveOptimizer, startOriginal, optimizerVersion, taskVersion }: ModelSelectionDependencies) {
  const recentRunModels = new Map<string, string[]>();
  function registeredModels(ctx: ExtensionContext): Model<Api>[] {
    return ctx.modelRegistry.getAvailable();
  }

  async function selectModel(ctx: ExtensionContext, target: ModelPickerTarget = { kind: "default" },
    present: ModelPickerPresenter = (factory) => ctx.ui.custom((tui, theme, keys, done) => {
      const component = factory(tui, theme, keys, done);
      return Object.assign(component, { dispose: muteInactiveEditor(tui, theme) });
    }, { overlay: true, overlayOptions: REFINE_OVERLAY_OPTIONS })): Promise<void> {
    useContext(ctx);
    if (ctx.mode !== "tui") {
      notify(ctx, "Optimizer model selection is only available in TUI mode.", "warning");
      return;
    }

    if (modelSwitchBlocked(ctx)) return;
    const runId = target.kind === "run" ? target.id : undefined;
    const source = runId === undefined ? undefined : controller.getOriginalRecord(runId);
    const baseline = runId === undefined ? undefined : controller.getRecord(runId);
    if (runId !== undefined && !source) return;
    if (source?.input.contextUnavailable) { notify(ctx, RESTORED_CONTEXT_HINT, "info"); return; }
    const taskRecords = source ? controller.getHistory().filter((record) => record.taskId === source.taskId) : [];
    const taskModels = new Set(source ? taskRecords.map((record) => modelKey(record.input.model)) : controller.getTaskModels().map(modelKey));
    const recent = recentRunModels.get(ctx.sessionManager.getSessionId()) ?? [];
    const { favorites, modelThinkingLevels: savedThinking, thinkingLevel: defaultThinking } = readConfig();
    const draft = target.kind === "draft" ? target : undefined;
    const pickerModel = draft ? draft.selected?.model : controller.getModel();
    const sessionThinking = ctx.thinkingLevel;
    const available = registeredModels(ctx).slice().sort((a, b) => {
      const rank = (model: ModelRef) => source
        ? (baseline && sameModel(model, baseline.input.model) ? 1000 : recent.includes(modelKey(model)) ? recent.indexOf(modelKey(model))
          : favorites.some((favorite) => modelKey(favorite) === modelKey(model)) ? 100 : 200)
        : taskModels.has(modelKey(model)) ? 0 : favorites.some((favorite) => modelKey(favorite) === modelKey(model)) ? 1 : 2;
      return rank(a) - rank(b);
    });
    if (available.length === 0) {
      notify(ctx, "No authorized text-generation models are available. Configure a model and authentication in Pi first.", "warning");
      return;
    }

    const sourceVersion = source ? taskVersion(source.id) : optimizerVersion();
    const startGeneration = controller.getGeneration();
    const startSessionId = ctx.sessionManager.getSessionId();
    const startBranch = ctx.sessionManager.getLeafId();
    const selection = await present((tui, theme, keybindings, done, placement) => {
      let query = "";
      let list: SelectList;
      let items: ModelChoice[] = [];
      const position: ModelPickerPosition = { listStart: 0, detailPage: 0 };
      const fromSettings = target.kind === "settings";
      const thinkingEdits = new Map<string, ModelThinkingLevel>();
      const remembered = (model: ModelRef) => draft ? draft.thinking.get(modelKey(model))
        : taskRecords.findLast(record => record.status !== "unsent" && sameModel(record.input.model, model))?.input.thinkingLevel;
      const thinkingOverride = (model: ModelRef): ModelThinkingLevel | undefined =>
        thinkingEdits.get(modelKey(model)) ?? remembered(model) ?? savedThinking[modelKey(model)] ?? defaultThinking;
      const cycleThinkingKeys = keybindings.getKeys("app.thinking.cycle").map(formatBindingKey).join("/");
      const highlightedModel = (key = list?.getSelectedItem()?.value): Model<Api> | undefined =>
        available.find((candidate) => displayModel(modelRef(candidate)) === key);
      const statusFor = (model: Model<Api> | undefined): string => {
        if (!model) return "Thinking level: no model selected";
        const levels = getSupportedThinkingLevels(model);
        if (levels.length === 1 && levels[0] === "off") return "Thinking level: not supported by this model";
        const override = thinkingOverride(model);
        const level = effectiveThinkingLevel(model, override, sessionThinking);
        if (draft) return `Thinking level: ${level}`;
        const source = !thinkingEdits.has(modelKey(model)) && (remembered(model) ?? savedThinking[modelKey(model)]) !== undefined
          ? "Last used for this model" : thinkingSource(override, sessionThinking);
        return `Thinking level: ${level} · ${source}`;
      };
      const rebuild = () => {
        const previous = list?.getSelectedItem()?.value;
        items = modelPickerItems(available, query, pickerModel).map((item) => ({ ...item, usedInTask: !draft && taskModels.has(item.value) }));
        list = new SelectList(items, Math.min(10, Math.max(1, items.length)), {
          selectedPrefix: (text) => theme.fg("accent", text),
          selectedText: (text) => theme.fg("accent", text),
          description: (text) => theme.fg("muted", text),
          scrollInfo: (text) => theme.fg("dim", text),
          noMatch: (text) => theme.fg("warning", text),
        });
        const retainedIndex = items.findIndex((item) => item.value === previous);
        const fallbackIndex = source ? 0 : items.findIndex((item) => item.current);
        list.setSelectedIndex(retainedIndex >= 0 ? retainedIndex : fallbackIndex);
        position.listStart = 0;
        if (retainedIndex < 0) position.detailPage = 0;
        list.onSelect = (item) => {
          const model = highlightedModel(item.value);
          if (model) done({ modelKey: item.value, thinkingLevel: thinkingOverride(model) });
        };
        list.onSelectionChange = () => { position.detailPage = 0; };
      };
      rebuild();

      return {
        focused: false,
        render(width) {
          const retained = source ? controller.getHistory().filter((record) => record.taskId === source.taskId && record.status !== "unsent") : [];
          const model = highlightedModel();
          const canCycleThinking = !!model && getSupportedThinkingLevels(model).length > 1;
          return renderFramedModelPicker({
            items: items.map((item) => {
              if (!source) return item;
              const runs = retained.filter((record) => displayModel(record.input.model) === item.value);
              const running = runs.find((record) => record.status === "generating" || record.status === "queued");
              const latest = running ?? runs.at(-1);
              const status = latest ? ({ generating: "Running", queued: "Queued", generated: "Done", error: "Failed", cancelled: "Cancelled", interrupted: "Interrupted", unsent: "Unsent" })[latest.status] : "";
              const favorite = favorites.some((model) => displayModel(model) === item.value);
              return { ...item, runStatus: status, priorityLabel: recent.includes(item.value) ? "Recent" : favorite ? "Favorite" : undefined };
            }),
            selectedKey: list.getSelectedItem()?.value,
            title: source ? "Run original with another model" : "Optimizer model",
            subtitle: source ? "Same original and conversation context · Default model unchanged" : "Optimizer only · Main session unchanged",
            query, fromSettings, forDraft: !!draft, thinkingStatus: statusFor(model),
            thinkingKeys: canCycleThinking ? cycleThinkingKeys : "", run: !!source, position,
          }, width, tui.terminal.rows, theme, placement, this.focused);
        },
        invalidate: () => list.invalidate(),
        handleInput(data) {
          if (isKeyRelease(data)) return;
          if (keybindings.matches(data, "tui.select.cancel")) {
            done(undefined);
            return;
          }
          if (keybindings.matches(data, "app.thinking.cycle")) {
            const model = highlightedModel();
            if (!model) return;
            const levels = getSupportedThinkingLevels(model);
            if (levels.length <= 1) return;
            const current = effectiveThinkingLevel(model, thinkingOverride(model), sessionThinking);
            const currentIndex = levels.indexOf(current);
            thinkingEdits.set(modelKey(model), levels[(currentIndex + 1 + levels.length) % levels.length]!);
            tui.requestRender();
            return;
          }
          if (keybindings.matches(data, "tui.select.up") || keybindings.matches(data, "tui.select.down") || keybindings.matches(data, "tui.select.confirm")) {
            if (!isKeyRepeat(data) || !keybindings.matches(data, "tui.select.confirm")) list.handleInput(data);
            tui.requestRender();
            return;
          }
          const key = parseKey(data);
          if (key === "pageUp" || key === "pageDown") {
            position.detailPage = Math.max(0, position.detailPage + (key === "pageUp" ? -1 : 1));
            tui.requestRender();
            return;
          }
          if (key === "backspace" || keybindings.matches(data, "tui.editor.deleteCharBackward")) {
            query = query.slice(0, graphemes.segment(query).containing(query.length - 1)?.index ?? 0);
            rebuild();
            tui.requestRender();
            return;
          }
          const text = decodeKittyPrintable(data) ?? data;
          if (/^[^\p{Cc}\u2028\u2029]+$/u.test(text)) {
            query += text;
            rebuild();
            tui.requestRender();
          }
        },
      };
    });

    if (!selection) return;
    if ((!source && controller.getGeneration() !== startGeneration) || controller.getSessionId() !== startSessionId ||
      ctx.sessionManager.getSessionId() !== startSessionId || ctx.sessionManager.getLeafId() !== startBranch) {
      notifyIfSameSession(startSessionId, "The session or result changed while the model picker was open; the previous selection was not applied.");
      return;
    }
    const selectedModel = available.find((candidate) => displayModel(modelRef(candidate)) === selection.modelKey);
    const lookup = selectedModel && resolveAvailableModel(ctx.modelRegistry, selectedModel);
    if (lookup?.kind !== "available") {
      notify(ctx, "The selected model is no longer available; reopen the model picker.", "warning");
      return;
    }
    const { model } = lookup;

    if (modelSwitchBlocked(ctx)) return;
    if (draft) {
      draft.select({ model: modelRef(model), thinking: effectiveThinkingLevel(model, selection.thinkingLevel, sessionThinking) });
      return;
    }
    if (target.kind === "run" && source) {
      const current = controller.getOriginalRecord(runId!);
      if (!current || current.input.draft !== source.input.draft) return;
      const check = checkOptimization(ctx, source.input.draft, modelRef(model));
      if ("error" in check) { notify(ctx, check.error, "warning"); return; }
      setCompletionContext(ctx);
      const thinking = effectiveThinkingLevel(check.model, selection.thinkingLevel, sessionThinking);
      const result = startOriginal(target.id, modelRef(model), thinking, sourceVersion);
      if (result.kind === "started" || result.kind === "duplicate") {
        if (result.recordId !== undefined) target.follow(result.recordId);
        recentRunModels.set(startSessionId, [selection.modelKey, ...recent.filter((key) => key !== selection.modelKey)].slice(0, 12));
        if (result.kind === "duplicate") {
          if (result.recordId !== undefined) {
            const position = taskPositions.get(startSessionId) ?? {};
            Object.assign(position, { selectedId: result.recordId, selectedTaskId: undefined, scroll: 0 });
            taskPositions.set(startSessionId, position);
          }
          notify(ctx, "This model is already running for the original prompt.", "info");
        }
      } else notify(ctx, `Request not started (${result.kind}); existing work kept.`, "warning");
      return;
    }
    if (optimizerVersion() !== sourceVersion) {
      notify(ctx, "Optimizer settings changed; reopen the model picker.", "warning");
      return;
    }
    const firstSelection = !controller.getModel();
    const selected = modelRef(model);
    const currentModel = controller.getModel();
    const { thinkingLevel: override, modelThinkingLevels } = readConfig();
    const changed = !currentModel || !sameModel(currentModel, selected) ||
      (selection.thinkingLevel !== undefined && selection.thinkingLevel !== override) ||
      modelThinkingLevels[modelKey(model)] !== effectiveThinkingLevel(model, selection.thinkingLevel, ctx.thinkingLevel);
    if (!changed) {
      const level = effectiveThinkingLevel(model, override, ctx.thinkingLevel);
      notify(ctx, `${displayModel(selected)} is already the current optimizer model; thinking level: ${level} (${thinkingSource(override, ctx.thinkingLevel)}).`, "info");
      return;
    }
    const save = saveOptimizer(selected, selection.thinkingLevel ?? override ?? "inherit", sourceVersion);
    const savedVersion = optimizerVersion();
    const persisted = await save;
    if (optimizerVersion() !== savedVersion) return;
    const { thinkingLevel: savedLevel } = readConfig();
    const level = effectiveThinkingLevel(model, savedLevel, ctx.thinkingLevel);
    const levelSource = thinkingSource(savedLevel, ctx.thinkingLevel);
    const thinking = getSupportedThinkingLevels(model).length === 1 ? "not supported by this model" : `${level} (${levelSource})`;
    const current = controller.getModel();
    if (controller.getSessionId() === startSessionId && ctx.sessionManager.getSessionId() === startSessionId && current?.provider === selected.provider && current.id === selected.id) {
      notifyCurrent(`Optimizer model set to ${displayModel(selected)}${persisted ? "" : " (current process only; not saved)"}; thinking level: ${thinking}; main session unchanged.${firstSelection ? " Use /refine <text> to start." : ""}`, "info");
    }
  }

  function modelSwitchBlocked(ctx: ExtensionContext): boolean {
    const state = controller.getState();
    if (!state.pendingSend) return false;
    notify(ctx, "Wait for Pi send acknowledgement before switching results or models.", "info");
    return true;
  }

  async function cycleModel(ctx: ExtensionContext): Promise<void> {
    useContext(ctx);
    if (ctx.mode !== "tui") {
      notify(ctx, "Favorite model cycling is only available in TUI mode.", "warning");
      return;
    }
    if (modelSwitchBlocked(ctx)) return;
    const available = new Set(registeredModels(ctx).map(modelKey));
    const { favorites, modelThinkingLevels, thinkingLevel } = readConfig();
    const refs = [...controller.getTaskModels(), ...favorites.filter((favorite) => available.has(modelKey(favorite))),
      ...(controller.getModel() ? [controller.getModel()!] : [])];
    const usable = [...new Map(refs.map((ref) => [modelKey(ref), ref])).values()];
    if (usable.length < 2) {
      notify(ctx, "Use m to choose another model; c cycles this task's models and favorites.", "info");
      return;
    }
    const current = controller.getModel();
    const currentIndex = usable.findIndex((favorite) => modelKey(favorite) === (current ? modelKey(current) : ""));
    const next = usable[(currentIndex + 1) % usable.length];
    if (!next) return;
    await saveOptimizer(next, modelThinkingLevels[modelKey(next)] ?? thinkingLevel ?? "inherit");
    if (controller.getModel() && !sameModel(controller.getModel()!, next)) return;
    notifyCurrent(`Optimizer model switched to ${displayModel(next)}; the main session model is unchanged.`, "info");
  }

  return { selectModel, cycleModel, modelSwitchBlocked, registeredModels };
}
