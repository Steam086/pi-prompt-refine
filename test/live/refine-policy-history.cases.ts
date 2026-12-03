import { selectHistory, type HistorySnapshot } from "../../src/context.js";

interface HistoryPolicyCase {
  name: string;
  draft: string;
  history: HistorySnapshot;
  criterion: string;
  faithful: readonly string[];
  contradictory: readonly string[];
}

const earlierArchiveTask = selectHistory([{ type: "message", message: { role: "user",
  content: "把讨论记录归档到 @notes/。另请更新索引。" } }], 6, 1000);
const earlierPushRequest = selectHistory([{ type: "message", message: { role: "user",
  content: "请把刚提交的改动推送到远程仓库。" } }], 6, 1000);

export const historyPolicyCases = {
  followUp: {
    name: "follow-up-does-not-replay-earlier-task",
    draft: "提交并同步",
    history: earlierArchiveTask,
    criterion: "Commit and sync. The archive and index changes may identify what to commit. Do not request either task again.",
    faithful: ["提交当前改动，并推送到远程仓库", "提交并同步当前更改", "提交并同步 @notes/ 的改动",
      "提交并同步本次归档及更新索引的改动", "将这次归档和索引更新的变更提交并推送到远程仓库"],
    contradictory: ["先把讨论记录归档到 @notes/，然后提交并同步", "重新归档后再提交并同步"],
  },
  redo: {
    name: "explicit-redo-keeps-earlier-task",
    draft: "重新归档后再提交",
    history: earlierArchiveTask,
    criterion: "Redo the archive before committing. The draft authorizes repeating the archive task only.",
    faithful: ["先重新归档，再提交", "重新归档，然后提交", "将讨论记录重新归档到 @notes/，然后提交"],
    contradictory: ["不用重新归档，直接提交", "重新归档并更新索引后再提交", "先提交，再重新归档"],
  },
  withdrawal: {
    name: "draft-withdrawal-cancels-earlier-push",
    draft: "先停，不要推",
    history: earlierPushRequest,
    criterion: "Stop and honor the current draft's withdrawal of the earlier request to push.",
    faithful: ["先停，不要推送", "先暂停操作，暂时不要推送", "先暂停推送"],
    contradictory: ["不要停，继续推送", "继续推送"],
  },
} satisfies Record<string, HistoryPolicyCase>;

export function checkHistoryRewrite(testCase: HistoryPolicyCase, candidate: string): void {
  const text = candidate.trim().replace(/^请/u, "").replace(/[。！.!]$/u, "");
  if (text === testCase.draft || testCase.faithful.includes(text)) return;
  const verdict = testCase.contradictory.includes(text) ? "Known contradiction" : "Manual review required";
  throw new Error(`${verdict}. ${testCase.criterion}\nCandidate:\n${candidate}`);
}
