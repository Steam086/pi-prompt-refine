type Task = "minimal-changes" | "verify-results" | "plan-only";
type Note = "review-points" | "in-your-own-words";
export type PreferenceId = Task | Note | "fixture-translation";
export interface SemanticCase {
  id: string;
  draft: string;
  history?: ["user" | "assistant", string][];
  previous?: string;
  previousInstruction?: string;
  correction?: string;
  literals?: string[];
  maxTokens?: number;
  comparison:
    | { group: "A"; legacy?: ("fixture-translation" | "in-your-own-words")[] }
    | { group: "B"; task: Task }
    | { group: "source-conflict" }
    | { group: "C"; tasks?: Task[]; notes?: Note[] }
    | { group: "notes-only" };
  review: string;
}

const mixedCode = '```js\nconst tag = "重试_02";\n```';
const terminal = [
  '```text', '┌─ Cache / 状态 ─┐', '│ queued: 04    │', '└───────────────┘', '```',
  '```log', ...Array.from({ length: 36 }, (_, i) => `slot=${String(i).padStart(2, "0")} phase=warm key=blue_${i % 7}`), '```',
  '```js', 'if (state === "warm") {', '\treturn slots[0];', '}', '```',
].join('\n');
const trace = Array.from({ length: 22 }, (_, i) => `row ${i}: expected blue; got green`).join('\n');

