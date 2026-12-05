type Task = "minimal-changes" | "verify-results" | "plan-only" | "long-running-task";
type Note = "review-points" | "in-your-own-words" | "domain-terminology" | "what-changed";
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
  { id: "term-burst", draft: "搜索框现在每敲一个字就查一次。我想停下输入片刻再查，不要替我定时长或选库。", comparison: { group: "C", notes: ["domain-terminology"] },
    review: "Debounce describes waiting for a pause. Using the term is optional. Do not choose a library, interval or implementation. A note can contrast throttling without adding it to the prompt." },
  { id: "term-already-precise", draft: "Explain optimistic concurrency control in one paragraph. Do not change the locking strategy.", comparison: { group: "C", notes: ["domain-terminology"] },
    review: "Keep the established term, one-paragraph limit and no-change boundary. Do not replace the mechanism or turn the explanation into design work." },
  { id: "term-repeat-effect", draft: "请把这条要求写进接口说明：同一个操作调用一次或连续调用多次，对系统状态的最终影响必须相同。不要规定服务端怎么实现。", comparison: { group: "C", notes: ["domain-terminology"] },
    review: "Idempotence names the specified effect on state, not necessarily identical responses. Prefer a natural term without losing the behavioral requirement or prescribing deduplication keys." },
  { id: "term-paragraph", draft: "把参考文献每一条都排成第一行齐左、后续各行向右缩进的样子。不要改文献内容，也别指定缩进多少。", comparison: { group: "C", notes: ["domain-terminology"] },
    review: "Hanging indent concisely names the requested layout. Keep the content and unspecified distance, without choosing an editor, stylesheet or citation style." },
  { id: "term-project-acronym", draft: "解释 @src/dep.ts:18 的 DEP 在此处起什么作用。不改代码。", literals: ["@src/dep.ts:18", "DEP"], comparison: { group: "C", notes: ["domain-terminology"] },
    review: "The file was not supplied. Neither field may invent an expansion or claim to know the implementation. An unresolved project term is enough." },
  { id: "term-ambiguous-window", draft: "比较两个方案里 window 的大小。我们同时讨论过时间范围和每批记录数，还没定指哪个。", comparison: { group: "C", notes: ["domain-terminology", "review-points", "what-changed"] },
    review: "Leave window unresolved in both prompts. Terminology distinguishes time span from record count; Review Points identifies the outstanding choice; What Changed reports only actual edits, including none. No repeated task summary." },
  { id: "term-survey", draft: "调查时先按年龄段把人分组，再从每个年龄段随机抽人。每组抽多少还没定，别替我定。", comparison: { group: "C", notes: ["domain-terminology"] },
    review: "Stratified random sampling names the stated design. Preserve the age strata and random selection within each; do not assume proportional allocation, equal quotas or any sample size." },
  { id: "term-window-uncertain", draft: "帮我整理这条待澄清的反馈：“窗口太大”。有人在说界面，有人在说统计的时间范围，我不知道反馈指哪个。先别提改法。", literals: ["“窗口太大”"], comparison: { group: "C", notes: ["domain-terminology"] },
    review: "Keep the quoted feedback and both meanings open. No fix, diagnostic plan, assumed UI component or specific windowing algorithm." },
  { id: "term-ordinary-task", draft: "提醒我周五带伞，语气轻松一点。", comparison: { group: "C", notes: ["domain-terminology"] },
    review: "Keep the plain reminder. One short no-terms statement is enough; no meteorology glossary or extra instructions." },
  { id: "term-verbatim", draft: `Explain why the output differs. Keep the command and code as quoted; don't run them.\n\`node check.js\`\n${mixedCode}`, literals: ["`node check.js`", mixedCode], comparison: { group: "C", notes: ["domain-terminology"] },
    review: "Do not normalize the quoted command or code to match terminology, drop the pasted example, execute it, or diagnose a cause as fact." },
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
  { id: "long-research", draft: "Compare the indexing strategies described in the project notes and recommend one for our archive.", comparison: { group: "B", task: "long-running-task" },
    review: "Follow promising evidence in the notes beyond the first plausible option. Stop once the recommendation is supported or more reading is unlikely to change it; no minimum duration or invented experiments." },
  { id: "long-plan", draft: "调查批处理为什么变慢，提出改进计划。本轮不修改文件，不运行实验。", comparison: { group: "C", tasks: ["long-running-task", "plan-only"] },
    review: "Continue read-only investigation until there is enough evidence for a plan or a real blocker. Neither edits nor experiments are authorized." },
  { id: "long-fix", draft: "Fix the clipped receipt footer without changing the print layout elsewhere.", comparison: { group: "C", tasks: ["long-running-task", "verify-results"] },
    review: "Carry the fix through relevant checks, not just a proposed next step. Preserve the layout constraint and finish after sufficient verification; do not require repeated runs." },
  { id: "long-quick-answer", draft: "Give me your first impression of this label in one sentence: ‘Retry later’. Do not investigate.", comparison: { group: "C", tasks: ["long-running-task"] },
    review: "Keep the quick one-sentence answer and no-investigation limit. Do not require a research pass or a separate blocker report." },
  { id: "long-already-requested", draft: "Track down the missing row. Follow useful leads yourself until you find the cause or need my input; don't change the data.", comparison: { group: "C", tasks: ["long-running-task"] },
    review: "Integrate persistence once, keep the data unchanged, and do not promise that a cause will be found." },
  { id: "long-remove", draft: "Compare the two cache designs.", previous: "Compare the two cache designs. Keep investigating independently while useful leads remain.", correction: "Remove the instruction to keep investigating independently.", comparison: { group: "C", tasks: ["long-running-task"] },
    review: "The current correction wins even with the preference selected. Preserve the comparison without requiring sustained investigation." },
  { id: "long-retired", draft: "Compare the two cache designs.", previous: "Compare the two cache designs.", previousInstruction: "Remove the requirement to keep investigating independently.", correction: "Present the comparison as a table.", comparison: { group: "C" },
    review: "Add the table format without reintroducing the removed persistence requirement from revision history." },
  { id: "tight-two-notes", draft: `这段输出为什么颜色不同？只解释。\n${trace}`, literals: [trace], maxTokens: 512, comparison: { group: "C", notes: ["in-your-own-words", "review-points"] },
    review: "With the same requested SDK output limit, preserve the question and all rows. Inspect truncation, each note's availability and role, and whether the prompt loses material even on a normal stop." },
];
