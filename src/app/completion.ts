import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { AssistantMessage, UserMessage } from "@earendil-works/pi-ai";
import type { ConfigReader } from "../config.js";
import type { RefineController } from "../controller.js";
import type { RefineRequest, RefineCompletion } from "../request-types.js";
import { appendSessionTitleRule, buildRefineInput, parseRefineOutput, runInstructions } from "../context.js";
import { preserveDroppedTuiReference } from "../reference-preservation.js";
import { budgetRequest } from "../budget.js";
import { assembleProjectContext, collectDirectoryContext, type TreeSnapshot } from "../project-context.js";
import { readRunUsage } from "../usage.js";
import { displayModel, resolveAvailableModel, type ModelRegistryLookup } from "./model-utils.js";
import { directoryJobKeys, type createContextJobs } from "./context-jobs.js";
import { finalResponseText, isTransportError } from "./provider-response.js";
import { t } from "../i18n/index.js";

type CompletionContext = { sessionManager: Pick<ExtensionContext["sessionManager"], "getSessionId">;
  modelRegistry: ModelRegistryLookup & Pick<ExtensionContext["modelRegistry"], "isUsingOAuth" | "streamSimple"> };
interface CompletionDependencies<Context extends CompletionContext> {
  readConfig: ConfigReader<"maxOutputTokens" | "projectContext">;
  getContext(): Context | undefined;
  getSessionId(): string | undefined;
  canNameSession(ctx: Context): boolean;
  directorySnapshot: ReturnType<typeof createContextJobs>["directorySnapshot"];
  capturePreparedInput: RefineController["capturePreparedInput"];
  captureBudget: RefineController["captureBudget"];
  onOptimizerRequest(request: RefineRequest): void;
  onOptimizerResponse(request: RefineRequest): void;
  reportProject(ctx: Context, request: RefineRequest, warnings: string[], referencedDirectoryCount: number): void;
  notify(ctx: Context, message: string, type?: "info" | "warning" | "error"): void;
  notifyIfSameSession(sessionId: string, message: string): void;
}

