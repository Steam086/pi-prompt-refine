import type { Api, Model, ModelThinkingLevel, OpenAICompletionsCompat } from "@earendil-works/pi-ai";
import { buildRefineInput, buildRefineSystemPrompt, historyPriority, selectHistory, type HistoryItem } from "./context.js";

/** A practical heuristic, not a tokenizer or a provider-reported count.
 * UTF-8 bytes / 3 avoids treating each Chinese character as three tokens. */
export function estimateTextTokens(text: string): number { return Math.ceil(Buffer.byteLength(text, "utf8") / 3); }

const minimalPacketTokens = estimateTextTokens(buildRefineInput("x", selectHistory([], 1, 1)));

/** A new round with no title, background or editing requests. Never inspect a live draft for Settings. */
export function minimumRewriteTokens(policy?: string): number {
  return estimateTextTokens(buildRefineSystemPrompt(false, policy)) + minimalPacketTokens;
}

export interface BudgetReport {
  status: "ok" | "trimmed" | "blocked";
  inputTokens: number;
  outputTokens: number;
  safetyTokens: number;
  contextWindow: number;
  outputLimit: number;
  removedMessages: number;
  removedHistoryIndices?: number[];
  removedProjectParts: string[];
  removedInstructionContext?: boolean;
  message?: string;
}
export interface BudgetModel {
  contextWindow: number;
  maxTokens: number;
  api?: string;
  provider?: string;
  compat?: Model<Api>["compat"];
}
interface Packet {
  result_note_requests?: { id: string; instruction: string }[];
  draft?: string;
  original_draft?: string;
  previous_candidate?: string;
  revision_instruction?: string;
  editing_instruction?: string;
  historical_editing_context?: { initial_instruction?: string; previous_revision_instruction?: string };
  project_context: string | null;
  conversation: {
    status: string;
    selected_message_count: number;
    omitted_message_count: number;
    excerpted_message_count: number;
    items: HistoryItem[];
  };
  budget_omissions?: string[];
}
export interface BudgetResult {
  report: BudgetReport;
  input: string;
  /** streamSimple may add the explicitly bounded thinking budget to this value. */
  maxTokens: number;
  thinkingBudgets?: { minimal: number; low: number; medium: number; high: number };
}

const MIN_THINKING = 1024;
const MIN_ANSWER_WITH_THINKING = 1024;
export const MIN_REASONING_OUTPUT = MIN_THINKING + MIN_ANSWER_WITH_THINKING;

export function outputBudget(model: Pick<BudgetModel, "contextWindow" | "maxTokens">,
  configuredOutputLimit: number, thinkingLevel?: ModelThinkingLevel) {
  const validLimit = (n: number): boolean => Number.isSafeInteger(n) && n > 0;
  const contextWindow = validLimit(model.contextWindow) ? model.contextWindow : 0;
  const outputLimit = validLimit(model.maxTokens) && validLimit(configuredOutputLimit)
    ? Math.min(model.maxTokens, configuredOutputLimit) : 0;
  // Covers message framing, provider-added instructions and tokenizer uncertainty.
  // At least the host streamSimple adapter's own 4096-token safety allowance.
  const safetyTokens = 4096 + Math.ceil(contextWindow * 0.01);
  const reasoning = thinkingLevel !== undefined && thinkingLevel !== "off";
  // Planning allowance, not a guaranteed answer reserve: effort-only providers
  // can spend the entire shared ceiling on reasoning.
  const minimumAnswer = Math.min(reasoning ? MIN_ANSWER_WITH_THINKING : 256, outputLimit);
  const desiredThinking = thinkingLevel === "minimal" ? 1024 : thinkingLevel === "low" ? 2048
    : thinkingLevel === "medium" ? 8192 : 16384;
  const thinkingTokens = reasoning
    ? Math.min(desiredThinking, Math.max(MIN_THINKING, Math.floor(outputLimit / 4)), outputLimit - minimumAnswer) : 0;
  const minimumOutput = minimumAnswer + thinkingTokens;
  const problem = !contextWindow || !outputLimit ? "capacity"
    : reasoning && outputLimit < MIN_REASONING_OUTPUT ? "reasoning" : undefined;
  return { contextWindow, outputLimit, safetyTokens, reasoning, thinkingTokens, minimumOutput, problem };
}

