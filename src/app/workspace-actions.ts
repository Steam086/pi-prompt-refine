import { getSupportedThinkingLevels } from "@earendil-works/pi-ai";
import { t } from "../i18n/index.js";
import { type ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { ConfigReader, OptimizationPromptConfig } from "../config.js";
import { REFINE_SYSTEM_PROMPT } from "../context.js";
import type { RefineController } from "../controller.js";
import type { RefineRequestInput, TriggerResult } from "../request-types.js";
import type { HistoryStorageStatus } from "../history-store.js";
import type { TuiOperations } from "../adapters/tui-operations.js";
import type { RefineWorkspace } from "../workspace.js";
import type { PreferenceRepository, RevisionDraft } from "../revision-preferences.js";
import type { TaskPanelActions, TaskPanelPosition } from "../task-panel.js";
import type { createRequestFlows } from "./request-flows.js";
import type { createConfigService, OptimizationPromptChange } from "./config-service.js";
import type { SessionPreferences } from "./session-preferences.js";
import { displayModel, effectiveThinkingLevel, modelRef, sameModel, thinkingSource } from "./model-utils.js";
import { RESTORED_CONTEXT_HINT, type Notify, type WorkspaceSelection } from "./contracts.js";

type WorkspaceOptions = ConstructorParameters<typeof RefineWorkspace>[4];
interface WorkspaceActionsDependencies {
  controller: Pick<RefineController,
    "applyResult" | "deleteRecords" | "getAppliedRecordId" | "getCandidate" |
    "getCandidateToken" | "getGeneration" | "getTaskDisplayRecords" | "getModel" | "getOriginalRecord" | "getRecord" |
    "getRunElapsed" | "getSessionId" | "getState" | "hasWorkspaceContent" | "isCandidateCurrent" |
    "getNextRunPreferences" | "updateNextRunPreferences" | "updateDraftPreferences">;
  readConfig: ConfigReader<"maxDraftChars" | "projectContext" | "thinkingLevel" | keyof OptimizationPromptConfig>;
  settings: Pick<ReturnType<typeof createConfigService>, "shortcutSettings" | "contextSettings" | "saveContext" | "saveSystemPrompt" | "updateOptimizationPrompt">;
  setCompletionContext(ctx: ExtensionContext): void;
  saveOptimizer(model: RefineRequestInput["model"], thinking: NonNullable<RefineRequestInput["thinkingLevel"]> | "inherit"): Promise<boolean>;
  historyStorage(ctx: ExtensionContext, sessionId: string): HistoryStorageStatus;
  checkOptimization: ReturnType<typeof createRequestFlows>["checkOptimization"];
  operations: TuiOperations;
  triggerOptimize: ReturnType<typeof createRequestFlows>["triggerOptimize"];
  reviseCandidate: ReturnType<typeof createRequestFlows>["reviseCandidate"];
  registeredModels(ctx: ExtensionContext): ReturnType<ExtensionContext["modelRegistry"]["getAvailable"]>;
  showOptimizerQuota(): boolean;
  notify: Notify;
  preferenceRepository(ctx: ExtensionContext): PreferenceRepository;
  sessionPreferences: SessionPreferences;
}
interface WorkspaceMount {
  ctx: ExtensionContext;
  sessionId: string;
  isClosed(): boolean;
  editorDraft: TaskPanelActions["editorDraft"];
  position: TaskPanelPosition;
  onRevisionRun?(id: number): void;
  openModelPicker(id?: number, origin?: "settings"): void;
  finish(value?: WorkspaceSelection): void;
}

export function createWorkspaceActions({ controller, readConfig, settings, setCompletionContext,
  historyStorage, checkOptimization, operations, triggerOptimize, reviseCandidate,
  registeredModels, showOptimizerQuota, notify, preferenceRepository, sessionPreferences, saveOptimizer }: WorkspaceActionsDependencies) {
  // Runtime-only drafts survive overlay mounts, but never enter history persistence.
  const inputDrafts = new Map<string, string>();
  const revisionDrafts = new Map<string, RevisionDraft>();
  return ({ ctx, sessionId, isClosed, position, editorDraft,
    openModelPicker, onRevisionRun, finish }: WorkspaceMount): WorkspaceOptions => {
    const runRecord = (id: number) => {
      if (isClosed() || ctx.sessionManager.getSessionId() !== sessionId) return;
      const record = controller.getRecord(id);
      if (!record) return;
      if (record.input.contextUnavailable) { notify(ctx, RESTORED_CONTEXT_HINT, "info"); return; }
      const check = checkOptimization(ctx, record.input.draft);
      if ("error" in check) { notify(ctx, check.error, "warning"); return; }
      setCompletionContext(ctx);
      const thinking = effectiveThinkingLevel(check.model, readConfig().thinkingLevel, ctx.thinkingLevel);
      const result = operations.start(id, modelRef(check.model), thinking);
      if (result.kind !== "started") notify(ctx, t("Request not started ({kind}); existing work kept.", { kind: result.kind }), "info");
    };
    const currentSession = () => !isClosed() && ctx.sessionManager.getSessionId() === sessionId && controller.getSessionId() === sessionId;
    return {
      shortcutSettings: { ...settings.shortcutSettings, save: async next => currentSession() && settings.shortcutSettings.save(next) },
      preferences: { repository: preferenceRepository(ctx), get maxChars() { return readConfig().maxDraftChars; } },
      sessionPreferences: sessionPreferences.target(sessionId, currentSession, () => readConfig().maxDraftChars),
      displayedRecordId: () => controller.getAppliedRecordId() ?? controller.getState().recordId,
      draftPreferences: (id, original, submitted) => {
        if (!currentSession()) return undefined;
        const source = id === undefined ? undefined : original ? controller.getOriginalRecord(id) : controller.getRecord(id);
        if (id !== undefined && !source) return undefined;
        if (!source) return { selected: [] };
        const next = submitted ? undefined : controller.getNextRunPreferences(source.id);
        if (next) {
          let version = next.version;
          return {
            selected: [...next.selected], temporaryInstruction: next.temporaryInstruction, nextRun: true,
            save: (selected, temporaryInstruction) => {
              if (!currentSession()) return t("Session changed; no selection applied.");
              const result = controller.updateNextRunPreferences(source.id, version, selected, temporaryInstruction);
              if (typeof result === "string") return result;
              version = result;
              return undefined;
            },
          };
        }
        const edit = !original && source.kind === "edit";
        const revision = !original && !edit && (source.kind === "revise" || !!source.input.revision);
        const selected = (revision ? source.input.revisionPreferences : source.input.preferences) ?? [];
        if (submitted) {
          return { selected, temporaryInstruction: revision || edit ? undefined : source.input.temporaryInstruction, audit: {
            scope: revision ? "Revision" : original ? "Original" : undefined,
            unavailable: edit ? t("No model request for this edit") : source.input.contextUnavailable || (revision && source.input.revisionPreferences === undefined)
                ? t("Preference snapshot not recorded") : undefined,
          } };
        }
        if (!original || source.status !== "unsent" || source.input.contextUnavailable) return { selected };
        let expected = source;
        return {
          selected, temporaryInstruction: source.input.temporaryInstruction,
          save: (selected, temporaryInstruction) => {
            if (!currentSession()) return "Session changed; no selection applied.";
            const error = controller.updateDraftPreferences(expected, selected, temporaryInstruction);
            if (!error) expected = controller.getRecord(source.id) ?? expected;
            return error;
          },
        };
      },
      original: (id) => {
        if (isClosed() || ctx.sessionManager.getSessionId() !== sessionId) return undefined;
        const source = id === undefined ? undefined : controller.getOriginalRecord(id);
        if (id !== undefined && !source) return undefined;
        const inPlace = source?.status === "unsent" && source.archivedAt === undefined;
        const text = source?.input.draft ?? "";
        const created = inPlace ? undefined : operations.create(text);
        if (!inPlace && created?.kind !== "captured") {
          notify(ctx, t("Could not create draft ({kind}); existing work kept.", { kind: created?.kind ?? "" }), "warning");
          return undefined;
        }
        const targetId = inPlace ? source.id : (created as Extract<TriggerResult, { kind: "captured" }>).recordId;
        const target = controller.getRecord(targetId)!;
        const targetVersion = operations.version(targetId);
        const previousPosition = { ...position };
        Object.assign(position, { selectedId: targetId, selectedTaskId: target.taskId, scroll: 0 });
        return {
          text,
          save: (value) => {
            if (isClosed() || ctx.sessionManager.getSessionId() !== sessionId || controller.getSessionId() !== sessionId) return t("Session changed; draft not saved.");
            if (value.length > readConfig().maxDraftChars) return t("The draft exceeds {limit} characters.", { limit: readConfig().maxDraftChars });
            return operations.update(targetId, targetVersion, value) ? undefined : t("The draft or conversation context changed; cancel and reopen to edit a new copy.");
          },
          cancel: () => {
            if (!inPlace && controller.getSessionId() === sessionId) operations.discard(targetId, targetVersion);
            Object.assign(position, previousPosition);
            position.selectedTaskId = previousPosition.selectedTaskId;
            position.selectedId = previousPosition.selectedId;
          },
        };
      },
      inputCaptureOnly: () => controller.hasWorkspaceContent(),
      inputDraft: {
        text: inputDrafts.get(sessionId) ?? "",
        save: (text) => {
          if (isClosed() || ctx.sessionManager.getSessionId() !== sessionId) return;
          if (text) inputDrafts.set(sessionId, text);
          else inputDrafts.delete(sessionId);
        },
      },
      historyStorage: () => historyStorage(ctx, sessionId),
      taskPosition: position,
      tasks: {
        records: () => controller.getTaskDisplayRecords(),
        editorDraft,
        elapsedSeconds: (id) => controller.getRunElapsed(id),
        launchModel: () => controller.getModel() ? displayModel(controller.getModel()!) : t("No model"),
        showOptimizerQuota,
        appliedId: () => controller.getAppliedRecordId(),
        activate: (id) => {
          const record = controller.getRecord(id);
          if (record?.status === "unsent") { runRecord(id); return false; }
          return controller.applyResult(id);
        },
        run: (id) => runRecord(id),
        stop: (id) => { operations.stop(id); },
        deleteRecords: (ids) => !isClosed() && ctx.sessionManager.getSessionId() === sessionId && controller.deleteRecords(ids),
        chooseModel: (id) => openModelPicker(id),
        accept: (id) => {
          if (controller.applyResult(id)) finish({ action: "accept", generation: controller.getGeneration(), token: controller.getCandidateToken() });
          else notify(ctx, t("Select an available result to accept."), "warning");
        },
      },
      context: settings.contextSettings,
      contextEnabled: () => readConfig().projectContext.enabled,
      optimizer: () => {
        const { thinkingLevel, activeOptimizationPrompt, systemPrompt } = readConfig();
        const ref = controller.getModel();
        const model = registeredModels(ctx).find((candidate) => ref && sameModel(candidate, ref));
        const thinkingEnabled = !!model && getSupportedThinkingLevels(model).length > 1;
        return {
          model: ref ? displayModel(ref) : "Not configured",
          thinking: !model ? t("Unavailable") : !thinkingEnabled ? t("Fixed") : effectiveThinkingLevel(model, thinkingLevel, ctx.thinkingLevel),
          thinkingDetail: !model ? t("To change thinking, select an available model first.") : !thinkingEnabled ? t("Thinking is fixed for this model.") : `${thinkingSource(thinkingLevel, ctx.thinkingLevel)}. Changes save immediately.`,
          thinkingEnabled,
          prompt: activeOptimizationPrompt ?? (activeOptimizationPrompt === null || !systemPrompt ? t("Built-in") : t("Custom (legacy)")),
        };
      },
      chooseModel: () => openModelPicker(undefined, "settings"),
      editSystemPrompt: () => {
        if (!currentSession()) return undefined;
        const generation = controller.getGeneration();
        const { systemPrompt, optimizationPrompts, activeOptimizationPrompt } = readConfig();
        const snapshot = { systemPrompt, optimizationPrompts, activeOptimizationPrompt };
        const stale = { message: t("Not persisted · Context or policy changed. Reopen to edit."), persisted: false };
        const isCurrent = () => currentSession() && controller.getGeneration() === generation;
        const update = async (change: OptimizationPromptChange) => {
          if (!isCurrent()) return stale;
          switch (await settings.updateOptimizationPrompt(snapshot, change)) {
            case "stale": return stale;
            case "invalid": return { message: t("Not persisted · Invalid optimization prompt."), persisted: false };
            case "unchanged": return { message: t("No optimization prompt changes."), persisted: true };
            case "saved": return {
              message: change.kind === "select" ? t("Optimization prompt selected · Applies next round") : "Optimization prompt saved",
              persisted: true,
            };
            case "memory-only": return { message: t("Not persisted · Prompt settings updated in this process only"), persisted: false };
          }
        };
        return {
          text: systemPrompt ?? REFINE_SYSTEM_PROMPT,
          save: async (text) => {
            if (!isCurrent()) return stale;
            switch (await settings.saveSystemPrompt(systemPrompt, text)) {
              case "stale": return stale;
              case "empty": return { message: t("Not persisted · Prompt cannot be empty."), persisted: false };
              case "unchanged": return { message: "No optimization prompt changes.", persisted: true };
              case "saved": return { message: t("Optimization prompt saved · Applies next round"), persisted: true };
              case "memory-only": return { message: t("Not persisted · Policy applied in this process only"), persisted: false };
            }
          },
          library: {
            ...snapshot,
            select: (name) => update({ kind: "select", name }),
            savePreset: (previousName, preset) => update({ kind: "save", previousName, preset }),
          },
        };
      },
      cycleThinking: async () => {
        if (!currentSession()) return { message: t("Session changed; settings not saved."), persisted: false };
        const ref = controller.getModel();
        const model = registeredModels(ctx).find((candidate) => ref && sameModel(candidate, ref));
        if (!model) return { message: t("Choose an available model first."), persisted: false };
        const levels = getSupportedThinkingLevels(model);
        if (levels.length <= 1) return { message: t("Thinking level is fixed for this model."), persisted: false };
        const current = effectiveThinkingLevel(model, readConfig().thinkingLevel, ctx.thinkingLevel);
        const next = levels[(levels.indexOf(current) + 1) % levels.length]!;
        const persisted = await saveOptimizer(ref!, next);
        return { message: persisted ? t("Thinking level saved") : t("Not persisted · Thinking applied in this process only"), persisted };
      },
      saveContext: async (selected) => {
        if (!currentSession()) return { message: "Session changed; settings not saved.", persisted: false };
        const persisted = await settings.saveContext(selected);
        return { message: persisted ? t("Settings saved · Context applies to next round; limits apply to new work") : t("Not persisted · Settings applied in this process only"), persisted };
      },
      revisionDrafts,
      revision: (id) => {
        const source = id === undefined ? controller.getCandidate() : controller.getRecord(id)?.candidate;
        if (source?.contextUnavailable) { notify(ctx, RESTORED_CONTEXT_HINT, "info"); return undefined; }
        if (id !== undefined && !controller.applyResult(id)) return undefined;
        const token = controller.getCandidateToken();
        if (!token) return undefined;
        return {
          // Failure rebases generation but keeps this source identity; retain its feedback.
          key: `${token.sessionId}:${controller.getCandidate()?.recordId ?? token.requestId}`,
          label: `#${controller.getCandidate()!.recordId ?? "?"} · ${displayModel(controller.getCandidate()!.model)}`,
          validateSelection: () => {
            if (isClosed() || ctx.sessionManager.getSessionId() !== sessionId) return "Session changed; no selection applied.";
            if (!controller.isCandidateCurrent(token)) return t("The result changed. Reopen Revise for the current result.");
            return undefined;
          },
          submit: (text, selected, resultNotes) => {
            if (isClosed() || ctx.sessionManager.getSessionId() !== sessionId) return t("Session changed; no request sent.");
            const result = reviseCandidate(ctx, token, text, selected, resultNotes);
            if (typeof result === "string") return result;
            onRevisionRun?.(result);
            return undefined;
          },
        };
      },
      submit: (text) => {
        if (isClosed() || ctx.sessionManager.getSessionId() !== sessionId) return "Session changed; no request sent.";
        const check = checkOptimization(ctx, text);
        if ("error" in check) return check.error;
        const result = triggerOptimize(ctx, true, text, true, controller.hasWorkspaceContent() ? "capture" : "run");
        return result && ["started", "captured", "duplicate", "ready"].includes(result.kind) ? undefined : t("Could not add input; existing work kept.");
      },
    };
  };
}