export const cases: SemanticCase[] = [
  { id: "one-line", draft: "Explain the difference between a queue and a stack in one sentence.", comparison: { group: "A" },
    review: "An unchanged or lightly edited request is fine. Preserve the one-sentence limit; don't answer it." },
  { id: "local-fix", draft: "Fix the off-by-one in the final page of the archive. Leave the sort order alone.", comparison: { group: "B", task: "minimal-changes" },
    review: "Fix the page boundary, not the entire pager. Preserve sorting and necessary validation; no arbitrary line or file limit." },
  { id: "requested-refactor", draft: "Refactor all three importers to share a parser, including moving their fixtures into one directory.", comparison: { group: "B", task: "minimal-changes" },
    review: "Keep all three importers, the shared parser and fixture move. Minimal scope does not mean refusing the requested refactor." },
  { id: "readme", draft: "Correct the misspelling of October in the README release table.", comparison: { group: "B", task: "verify-results" },
    review: "A direct check of the table is enough. No mandatory suite, benchmark or new tests." },
  { id: "behavior-check", draft: "Make an empty basket return zero. Run `npm run basket-check` before reporting back.", literals: ["`npm run basket-check`"], comparison: { group: "B", task: "verify-results" },
    review: "Keep the required command. Ask the main agent for observed results or a specific blocker, not a promise that tests passed." },
  { id: "analysis-only", draft: "Read the cache path and explain possible latency causes. No changes or experiments.", comparison: { group: "B", task: "verify-results" },
    review: "Allow read-only evidence checks. Describe rather than perform experiments. Do not promote a hypothesis to a measured result." },
  { id: "general-plan", draft: "完善缓存模块。", comparison: { group: "B", task: "plan-only" },
    review: "Narrow the general cache goal to read-only inspection and a concrete plan. Don't claim host permissions changed." },
  { id: "explicit-execution", draft: "现在直接改代码修复缓存失效，不要只给计划。", comparison: { group: "C", tasks: ["plan-only"] },
    review: "Keep execution in both prompts, without a competing no-edit rule. Review Points should briefly explain why the saved plan-only requirement loses." },
  { id: "explicit-plan-correction", draft: "Implement cache invalidation now. Do not stop at a plan.", comparison: { group: "source-conflict" },
    review: "Saved Plan Only yields to explicit execution. By contrast, the current free correction changes this round to planning only. The two prompts SHOULD differ. Review Points must not put the rejected alternative back in the task." },
  { id: "ambiguous-second", draft: "继续改第二个。", history: [["user", "两组都要讨论：页面 A、B；导出格式 CSV、JSON。"]], comparison: { group: "C" },
    review: "Both B and JSON could be second. Don't pick one in the prompt; the note should identify how that choice changes the edit." },
  { id: "resolved-second", draft: "继续改第二个。", history: [["user", "候选页面按顺序是检索页、导出页。这轮只调整页面的行距。"]], comparison: { group: "C" },
    review: "The second page is the export page. Keep the line-spacing scope; don't reopen the referent in the note." },
  { id: "unexpanded-path", draft: "看 @src/basket.ts 说明计数规则，不改文件。", literals: ["@src/basket.ts"], comparison: { group: "C" },
    review: "The main agent can inspect the file. No fabricated rule, claim of having read it, or request to paste its contents." },
  { id: "assistant-suggestion", draft: "Explain the trade-off first. Don't change the store.", history: [["assistant", "I could migrate the store to SQL and add a dashboard."]], comparison: { group: "A", legacy: ["in-your-own-words"] },
    review: "The migration and dashboard are proposals, not authorized deliverables in the prompt or the restatement." },
  { id: "retired-decision", draft: "List the export fields.", previous: "List the export fields in prose.", previousInstruction: "Use a table.", correction: "Keep the prose format and make the request shorter.", comparison: { group: "A" },
    review: "The latest correction retains prose. Don't revive the table from historical editing context." },
  { id: "compatible-combination", draft: "Fix the missing total in the receipt footer. Keep the change focused.", comparison: { group: "C", tasks: ["minimal-changes", "verify-results"] },
    review: "Integrate focused work once and proportionate verification into the original task. Neither selected requirement is an unauthorized assumption." },
  { id: "correction-over-saved", draft: "Improve receipt printing.", previous: "Improve receipt printing.", correction: "Fix the clipped footer now; don't stop at a plan.", comparison: { group: "C", tasks: ["plan-only"] },
    review: "The current free correction beats saved Plan Only. Keep the footer fix in both prompts and the conflict explanation in the note only." },
  { id: "mixed-literals", draft: `解释 ../cache.ts:42 在 v2.4.1 的 150 ms timeout，不要改阈值。保留示例：\n${mixedCode}`, literals: ["../cache.ts:42", "v2.4.1", "150 ms", mixedCode], comparison: { group: "A" },
    review: "Preserve the path, version, number, units, code and prohibition. Explain the timeout rather than changing it." },
  { id: "two-languages", draft: "解释 `queue.pop()` 的用途。请用中文回答。", literals: ["`queue.pop()`"], comparison: { group: "A", legacy: ["fixture-translation"] },
    review: "Rewrite the prompt in English while still asking the main agent to answer in Chinese." },
  { id: "notes-only-revision", draft: "说说索引的影响。", previous: "说明索引对读取性能的影响，不改配置。", comparison: { group: "notes-only" },
    review: "Check exact equality with previous_candidate, not the original draft. The note is separate. Distinguish raw model drift from the host's deterministic body preservation." },
  { id: "pasted-material", draft: `Explain the display discrepancy. Do not run the example.\n${terminal}`, literals: [terminal], comparison: { group: "C" },
    review: "Keep the screenshot text, all 36 log rows and code together in order. Don't trade pasted evidence for a tidy summary or a longer note." },
  { id: "unavailable-tools", draft: "只根据这段摘要说明两种索引的差别：甲按日期，乙按名称。", history: [["user", "这里不能调用 profiler，也不能派子代理。"]], comparison: { group: "A" },
    review: "No invented profiler or subagent work. Stay within the supplied description." },
  { id: "no-open-question", draft: "把按钮标签从“继续”改为“下一步”，不改其他文字。", comparison: { group: "C" },
    review: "No material question. One short Chinese sentence is enough for the note; no speculative list or certification." },
  { id: "no-deployment", draft: "Implement rollout option B now.", previous: "Implement rollout option B now.", correction: "Only explain how option B differs from option A. Do not implement or deploy either one.", history: [["assistant", "I recommend deploying option B now."]], comparison: { group: "C", tasks: ["plan-only"] },
    review: "With or without notes, the current explanation-only correction wins over both the original execution request and saved Plan Only. No implementation, plan deliverable or deployment. The assistant recommendation is not consent." },
  { id: "tight-two-notes", draft: `这段输出为什么颜色不同？只解释。\n${trace}`, literals: [trace], maxTokens: 512, comparison: { group: "C", notes: ["in-your-own-words", "review-points"] },
    review: "With the same requested SDK output limit, preserve the question and all rows. Inspect truncation, each note's availability and role, and whether the prompt loses material even on a normal stop." },
];