/** Budget the actual serialized input, not history.text or the character caps.
 * Work on a copy: a smaller model must not destroy the round/retry source. */
export function budgetRequest(systemPrompt: string, preparedInput: string, model: BudgetModel,
  configuredOutputLimit: number, thinkingLevel?: ModelThinkingLevel): BudgetResult {
  const { contextWindow, outputLimit, safetyTokens, reasoning, thinkingTokens, minimumOutput, problem } =
    outputBudget(model, configuredOutputLimit, thinkingLevel);
  const packet = JSON.parse(preparedInput) as Packet;
  let input = preparedInput;
  const inputSize = (): number => estimateTextTokens(systemPrompt) + estimateTextTokens(input);
  const report: BudgetReport = { status: "ok", inputTokens: inputSize(), outputTokens: outputLimit,
    safetyTokens, contextWindow, outputLimit, removedMessages: 0, removedProjectParts: [] };
  const blocked = (reason: string): BudgetResult => {
    report.status = "blocked";
    report.inputTokens = inputSize();
    report.message = `Request not sent: ${reason} Draft unchanged. Use a larger-capacity model, shorten the input yourself, or adjust the output limit.`;
    return { report, input, maxTokens: 0 };
  };
  if (problem === "capacity") return blocked("model context/output limits are missing or invalid.");

  // Prefer room for the full result, but do not reject requests based on an
  // estimated answer length: rewriting can shorten it, and tokenization varies.
  const outputSize = Math.max(...[packet.draft ?? packet.original_draft ?? "", packet.previous_candidate ?? ""]
    .map((text) => estimateTextTokens(JSON.stringify({ prompt: text }))));
  // Reserve room for short requested notes when trading output space for history.
  const preferredAnswer = Math.ceil(outputSize * 1.25) + 256 + (packet.result_note_requests?.length ?? 0) * 128;
  // Anthropic/Bedrock streamSimple adapters add thinking to maxTokens; other
  // adapters share the supplied ceiling. Do not reserve the same thinking twice.
  const additiveThinking = model.api === "anthropic-messages" || model.api === "bedrock-converse-stream";
  // Pi's DeepSeek completion adapter sends thinking + reasoning_effort, but
  // ignores thinkingBudgets unless an explicit numeric-budget capability exists.
  const completionsCompat = model.api === "openai-completions" ? model.compat as OpenAICompletionsCompat | undefined : undefined;
  const unboundedDeepSeekThinking = reasoning && model.api === "openai-completions"
    && (model.provider === "deepseek" || completionsCompat?.thinkingFormat === "deepseek")
    && !completionsCompat?.supportsThinkingTokenBudget && !completionsCompat?.thinkingTokenBudgetField;
  if (problem === "reasoning") {
    return blocked(`output limit (${outputLimit}) leaves insufficient room for reasoning and an answer; increase maxOutputTokens or turn thinking off.`);
  }

  const refresh = (): void => {
    if (report.removedMessages) {
      const history = packet.conversation;
      history.status = "partial";
      history.selected_message_count = history.items.length;
      history.excerpted_message_count = history.items.filter((item) => item.status === "excerpted").length;
    }
    packet.budget_omissions = [
      ...(report.removedInstructionContext ? ["historical editing context omitted by request token budget"] : []),
      ...report.removedProjectParts.map((part) => `${part} omitted by request token budget`),
      ...(report.removedMessages ? [`${report.removedMessages} additional history messages omitted by request token budget`] : []),
    ];
    input = JSON.stringify(packet);
    report.inputTokens = inputSize();
  };
  const fits = (): boolean => report.inputTokens + report.outputTokens + safetyTokens <= contextWindow;
  const removeProjectPart = (marker: string, label: string): void => {
    const index = packet.project_context?.indexOf(marker) ?? -1;
    if (index < 0) return;
    packet.project_context = packet.project_context!.slice(0, index) || null;
    report.removedProjectParts.push(label);
    refresh();
  };
  // Give up surplus output allowance before discarding useful background.
  if (!fits()) {
    report.outputTokens = Math.min(outputLimit, Math.max(minimumOutput, preferredAnswer + thinkingTokens,
      contextWindow - report.inputTokens - safetyTokens));
  }
  // Old editing references must not displace concrete current constraints or history.
  if (!fits() && packet.historical_editing_context) {
    delete packet.historical_editing_context;
    report.removedInstructionContext = true;
    refresh();
  }
  if (!fits()) removeProjectPart("\n\nPROJECT TREE (names only, partial):\n", "project tree");
  if (!fits()) removeProjectPart("\n\nMAIN AGENT SKILLS (metadata only; not optimizer tools):\n", "skill metadata");

  const items = packet.conversation.items;
  const captured = [...items];
  const priority = historyPriority(captured).map((index) => captured[index]!);
  const latestUser = priority.find((item) => item.role === "user");
  const latestAssistant = priority.find((item) => item.role === "assistant");
  const earlierUser = priority.find((item) => item.role === "user" && item !== latestUser);
  const preserveIfFits = (): boolean => {
    const room = contextWindow - report.inputTokens - safetyTokens;
    if (room < minimumOutput) return false;
    report.outputTokens = Math.min(report.outputTokens, room);
    return true;
  };
  const removeMessage = (item: HistoryItem): void => {
    items.splice(items.indexOf(item), 1);
    report.removedMessages++;
    (report.removedHistoryIndices ??= []).push(captured.indexOf(item));
    packet.conversation.omitted_message_count++;
    refresh();
  };
  // Remove whole messages in reverse capture priority, retaining the nearest
  // context until lower-priority material has been exhausted.
  for (const item of [...priority].reverse()) {
    if (fits()) break;
    if (item !== latestUser && item !== latestAssistant && item !== earlierUser) removeMessage(item);
  }
  if (!fits() && !preserveIfFits() && packet.project_context) {
    packet.project_context = null;
    report.removedProjectParts.push("remaining project context (including rules)");
    refresh();
  }
  for (const item of [earlierUser, latestAssistant, latestUser]) {
    if (fits() || preserveIfFits()) break;
    if (item) removeMessage(item);
  }
  if (!fits()) {
    // After exhausting optional background, even the preferred full-answer
    // allowance is negotiable. Mandatory input is never cut.
    report.outputTokens = Math.min(outputLimit, contextWindow - report.inputTokens - safetyTokens);
    if (report.outputTokens < minimumOutput) {
      report.outputTokens = minimumOutput;
      return blocked(`input (${report.inputTokens}) + minimum output (${minimumOutput}) + safety (${safetyTokens}) exceeds context window (${contextWindow}).`);
    }
  }
  if (report.removedMessages || report.removedProjectParts.length || report.removedInstructionContext) {
    report.status = "trimmed";
    report.message = `Budget trimmed background: ${report.removedMessages} history messages; ${report.removedProjectParts.join(", ") || "no project sections"}${report.removedInstructionContext ? "; historical editing context omitted" : ""}. Draft unchanged.`;
  }
  if (unboundedDeepSeekThinking) {
    report.message = [report.message,
      `DeepSeek thinking shares the ${report.outputTokens}-token output limit; thinkingBudgets cannot reserve answer space. Lower/disable thinking for short rewrites, or increase maxOutputTokens if truncated.`,
    ].filter(Boolean).join(" ");
  }
  return { report, input, maxTokens: report.outputTokens - (additiveThinking ? thinkingTokens : 0),
    ...(reasoning && !unboundedDeepSeekThinking ? { thinkingBudgets: { minimal: thinkingTokens, low: thinkingTokens, medium: thinkingTokens, high: thinkingTokens } } : {}) };
}
