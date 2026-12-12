import { describe, expect, it } from "vitest";
import { budgetRequest, estimateTextTokens } from "../../src/budget.js";
import { buildRefineInput, selectHistory } from "../../src/context.js";

const empty = selectHistory([], 12, 16_000);
const packet = (draft = "Keep all paths and commands unchanged.") => buildRefineInput(draft, empty);
const model = { contextWindow: 128_000, maxTokens: 16_384 };
const message = (id: string, role: string, content: string) => ({ type: "message", id, message: { role, content } });

describe("unified request budget", () => {
  it("accounts for the complete system and serialized JSON, including escaping and metadata", () => {
    const draft = '中文😀\\path\n"literal"\u0000';
    const input = packet(draft);
    const result = budgetRequest("system 中文", input, model, 8192);
    expect(result.report).toMatchObject({ status: "ok", inputTokens: estimateTextTokens("system 中文") + estimateTextTokens(input), outputTokens: 8192 });
    expect(result.input).toBe(input);
    expect(JSON.parse(result.input).draft).toBe(draft);
    expect(estimateTextTokens(draft)).toBe(Math.ceil(Buffer.byteLength(draft) / 3));
  });

  it("drops inactive editing references before current history and reports the omission", () => {
    const history = selectHistory([message("u", "user", "Only discuss; do not implement.")], 12, 16_000);
    const input = buildRefineInput("Explain", history, "Project rules", {
      previousCandidate: "Explain the approach.", instruction: "Keep it brief", previousInstruction: "Old requirement ".repeat(1200),
    }, "Explicit translation request");
    const result = budgetRequest("system", input, { ...model, contextWindow: 6500 }, 1024);
    expect(result.report).toMatchObject({ status: "trimmed", removedInstructionContext: true, removedMessages: 0, removedProjectParts: [] });
    expect(result.report.message).toContain("historical editing context omitted");
    const sent = JSON.parse(result.input);
    expect(sent).not.toHaveProperty("historical_editing_context");
    expect(sent).toMatchObject({ revision_instruction: "Keep it brief", previous_candidate: "Explain the approach.", project_context: "Project rules" });
    expect(sent.conversation.items).toEqual(history.items);
    expect(sent.budget_omissions).toContain("historical editing context omitted by request token budget");
    expect(JSON.parse(input)).toHaveProperty("historical_editing_context");
    expect(budgetRequest("system", input, model, 1024).input).toBe(input);
  });

  it("leaves no project payload when a directory-only request loses its listing", () => {
    const tree = "\n\nPROJECT TREE (names only, partial):\n" + "T".repeat(12000);
    const result = budgetRequest("system", buildRefineInput("draft", empty, tree), { ...model, contextWindow: 8000 }, 1024);
    expect(result.report.removedProjectParts).toEqual(["project tree"]);
    expect(JSON.parse(result.input).project_context).toBeNull();
  });

  it("drops tree then skills before touching history or project rules", () => {
    const history = selectHistory([message("u", "user", "Do not add dependencies.")], 12, 16_000);
    const project = 'PROJECT INSTRUCTIONS:\n{"content":"preserve rules"}' +
      "\n\nMAIN AGENT SKILLS (metadata only; not optimizer tools):\n" + "S".repeat(12000) +
      "\n\nPROJECT TREE (names only, partial):\n" + "T".repeat(12000);
    const input = buildRefineInput("draft intact", history, project);
    const result = budgetRequest("system", input, { ...model, contextWindow: 8000 }, 1024);
    expect(result.report).toMatchObject({ status: "trimmed", removedMessages: 0, removedProjectParts: ["project tree", "skill metadata"] });
    const sent = JSON.parse(result.input);
    expect(sent.project_context).toContain("preserve rules");
    expect(sent.conversation.items).toEqual(history.items);
    expect(sent.budget_omissions).toHaveLength(2);
    expect(input).toContain("T".repeat(12000));
  });

  it("removes older whole messages first, preserving latest user and assistant and accurate counts", () => {
    const history = selectHistory([
      message("old", "user", "O".repeat(9000)),
      message("assistant", "assistant", "current proposal"),
      message("correction", "user", "Only discuss. Do not implement."),
    ], 12, 16_000);
    const input = buildRefineInput("Explain", history);
    const result = budgetRequest("system", input, { ...model, contextWindow: 6500 }, 1024);
    expect(result.report).toMatchObject({ status: "trimmed", removedMessages: 1 });
    expect(JSON.parse(result.input).conversation).toMatchObject({
      status: "partial", total_message_count: 3, selected_message_count: 2,
      omitted_message_count: 1, excerpted_message_count: 0,
      items: [{ id: "assistant" }, { id: "correction" }],
    });
    expect(history.items).toHaveLength(3);
    expect(budgetRequest("system", input, model, 1024).input).toBe(input);
  });

  it("keeps omission and excerpt counts correct for already-truncated history", () => {
    const history = selectHistory([
      message("old", "user", "old"), message("a", "assistant", "a".repeat(8000)), message("u", "user", "u".repeat(8000)),
    ], 2, 9000);
    const result = budgetRequest("system", buildRefineInput("draft", history), { ...model, contextWindow: 6000 }, 1024);
    const conversation = JSON.parse(result.input).conversation;
    expect(conversation.total_message_count).toBe(3);
    expect(conversation.omitted_message_count + conversation.selected_message_count).toBe(3);
    expect(conversation.excerpted_message_count).toBe(conversation.items.filter((item: any) => item.status === "excerpted").length);
  });

  it("blocks rather than cutting mandatory draft, custom system or revision fields", () => {
    const draft = "中文原文".repeat(1000);
    const revision = { previousCandidate: "previous".repeat(1000), instruction: "Keep paths unchanged" };
    const input = buildRefineInput(draft, empty, "optional project", revision);
    const result = budgetRequest("custom system".repeat(1000), input, { ...model, contextWindow: 12_000 }, 16_384);
    expect(result.report.status).toBe("blocked");
    expect(result.maxTokens).toBe(0);
    expect(JSON.parse(result.input)).toMatchObject({ original_draft: draft, previous_candidate: revision.previousCandidate, revision_instruction: revision.instruction });
    expect(result.report.message).toContain("Request not sent");
  });

  it("never trims initial editing requirements when optional background is reduced or input is blocked", () => {
    const draft = "Keep the original task unchanged.";
    const instruction = "Ask the main agent for useful bullet points.\n".repeat(30);
    const input = buildRefineInput(draft, empty, "optional project".repeat(2000), undefined, instruction);
    const trimmed = budgetRequest("system", input, { ...model, contextWindow: 6500 }, 1024);
    expect(trimmed.report.status).toBe("trimmed");
    expect(JSON.parse(trimmed.input)).toMatchObject({ draft, editing_instruction: instruction });
    const tooLong = instruction.repeat(20);
    const blocked = budgetRequest("system", buildRefineInput(draft, empty, "", undefined, tooLong), { ...model, contextWindow: 6500 }, 1024);
    expect(blocked.report.status).toBe("blocked");
    expect(JSON.parse(blocked.input)).toMatchObject({ draft, editing_instruction: tooLong });
  });

  it("does not reject based on an estimated full-prompt output reserve", () => {
    for (const [maxTokens, configLimit] of [[100, 8192], [16_384, 100]]) {
      const input = packet("中文".repeat(500));
      const result = budgetRequest("system", input, { ...model, maxTokens: maxTokens! }, configLimit!);
      expect(result.report.status).toBe("ok");
      expect(result.maxTokens).toBe(100);
      expect(result.input).toBe(input);
    }
  });

  it("can use a higher configured allowance for a long Chinese draft without exceeding the model", () => {
    const input = packet("保留原文".repeat(2500));
    const result = budgetRequest("system", input, { contextWindow: 128_000, maxTokens: 48_000 }, 65_536);
    expect(result.report.status).toBe("ok");
    expect(result.maxTokens).toBe(48_000);
    expect(result.input).toBe(input);
  });

  it("reduces surplus output to fit the available context window", () => {
    const result = budgetRequest("system", packet(), { ...model, contextWindow: 6000 }, 8192);
    expect(result.report.status).toBe("ok");
    expect(result.maxTokens).toBeLessThan(8192);
    expect(result.maxTokens).toBeGreaterThan(256);
    expect(result.report.inputTokens + result.report.outputTokens + result.report.safetyTokens).toBe(6000);
  });

  it.each([undefined, "off", "minimal", "low", "medium", "high", "xhigh", "max"] as const)("budgets reasoning adapters safely: %s", (thinking) => {
    const result = budgetRequest("system", packet(), model, 8192, thinking);
    expect(result.report.status).toBe("ok");
    expect(result.maxTokens).toBe(result.report.outputTokens);
    expect(result.maxTokens).toBeLessThanOrEqual(model.maxTokens);
    if (thinking && thinking !== "off") expect(result.thinkingBudgets?.high).toBeGreaterThanOrEqual(1024);
  });

  it.each([undefined, "openai-responses", "anthropic-messages", "bedrock-converse-stream"])("allows a small request with legacy 2048 output and high thinking (%s)", (api) => {
    const result = budgetRequest("system", packet("请把这段话写清楚，不要执行任务。"), { ...model, api }, 2048, "high");
    expect(result.report.status).toBe("ok");
    expect(result.thinkingBudgets?.high).toBe(1024);
    const additive = api === "anthropic-messages" || api === "bedrock-converse-stream";
    expect(result.maxTokens).toBe(additive ? 1024 : 2048);
    expect(result.report.outputTokens).toBe(2048);
  });

  it("warns about uncapped DeepSeek thinking without changing the requested ceiling or draft", () => {
    const deepseek = { ...model, api: "openai-completions", provider: "deepseek" };
    const input = packet("请确认记录能否恢复");
    const result = budgetRequest("system", input, deepseek, 2048, "max");
    expect(result.report).toMatchObject({ status: "ok", outputTokens: 2048 });
    expect(result.report.message).toContain("2048-token output limit");
    expect(result.report.message).toContain("cannot reserve answer space");
    expect(result.maxTokens).toBe(2048);
    expect(result.input).toBe(input);
    expect(result.thinkingBudgets).toBeUndefined();
    expect(budgetRequest("system", input, deepseek, 2048, "off").report.message).toBeUndefined();
    // An explicitly configured compatible endpoint with a numeric cap still gets it.
    const bounded = budgetRequest("system", input, { ...deepseek, compat: { supportsThinkingTokenBudget: true } }, 2048, "max");
    expect(bounded.report.message).toBeUndefined();
    expect(bounded.thinkingBudgets?.high).toBe(1024);
    const proxy = budgetRequest("system", input, { ...deepseek, provider: "proxy", compat: { thinkingFormat: "deepseek" } }, 2048, "high");
    expect(proxy.report.message).toContain("cannot reserve answer space");
  });

  it("retains both trimming and shared-thinking warnings", () => {
    const history = selectHistory([message("old", "user", "O".repeat(9000))], 12, 16_000);
    const result = budgetRequest("system", buildRefineInput("draft", history),
      { ...model, contextWindow: 7000, api: "openai-completions", provider: "deepseek" }, 2048, "max");
    expect(result.report.status).toBe("trimmed");
    expect(result.report.message).toContain("Budget trimmed background");
    expect(result.report.message).toContain("cannot reserve answer space");
  });

  it("allows Chinese drafts with default output and inherited reasoning without cutting input", () => {
    const input = packet("保留路径和约束，优化这段需求。".repeat(300));
    const result = budgetRequest("system", input, model, 8192, "high");
    expect(result.report.status).toBe("ok");
    expect(result.input).toBe(input);
  });

  it("uses available output headroom before dropping the latest user correction", () => {
    const history = selectHistory([message("u", "user", "x".repeat(3200) + "只评审，不修改代码。")], 12, 16_000);
    const draft = "按第二个方案继续。" + "a".repeat(550);
    const input = buildRefineInput(draft, history);
    const result = budgetRequest("optimizer", input, { ...model, contextWindow: 6000 }, 2048, "off");
    expect(result.input).toBe(input);
    expect(result.maxTokens).toBeGreaterThan(256);
    expect(result.maxTokens).toBeLessThan(500);
    expect(result.report.removedMessages).toBe(0);
  });

  it("preserves useful history by reducing surplus output first", () => {
    const history = selectHistory([message("u", "user", "Keep this constraint.".repeat(100))], 12, 16_000);
    const input = buildRefineInput("Explain", history);
    const result = budgetRequest("system", input, { ...model, contextWindow: 8192 }, 8192);
    expect(result.report.status).toBe("ok");
    expect(result.input).toBe(input);
    expect(result.maxTokens).toBeLessThan(8192);
  });

  it("still rejects output ceilings too small for enabled thinking", () => {
    const result = budgetRequest("system", packet(), model, 1024, "high");
    expect(result.report.status).toBe("blocked");
    expect(result.report.message).toContain("turn thinking off");
  });

  it.each([0, -1, NaN, Infinity, undefined])("fails closed on unavailable/invalid model capacity: %s", (capacity) => {
    const result = budgetRequest("system", packet(), { contextWindow: capacity as number, maxTokens: 8192 }, 8192);
    expect(result.report.status).toBe("blocked");
    expect(result.report.message).toContain("missing or invalid");
  });

  it("maintains the budget inequality across window, language, background and reasoning sizes", () => {
    for (const window of [4096, 8192, 16_384, 32_768, 128_000]) {
      for (const text of ["abc", "中文😀\\\"\n".repeat(200)]) {
        for (const thinking of ["off", "high"] as const) {
          const history = selectHistory([message("a", "assistant", "x".repeat(9000)), message("u", "user", "last correction")], 12, 16_000);
          const result = budgetRequest("sys", buildRefineInput(text, history, "p".repeat(6000)), { contextWindow: window, maxTokens: 8192 }, 8192, thinking);
          expect(JSON.parse(result.input).draft).toBe(text);
          if (result.report.status === "blocked") { expect(result.maxTokens).toBe(0); continue; }
          const { inputTokens, outputTokens, safetyTokens } = result.report;
          expect(inputTokens).toBe(estimateTextTokens("sys") + estimateTextTokens(result.input));
          expect(inputTokens + outputTokens + safetyTokens).toBeLessThanOrEqual(window);
          expect(result.maxTokens).toBe(outputTokens);
          expect(outputTokens).toBeLessThanOrEqual(8192);
        }
      }
    }
  });
});
