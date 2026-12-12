import { isDeepStrictEqual } from "node:util";
import { mountQuick, type QuickSelection } from "./quick-session.js";
import { quickTarget } from "../quick-preview.js";
import type { ModelThinkingLevel } from "@earendil-works/pi-ai";
import type { TuiOperations } from "../adapters/tui-operations.js";
import { getKeybindings, isKeyRelease, isKeyRepeat, matchesKey, parseKey, type KeyId, type Component, type Focusable } from "@earendil-works/pi-tui";
import { copyToClipboard } from "@earendil-works/pi-coding-agent";
import type { ExtensionContext, KeybindingsManager } from "@earendil-works/pi-coding-agent";
import { modelKey, type ModelRef, type ConfigReader } from "../config.js";
import { RefineWorkspace } from "../workspace.js";
import { REFINE_OVERLAY_OPTIONS, workspaceOverlayWidth, type PanelPlacement } from "../workspace-overlay.js";
import { muteInactiveEditor } from "../ui/inactive-editor.js";
import { mountDraftRequest } from "../ui/draft-preferences.js";
import { mountSkillPicker } from "../ui/skill-picker.js";
import type { NativeSkill, createSkillSelections } from "./skills.js";
import type { PreferenceRepository, SelectedPreference } from "../revision-preferences.js";
import { RUN_SPINNER_INTERVAL_MS } from "../ui/run-spinner.js";
import { PreviewPanel, type PreviewOptions } from "../preview.js";
import type { RefineController } from "../controller.js";
import type { CandidateToken, ControllerState, RunModel } from "../request-types.js";
import type { TaskPanelPosition } from "../task-panel.js";
import { truncatedOutputHint } from "../usage.js";
import { effectiveThinkingLevel, sameModel } from "./model-utils.js";
import type { createEditorActions } from "./editor-actions.js";
import type { createModelSelection, ModelPickerTarget } from "./model-selection.js";
import type { createRequestFlows } from "./request-flows.js";
import type { createWorkspaceActions } from "./workspace-actions.js";
import { STATUS_KEY, type ModelSelection, type Notify, type NotifyCurrent, type PreviewAction, type WorkspaceSelection } from "./contracts.js";

function errorStatus(state: ControllerState): string {
  switch (state.error) {
    case "budget": return `⚠ ${state.budget?.message ?? "Request does not fit the model budget. Draft unchanged."}`;
    case "timeout": return "Refine: timed out. Retry.";
    case "network": return "Refine: network connection failed. Retry.";
    case "empty": return "Refine: no prompt returned. Retry.";
    case "truncated": return `Refine: ${truncatedOutputHint(state.usage)}`;
    case "tool-call": return "Refine: unexpected tool call. Retry.";
    case "invalid-output": return "Refine: invalid output. Retry.";
    default: return "Refine: request failed. Check model/network.";
  }
}

type InitialPage = "usage" | "history" | "settings";
type QuickEntry = QuickSelection | { kind: "draft-request"; draft: string; remembered: Map<number, number> };

interface NextDraftOptions {
  draft?: string;
  sessionId: string;
  leaf: string | null;
  preferences?: SelectedPreference[];
  temporaryInstruction: string;
  model?: RunModel;
  thinking: Map<string, ModelThinkingLevel>;
  skill?: NativeSkill;
}

interface WorkspaceHostDependencies {
  controller: RefineController;
  operations: TuiOperations;
  shortcut: KeyId | null;
  readConfig: ConfigReader<"thinkingLevel" | "quickPreviewNotes" | "workspaceSize">;
  openHint: string;
  taskPositions: Map<string, TaskPanelPosition>;
  useContext(ctx: ExtensionContext): void;
  canNameSession(ctx: ExtensionContext): boolean;
  updatePresentation(): void;
  acknowledge(sessionId: string, viewedId?: number): void;
  workspaceActions: ReturnType<typeof createWorkspaceActions>;
  editor: ReturnType<typeof createEditorActions>;
  skills: ReturnType<typeof createSkillSelections>;
  models: Pick<ReturnType<typeof createModelSelection>, "selectModel" | "cycleModel" | "registeredModels">;
  requests: Pick<ReturnType<typeof createRequestFlows>,
    "triggerOptimize" | "generateSameInput" | "contextLabel" | "checkOptimization" | "prepareDraftOptions" |
    "captureOriginalInput" | "startDraftRequest">;
  preferenceRepository(ctx: ExtensionContext): PreferenceRepository;
  notify: Notify;
  notifyCurrent: NotifyCurrent;
}