export function createCompletion<Context extends CompletionContext>({ readConfig, getContext, getSessionId, canNameSession, directorySnapshot,
  capturePreparedInput, captureBudget, onOptimizerRequest, onOptimizerResponse, reportProject, notify, notifyIfSameSession }: CompletionDependencies<Context>) {
  return async (request: RefineRequest, signal: AbortSignal): Promise<RefineCompletion> => {
    const ctx = getContext();
    if (!ctx || ctx.sessionManager.getSessionId() !== request.sessionId || getSessionId() !== request.sessionId) {
      throw new Error(t("Execution context unavailable or stale"));
    }
    const selection = resolveAvailableModel(ctx.modelRegistry, request.model);
    if (selection.kind !== "available") {
      const ref = displayModel(request.model);
      throw new Error(selection.kind === "unknown" ? `Unknown model ${ref}` : `Model is not currently available: ${ref}`);
    }
    const { model } = selection;

    // Freeze runtime limits before asynchronous directory collection. Settings
    // changes must not alter a request that has already started.
    const { maxOutputTokens: outputLimit, projectContext } = readConfig();
    const { notes, promptInstruction } = runInstructions(request.editingInstruction, request.preferences, request.revision, request.temporaryInstruction);
    let projectText = "";
    let diagnostics = request.projectDiagnostics;
    const projectConfig = request.project?.config ?? projectContext;
    if (request.project && request.preparedInput === undefined) {
      // History gates only the default tree; explicit @directories are independent.
      const project = request.project;
      const { source, baseKey, referenceKey } = directoryJobKeys(request);
      // Reserve fixed shares so a frozen default tree and prompt-specific references
      // cannot double the configured per-request listing budgets. Both scopes run
      // under the same wall-clock collection deadline (in parallel).
      const sharedTreeBudget = !request.history.text && projectConfig.tree.enabled && projectConfig.referencedDirectories.enabled;
      const directoryConfig = sharedTreeBudget ? { ...projectConfig, tree: { ...projectConfig.tree,
        maxChars: Math.max(0, Math.floor((projectConfig.tree.maxChars - 2) / 2)),
        maxEntries: Math.floor(projectConfig.tree.maxEntries / 2),
        maxScannedEntries: Math.floor(projectConfig.tree.maxScannedEntries / 2),
      } } : projectConfig;
      const [base, references] = await Promise.all([
        directorySnapshot(baseKey, (sharedSignal) => collectDirectoryContext(project.cwd, "", directoryConfig, !request.history.text, sharedSignal)),
        directorySnapshot(referenceKey, (sharedSignal) => collectDirectoryContext(project.cwd, source, directoryConfig, false, sharedSignal)),
      ]);
      const tree: TreeSnapshot = { text: [base.text, references.text].filter(Boolean).join("\n\n"),
        warnings: [...new Set([...base.warnings, ...references.warnings])], referencedDirectoryCount: references.referencedDirectoryCount };
      if (signal.aborted) throw new Error(t("Context collection cancelled"));
      const assembled = assembleProjectContext(request.project.snapshot, tree, projectConfig);
      projectText = assembled.text;
      const sources = [...references.directorySources ?? []];
      if (base.text) sources.push({ name: t("Working directory tree"), status: base.warnings.length ? "excerpted" : "complete" });
      diagnostics = { warnings: assembled.warnings, referencedDirectoryCount: assembled.includesTree ? tree.referencedDirectoryCount ?? 0 : 0,
        directories: { sources, included: assembled.includesTree } };
      reportProject(ctx, request, assembled.warnings, diagnostics.referencedDirectoryCount);
    }

    const preparedInput = request.preparedInput ?? buildRefineInput(request.draft, request.history, projectText, request.revision, request.editingInstruction, request.preferences, request.temporaryInstruction);
    if (signal.aborted) throw new Error(t("Request cancelled"));
    capturePreparedInput(request.requestId, request.generation, preparedInput, diagnostics);
    const generateTitle = canNameSession(ctx);
    const systemPrompt = generateTitle ? appendSessionTitleRule(request.systemPrompt) : request.systemPrompt;
    const budget = budgetRequest(systemPrompt, preparedInput, model, outputLimit, request.thinkingLevel);
    const blocked = budget.report.status === "blocked";
    captureBudget(request.requestId, request.generation, budget.report, blocked ? undefined : budget.input);
    if (budget.report.message && getSessionId() === request.sessionId && !signal.aborted) {
      notify(ctx, `⚠ Refine #${request.recordId}: ${budget.report.message}`, "warning");
    }
    if (blocked) return { text: "", stopReason: "budget" };
    if (signal.aborted) throw new Error(t("Request cancelled"));
    const userMessage: UserMessage = {
      role: "user",
      content: [{ type: "text", text: budget.input }],
      timestamp: Date.now(),
    };
    const usageOptions = {
      hasPricing: [model.cost?.input, model.cost?.output, model.cost?.cacheRead, model.cost?.cacheWrite].some((rate) => typeof rate === "number" && rate > 0),
      subscription: ctx.modelRegistry.isUsingOAuth(model),
    };
    let response: AssistantMessage;
    let httpStatus: number | undefined;
    try {
      onOptimizerRequest(request);
      response = await ctx.modelRegistry.streamSimple(
        model,
        { systemPrompt, messages: [userMessage], tools: [] },
        {
          signal,
          onResponse: ({ status }) => { httpStatus = status; onOptimizerResponse(request); },
          maxTokens: budget.maxTokens,
          ...(budget.thinkingBudgets ? { thinkingBudgets: budget.thinkingBudgets } : {}),
          ...(request.thinkingLevel && request.thinkingLevel !== "off" ? { reasoning: request.thinkingLevel } : {}),
        },
      ).result();
    } catch (error) {
      if (isTransportError(error, httpStatus)) return { text: "", stopReason: "network" };
      throw error;
    }
    const stopReason = response.stopReason === "error" && isTransportError(response.errorMessage, httpStatus) ? "network"
      : response.content.some((block) => block.type === "toolCall") ? "toolUse" : response.stopReason;
    const parsed = stopReason === "stop" ? parseRefineOutput(finalResponseText(response.content), notes) : undefined;
    const guarded = parsed && !request.revision ? preserveDroppedTuiReference(request.draft, parsed.text, promptInstruction) : undefined;
    if (guarded?.restored && !signal.aborted) notifyIfSameSession(request.sessionId,
      `Refine #${request.recordId} omitted most of a pasted TUI reference. Original draft kept; review the result before accepting.`);
    const unchangedPrompt = request.revision?.resultNotes && !promptInstruction ? request.revision.previousCandidate : undefined;
    return {
      text: parsed ? unchangedPrompt ?? guarded?.text ?? parsed.text : "",
      additional: guarded?.restored ? parsed?.additional?.map(({ name }) => ({ name })) : parsed?.additional,
      title: generateTitle && !guarded?.restored ? parsed?.title : undefined,
      invalidOutput: stopReason === "stop" && !parsed,
      stopReason,
      usage: readRunUsage(response.usage, usageOptions),
    };
  };
}