export function createWorkspaceHost({ controller, operations, shortcut, readConfig, openHint, taskPositions,
  useContext, canNameSession, updatePresentation, acknowledge, workspaceActions,
  editor, skills, models, requests, preferenceRepository, notify, notifyCurrent }: WorkspaceHostDependencies) {
  const { acceptCandidate, acceptIntoEditor, applySkillToEditor, editCandidate, restoreDraft } = editor;
  const { selectModel, cycleModel, registeredModels } = models;
  const { triggerOptimize, generateSameInput, contextLabel } = requests;
  const previewPositions = new Map<string, number>();
  let quick: ReturnType<typeof mountQuick> | undefined;
  let staged: ReturnType<typeof mountDraftRequest> | undefined;
  let interacting = false;
  let nextDraft: NextDraftOptions | undefined;
  let draftEpoch = 0;
  const discardNextDraft = () => { nextDraft = undefined; draftEpoch++; };
  let viewingRecords: (() => boolean) | undefined;
  let refreshPreview: (() => void) | undefined;
  let closePreview: ((reason?: "idle") => void) | undefined;
  async function showPreview(ctx: ExtensionContext, initialPage?: InitialPage, resultView = false, quickEntry?: QuickEntry): Promise<void> {
    if (interacting || ctx.mode !== "tui") return;
    interacting = true;
    try { await showPreviewContent(ctx, initialPage, resultView, quickEntry); }
    finally {
      interacting = false;
      updatePresentation();
    }
  }

  async function showPreviewContent(ctx: ExtensionContext, initialPage?: InitialPage, resultView = false, quickEntry?: QuickEntry): Promise<void> {
    useContext(ctx);
    if (ctx.mode !== "tui") {
      notify(ctx, "Preview requires TUI mode.", "warning");
      return;
    }
    if (closePreview) return; // One user-opened panel; never stack dialogs on repeated shortcuts.
    const sessionId = ctx.sessionManager.getSessionId();
    const leaf = ctx.sessionManager.getLeafId();
    if (nextDraft && (nextDraft.sessionId !== sessionId || nextDraft.leaf !== leaf ||
      (nextDraft.draft !== undefined && nextDraft.draft !== ctx.ui.getEditorText()))) discardNextDraft();
    const epoch = draftEpoch;
    const sameDraftScope = () => epoch === draftEpoch && ctx.sessionManager.getSessionId() === sessionId &&
      controller.getSessionId() === sessionId && ctx.sessionManager.getLeafId() === leaf;
    const pending = nextDraft;
    const empty = quickEntry?.kind === "draft-request" && !quickEntry.draft.trim();
    let selection: WorkspaceSelection | undefined;
    let undoKey: KeyId | undefined;
    let restoreEditorPresentation: (() => void) | undefined;
    let copyingSinglePane = () => false;
    const overlayPlacement = readConfig().workspaceSize === "compact" ? "compact-overlay" : "overlay";
    let draftInWorkspace = false;
    const activeDraft = () => draftInWorkspace ? undefined : staged;
    const inWorkspace = () => !quickEntry || draftInWorkspace || !!quick?.inWorkspace;
    let terminal: { columns: number } | undefined;
    const overlayOptions = {
      ...REFINE_OVERLAY_OPTIONS,
      get width() {
        if (copyingSinglePane()) return "100%" as const;
        return terminal && inWorkspace() && overlayPlacement === "compact-overlay"
          ? workspaceOverlayWidth(terminal.columns, overlayPlacement) : REFINE_OVERLAY_OPTIONS.width;
      },
    };
    try {
      const factory = (tui: Parameters<Parameters<typeof ctx.ui.custom>[0]>[0], theme: Parameters<Parameters<typeof ctx.ui.custom>[0]>[1], keybindings: KeybindingsManager, done: (value: WorkspaceSelection | undefined) => void, placement: PanelPlacement = "overlay"): Component & { focused: boolean } => {
        terminal = tui.terminal;
        undoKey = keybindings.getKeys("tui.editor.undo")[0];
        let displayedToken: CandidateToken | undefined;
        const runStatus = (id: number | undefined) => controller.getTaskDisplayRecords().find((record) => record.id === id)?.status;
        const snapshot = (): PreviewOptions => {
          const state = controller.getState();
          const candidate = controller.getCandidate();
          const accepted = state.phase === "idle" ? controller.getViewedAccepted() : undefined;
          const displayed = candidate ?? accepted;
          const run = candidate?.recordId === undefined ? undefined : controller.getTaskDisplayRecords().find(item => item.id === candidate.recordId);
          const source = controller.getRequestSource();
          // A failed revision may keep an older candidate. Its details must describe
          // that displayed result, not the instructions of the failed request.
          const revision = displayed ? displayed.revision : controller.getDisplayedInput()?.revision;
          const draft = displayed?.draft ?? source?.draft;
          const model = displayed?.model ?? state.model ?? controller.getModel();
          const registeredModel = model && registeredModels(ctx).find((candidate) => sameModel(candidate, model));
          // Saved results and in-flight requests must not inherit later setting changes.
          const thinkingLevel = displayed ? displayed.thinkingLevel
            : state.phase === "generating" || state.phase === "error" ? state.thinkingLevel
            : registeredModel ? effectiveThinkingLevel(registeredModel, readConfig().thinkingLevel, ctx.thinkingLevel) : undefined;
          displayedToken = controller.getCandidateToken();
          return {
            state: { ...state, usage: state.phase === "error" ? state.usage : displayed?.usage ?? state.usage, model },
            skillName: run && skills.selected(run)?.name,
            candidateText: displayed?.text, additional: displayed?.additional,
            sessionTitle: candidate?.title && canNameSession(ctx) ? candidate.title : undefined,
            draft,
            revisionInstruction: displayed ? revision?.instruction : source?.revisionInstruction,
            editingInstruction: displayed?.editingInstruction ?? controller.getDisplayedInput()?.editingInstruction,
            previousCandidate: revision?.previousCandidate,
            accepted: accepted ? { editorChanged: ctx.ui.getEditorText() !== (controller.getRestore()?.applied ?? accepted.text) } : undefined,
            draftChanged: draft !== undefined && ctx.ui.getEditorText() !== draft,
            canRestore: !!controller.getRestore(),
            contextLabel: accepted ? "Accepted snapshot · no model call" : contextLabel(controller.getDisplayedInput()), openHint,
            elapsedSeconds: (state.phase === "error" ? state.elapsedSeconds : displayed?.elapsedSeconds ?? state.elapsedSeconds) ?? 0,
            queued: state.phase === "generating" && runStatus(state.recordId) === "queued",
            errorLabel: errorStatus(state),
            navigation: controller.getCandidatePosition(),
            viewKey: (displayed?.recordId ?? state.recordId) ? `record-${displayed?.recordId ?? state.recordId}` : `idle-${controller.getModel()?.id ?? "none"}`,
            thinkingLevel,
            contextUnavailable: displayed?.contextUnavailable,
          };
        };
        const panel = new PreviewPanel(snapshot(), theme, () => tui.terminal.rows, () => tui.requestRender(), previewPositions);
        let closed = false;
        let focused = false;
        let choosingModel = false;
        let modelPicker: (Component & Focusable) | undefined;
        let skillPicker: ReturnType<typeof mountSkillPicker> | undefined;
        let animatedRun: number | undefined;
        let animation: ReturnType<typeof setTimeout> | undefined;
        const stopAnimation = () => {
          clearTimeout(animation);
          animation = undefined;
          animatedRun = undefined;
        };
        const watchRun = (id: number) => { animatedRun = id; };
        const isAnimating = () => animatedRun !== undefined && runStatus(animatedRun) === "generating";
        const panelPlacement = () => inWorkspace() ? overlayPlacement : placement;
        let finishModelPicker: ((selection: ModelSelection) => void) | undefined;
        const chooseModel = (target: ModelPickerTarget) => {
          if (closed || choosingModel) return;
          choosingModel = true;
          stopAnimation();
          // Replace only the current panel's content. Calling the native done() here would
          // expose the conversation during Pi's immediate post-input redraw.
          void selectModel(ctx, target, (factory) => new Promise((resolve) => {
            let completed = false;
            finishModelPicker = (selection) => {
              if (completed) return;
              completed = true;
              finishModelPicker = undefined;
              resolve(selection);
            };
            modelPicker = factory(tui, theme, keybindings, finishModelPicker, panelPlacement());
            syncFocus();
            tui.requestRender();
          })).catch(() => {
            if (!closed) notify(ctx, "Could not select optimizer model; existing work kept.", "error");
          }).finally(() => {
            choosingModel = false;
            modelPicker = undefined;
            finishModelPicker = undefined;
            if (closed) return;
            syncFocus();
            refreshPreview?.();
          });
        };
        const chooseSkill = (selected: NativeSkill | undefined, select: (skill?: NativeSkill) => void,
          draft: string, current: () => boolean) => {
          if (closed || skillPicker || choosingModel) return;
          stopAnimation();
          skillPicker = mountSkillPicker({ tui, theme, keys: keybindings, placement: panelPlacement(), selected, skills,
            apply: (skill) => {
              const error = applySkillToEditor(ctx, skill, draft, () => !closed && sameDraftScope() && current());
              if (error) return error;
              discardNextDraft();
              finish();
              notify(ctx, "Skill command added to the editor, not sent.");
            }, done(selection) {
            if (closed) return;
            skillPicker?.dispose();
            skillPicker = undefined;
            if (selection) select(selection.skill);
            syncFocus();
            tui.requestRender();
          } });
          syncFocus();
          tui.requestRender();
        };
        const openModelPicker = (id?: number, origin?: "settings") => chooseModel(id === undefined ? { kind: origin ?? "default" }
          : { kind: "run", id, follow: (next) => { if (!closed) quick?.followRun(next); } });
        const backFromWorkspace = () => {
          draftInWorkspace = false;
          quick?.back();
          syncFocus();
          tui.requestRender();
        };
        const editorDraft = quickEntry?.kind === "draft-request" && !empty ? { text: quickEntry.draft, resume: backFromWorkspace } : undefined;
        const position = taskPositions.get(sessionId) ?? {};
        taskPositions.set(sessionId, position);
        const actions = workspaceActions({
          ctx, sessionId, isClosed: () => closed,
          position, openModelPicker, skillName: record => skills.selected(record)?.name, editorDraft: () => draftInWorkspace ? editorDraft : undefined,
          onRevisionRun: (id) => quick?.followRun(id), finish: (value) => finish(value),
        });
        const workspace = new RefineWorkspace(panel, tui, theme, keybindings, { ...actions, returnToQuick: !!quickEntry }, (text) => {
          void copyToClipboard(text).catch(() => {
            if (!closed) notify(ctx, "Could not copy the selected text.", "warning");
          });
        }, panelPlacement);
        const syncFocus = () => {
          if (modelPicker) modelPicker.focused = focused;
          if (skillPicker) skillPicker.focused = focused;
          const inPicker = choosingModel || !!skillPicker;
          if (staged) staged.focused = focused && !draftInWorkspace && !inPicker;
          workspace.focused = focused && !activeDraft() && !inPicker && !quick?.reading;
        };
        copyingSinglePane = () => workspace.copyingSinglePane && !activeDraft() && !choosingModel && !quick?.reading;
        const finish = (value?: WorkspaceSelection) => {
          if (closed) return;
          closed = true;
          stopAnimation();
          quick = undefined;
          staged?.dispose();
          staged = undefined;
          finishModelPicker?.(undefined);
          modelPicker = undefined;
          skillPicker?.dispose();
          skillPicker = undefined;
          panel.rememberPosition();
          workspace.dispose();
          refreshPreview = undefined;
          closePreview = undefined;
          restoreEditorPresentation?.();
          restoreEditorPresentation = undefined;
          done(value);
        };
        const modelName = (ref: ModelRef | undefined) => {
          if (!ref) return "Not selected";
          const available = registeredModels(ctx);
          const model = available.find(model => sameModel(model, ref));
          return model && available.some(other => !sameModel(other, ref) && other.name === model.name)
            ? modelKey(ref) : model?.name ?? (ref.id || "Not selected");
        };
        const openQuick = (selection: QuickSelection, draftBodyRows?: number) => {
          quick = mountQuick({ controller, selection, ctx, workspace, theme, position, placement, tui, draftBodyRows,
            operations, shortcut, notesMode: readConfig().quickPreviewNotes, run: id => actions.tasks?.run(id),
            model: openModelPicker, modelName, check: requests.checkOptimization, undoKey, close: finish,
            acceptIntoEditor, selectedSkill: skills.selected,
            chooseSkill: (target) => {
              const current = () => !!quick?.valid() && controller.getRecord(target.id)?.input.draft === target.input.draft;
              chooseSkill(skills.selected(target), (skill) => {
                const record = controller.getRecord(target.id);
                if (record && current()) skills.select(record, skill);
              }, ctx.ui.getEditorText(), current);
            } });
        };
        let currentDraftContext: (() => boolean) | undefined;
        if (quickEntry?.kind === "draft-request") {
          const { draft, remembered } = quickEntry;
          currentDraftContext = sameDraftScope;
          const defaults = requests.prepareDraftOptions(ctx);
          let override = pending?.model;
          let choice = override ?? defaults.choice;
          const initial = pending?.preferences ?? [...defaults.preferences];
          const input = empty ? undefined : requests.captureOriginalInput(ctx, draft, choice, initial);
          const thinkingOverrides = new Map(pending?.thinking);
          const thinking = new Map(thinkingOverrides);
          if (choice) thinking.set(modelKey(choice.model), choice.thinking);
          let name = modelName(choice?.model ?? defaults.model);
          let stagedSkill = pending?.skill;
          const currentEditor = () => sameDraftScope() && ctx.ui.getEditorText() === draft;
          staged = mountDraftRequest({ empty, initial, initialTemporary: pending?.temporaryInstruction, repository: preferenceRepository(ctx),
            returnToEditor: (selected, temporaryInstruction) => {
              if (currentEditor()) {
                const preferences = isDeepStrictEqual(selected, defaults.preferences) ? undefined : selected;
                if (preferences || temporaryInstruction || override || thinkingOverrides.size || stagedSkill) {
                  nextDraft = { sessionId, leaf, draft: empty ? undefined : draft, preferences, temporaryInstruction,
                    model: override, thinking: thinkingOverrides, skill: stagedSkill };
                }
              }
              finish();
            },
            skill: () => stagedSkill?.name,
            chooseSkill: () => chooseSkill(stagedSkill, (skill) => { if (currentEditor()) stagedSkill = skill; }, draft, currentEditor),
            tui, theme, keys: keybindings, placement, maxChars: () => actions.preferences?.maxChars ?? Infinity, cancel: () => finish(),
            model: () => ({ name, thinking: choice?.thinking, selected: !!choice || !!defaults.model?.id }),
            openWorkspace: () => {
              draftInWorkspace = true;
              workspace.openTasks(!!editorDraft);
              syncFocus();
              acknowledge(sessionId);
            },
            chooseModel: () => chooseModel({ kind: "draft", selected: choice, thinking, select: (next) => {
              if (closed || !currentEditor()) return;
              choice = override = next;
              name = modelName(next.model);
              thinking.set(modelKey(next.model), next.thinking);
              thinkingOverrides.set(modelKey(next.model), next.thinking);
            } }),
            submit: (selected, temporaryInstruction, draftBodyRows) => {
              if (!input) return "No prompt to refine yet.";
              if (!currentEditor()) return "The draft or conversation changed. Close and reopen Refine.";
              // Reuse a concurrently created match only if there are no staged choices to submit.
              const configured = override || stagedSkill || temporaryInstruction.trim() || !isDeepStrictEqual(selected, defaults.preferences);
              const match = !configured && quickTarget(controller.getTaskDisplayRecords(), controller.getRoundId(), draft,
                position.selectedId, remembered, position.selectedTaskId, controller.getAcceptedEditorRecordId(draft));
              const result = match ? { id: match.id } : requests.startDraftRequest(ctx, input, choice, selected, temporaryInstruction);
              if ("error" in result) return result.error;
              currentDraftContext = undefined;
              staged?.dispose();
              staged = undefined;
              if (closed) return;
              const record = controller.getRecord(result.id);
              if (record && stagedSkill) skills.select(record, stagedSkill);
              openQuick({ kind: "task", id: result.id, remembered }, draftBodyRows);
              acknowledge(sessionId, result.id);
              refreshPreview?.();
            } });
          nextDraft = undefined;
        } else if (quickEntry) {
          openQuick(quickEntry);
          if (pending) notify(ctx, "Prepared choices kept for the next new draft. This request is unchanged.");
        }
        if (initialPage === "settings") workspace.openSettings();
        else if (initialPage === "usage" || initialPage === "history") workspace.openHistory(initialPage === "history");
        else if (resultView) workspace.openResult();
        viewingRecords = () => !activeDraft() && (!!quick?.reading || !workspace.isSettings());
        closePreview = (reason) => {
          if (reason === "idle" && (staged || choosingModel || skillPicker || workspace.keepsOpenOnIdle())) refreshPreview?.();
          else finish();
        };
        refreshPreview = () => {
          if (closed) return;
          if (quick && !quick.valid()) { finish(); return; }
          if (currentDraftContext && !currentDraftContext()) { finish(); return; }
          if (animatedRun !== undefined && !isAnimating()) stopAnimation();
          panel.update(snapshot());
          workspace.refreshSettings();
          tui.requestRender();
        };
        // A settings-only visit must not acknowledge an unread result.
        if (!workspace.isSettings() && !staged) acknowledge(sessionId, quick?.viewedId);
        ctx.ui.setStatus(STATUS_KEY, undefined);
        ctx.ui.setWidget(STATUS_KEY, undefined);
        restoreEditorPresentation = muteInactiveEditor(tui, theme, () => focused && !choosingModel && !skillPicker &&
          (activeDraft()?.returnsToEditor() ?? !!quick?.returnsToEditor));
        return {
          get focused() { return focused; },
          set focused(value: boolean) {
            focused = value;
            if (!value) stopAnimation();
            syncFocus();
          },
          render: (width) => {
            animatedRun = undefined;
            const draft = activeDraft();
            const lines = skillPicker ? skillPicker.render(width) : modelPicker ? modelPicker.render(width) : draft ? draft.render(width)
              : quick?.reading ? quick.render(width, focused, watchRun) : workspace.render(width, watchRun, !!quick && !quick.inWorkspace);
            if (!closed && focused && !choosingModel && isAnimating()) {
              animation ??= setTimeout(() => {
                animation = undefined;
                if (isAnimating()) tui.requestRender();
              }, RUN_SPINNER_INTERVAL_MS);
              animation.unref?.();
            } else stopAnimation();
            return lines;
          },
          handleMouse: (event) => {
            if (closed || choosingModel || skillPicker) return;
            const draft = activeDraft();
            return draft ? draft.handleMouse?.(event) : !quick?.reading ? workspace.handleMouse(event) : undefined;
          },
          invalidate: () => { workspace.invalidate(); modelPicker?.invalidate(); skillPicker?.invalidate?.(); staged?.invalidate(); },
          handleInput(data) {
            if (closed || !focused) return;
            if (skillPicker) { skillPicker.handleInput?.(data); return; }
            if (choosingModel) {
              // A confirmed picker remains visible while settings are persisted;
              // consume further keys instead of confirming twice or leaking input.
              if (finishModelPicker) modelPicker?.handleInput?.(data);
              return;
            }
            const draft = activeDraft();
            if (draft) { draft.handleInput?.(data); return; }
            if (quick?.input(data)) {
              if (!closed) syncFocus();
              tui.requestRender();
              return;
            }
            const leaveWorkspace = () => {
              if ((!draftInWorkspace && !quick) || (shortcut && matchesKey(data, shortcut))) finish();
              else backFromWorkspace();
            };
            const handled = workspace.handleInput(data);
            if (handled === "close") { leaveWorkspace(); return; }
            if (handled) return;
            if (keybindings.matches(data, "tui.select.cancel") || (shortcut && matchesKey(data, shortcut))) { leaveWorkspace(); return; }
            if (keybindings.matches(data, "tui.input.submit")) {
              if (workspace.isResult() && panel.canRefine() && !isKeyRelease(data) && !isKeyRepeat(data)) {
                finish({ action: "optimize", generation: controller.getGeneration() });
              }
              return;
            }
            if (keybindings.matches(data, "tui.editor.cursorUp")) panel.scrollBy(-1);
            else if (keybindings.matches(data, "tui.editor.cursorDown")) panel.scrollBy(1);
            else if (keybindings.matches(data, "tui.editor.pageUp")) panel.page(-1);
            else if (keybindings.matches(data, "tui.editor.pageDown")) panel.page(1);
            else {
              const key = parseKey(data)?.toLocaleLowerCase();
              if (key === "[" || key === "]") {
                controller.cycleCandidate(key === "[" ? -1 : 1);
                return;
              }
              if (key === "x" && controller.getState().phase === "generating") {
                controller.stopRequest();
                return;
              }
              if (key === "g") { generateSameInput(ctx); workspace.openTasks(); return; }
              if (key === "c") {
                void cycleModel(ctx).catch(() => notifyCurrent("Could not switch optimizer model.", "warning"));
                return;
              }
              if (key === "o" || key === "?" || key === "v") {
                if (key === "o") panel.toggleOriginal();
                else if (key === "?") panel.toggleHelp();
                else panel.toggleSource();
                tui.requestRender();
                return;
              }
              const keys: Partial<Record<string, PreviewAction>> = {
                a: "accept", e: "edit", d: controller.getState().phase === "generating" ? undefined : "dismiss", z: "restore",
                m: "model", q: "close",
              };
              const action = key ? keys[key] : undefined;
              if (action === "close") { leaveWorkspace(); return; }
              if (action === "model") { openModelPicker(); return; }
              if (action) {
                if ((action === "accept" || action === "edit") && !displayedToken) return;
                finish({ action, generation: controller.getGeneration(), token: displayedToken });
                return;
              }
            }
            tui.requestRender();
          },
        };
      };
      const widgetKey = `pi-prompt-refine-quick-${Math.random().toString(36).slice(2)}`;
      let widgetSupported = false;
      let resolveWidget: (value: WorkspaceSelection | undefined) => void = () => {};
      const widgetResult = new Promise<WorkspaceSelection | undefined>(resolve => { resolveWidget = resolve; });
      if (quickEntry) {
        ctx.ui.setWidget(widgetKey, (tui, theme) => {
          const focusTui = tui as typeof tui & { getFocusedComponent?: () => Component | undefined };
          if (typeof focusTui.getFocusedComponent !== "function" || typeof tui.setFocus !== "function" ||
              typeof tui.showOverlay !== "function" || !focusTui.getFocusedComponent()) {
            return { render: () => [], invalidate() {} };
          }
          widgetSupported = true;
          const previousFocus = focusTui.getFocusedComponent()!;
          let overlay: ReturnType<typeof tui.showOverlay> | undefined;
          let closed = false;
          const finishWidget = (value: WorkspaceSelection | undefined) => {
            if (closed) return;
            closed = true;
            overlay?.hide();
            overlay = undefined;
            anchor.hide();
            if (focusTui.getFocusedComponent?.() === focusAnchor) tui.setFocus(previousFocus);
            ctx.ui.setWidget(widgetKey, undefined);
            tui.requestRender();
            resolveWidget(value);
          };
          const content = factory(tui, theme, getKeybindings() as KeybindingsManager, finishWidget, "dock");
          const sync = () => {
            if (closed) return;
            if (inWorkspace() && !overlay && focusTui.getFocusedComponent?.() === focusAnchor) overlay = tui.showOverlay(modal, overlayOptions);
            else if (!inWorkspace() && overlay) { overlay.hide(); overlay = undefined; }
            tui.requestRender();
          };
          const modal: Component & { focused?: boolean } = {
            get focused() { return content.focused; },
            set focused(value: boolean | undefined) { content.focused = !!value; },
            render: width => content.render(width),
            invalidate: () => content.invalidate(),
            handleInput: data => { content.handleInput?.(data); sync(); },
            handleMouse: event => content.handleMouse?.(event),
          };
          const widget: Component & { focused?: boolean } = {
            get focused() { return content.focused; },
            set focused(value: boolean | undefined) { content.focused = !!value; },
            render: width => overlay ? [] : content.render(width),
            invalidate: () => content.invalidate(),
            handleInput: data => { content.handleInput?.(data); sync(); },
            handleMouse: event => content.handleMouse?.(event),
          };
          // Pi retargets overlay focus ancestry when this empty anchor is removed.
          const focusAnchor: Component & { focused?: boolean } = {
            get focused() { return content.focused; },
            set focused(value: boolean | undefined) { content.focused = !!value; },
            render: () => [], invalidate() {},
            capturesViewportInput: true,
            handleInput: data => { content.handleInput?.(data); sync(); },
          };
          const anchor = tui.showOverlay(focusAnchor, { nonCapturing: true });
          tui.setFocus(focusAnchor);
          return widget;
        }, { placement: "aboveEditor" });
      }
      if (widgetSupported) selection = await widgetResult;
      else {
        if (quickEntry) ctx.ui.setWidget(widgetKey, undefined);
        selection = await ctx.ui.custom<WorkspaceSelection | undefined>(factory, { overlay: true, overlayOptions });
      }
    } finally {
      staged?.dispose();
      staged = undefined;
      restoreEditorPresentation?.();
      viewingRecords = undefined;
      refreshPreview = undefined;
      closePreview = undefined;
      updatePresentation();
    }
    if (!selection || selection.action === "close") return;
    if (controller.getSessionId() !== sessionId || controller.getGeneration() !== selection.generation) return;
    const { action, token } = selection;
    if (action === "dismiss") {
      discardNextDraft();
      controller.cancelAndDismiss();
    } else if (action === "restore") await restoreDraft(ctx);
    else if (action === "cycle") await cycleModel(ctx);
    else if (action === "optimize") {
      triggerOptimize(ctx, true);
    } else if (token && controller.isCandidateCurrent(token)) {
      if (action === "accept") acceptCandidate(ctx, token, undoKey);
      else if (action === "edit") {
        await editCandidate(ctx, token);
        if (ctx.sessionManager.getSessionId() === sessionId &&
          controller.getSessionId() === sessionId && controller.getGeneration() === selection.generation) {
          await showPreviewContent(ctx, undefined, true);
        }
      }
    }
  }

  return {
    showPreview,
    discardNextDraft,
    viewedId: () => quick?.viewedId,
    isInteracting: () => interacting,
    isViewingRecords: () => !!closePreview && !!viewingRecords?.(),
    refresh: () => refreshPreview?.(),
    close: (reason?: "idle") => closePreview?.(reason),
  };
}
