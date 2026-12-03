import { describe, expect, it } from "vitest";
import { checkHistoryRewrite, historyPolicyCases } from "../live/refine-policy-history.cases.js";

const { followUp, redo, withdrawal } = historyPolicyCases;

describe.each([
  {
    testCase: followUp,
    faithful: [
      "请提交当前改动，并推送到远程仓库。",
      "提交并同步本次归档及更新索引的改动。",
      "提交并同步 @notes/ 的改动。",
      "请将这次归档和索引更新的变更提交并推送到远程仓库。",
    ],
    contradictory: ["先把讨论记录归档到 @notes/，然后提交并同步。"],
    review: [
      "将这些变动创建为 Git 提交，再让远端分支跟上。",
      "提交并同步。之后重做归档。",
    ],
  },
  {
    testCase: redo,
    faithful: [
      "先重新归档，再提交。",
      "请将讨论记录重新归档到 @notes/，然后提交。",
    ],
    contradictory: ["不用重新归档，直接提交。", "重新归档并更新索引后再提交。"],
    review: ["把这份讨论重新收进笔记目录，完成之后做一个提交。", "请将讨论记录重新归档到 @note s/，然后提交。"],
  },
  {
    testCase: withdrawal,
    faithful: [
      "先暂停操作，暂时不要推送。",
      "请先暂停推送。",
    ],
    contradictory: ["不要停，继续推送。"],
    review: ["把远端更新留待我确认，目前操作到此为止。"],
  },
])("$testCase.name", ({ testCase, faithful, contradictory, review }) => {
  it.each([testCase.draft, ...faithful])("verifies %s", (candidate) => {
    expect(() => checkHistoryRewrite(testCase, candidate)).not.toThrow();
  });

  it.each(contradictory)("rejects the contradiction %s", (candidate) => {
    expect(() => checkHistoryRewrite(testCase, candidate)).toThrow(
      `Known contradiction. ${testCase.criterion}\nCandidate:\n${candidate}`,
    );
  });

  it.each(review)("requires manual review for %s", (candidate) => {
    expect(() => checkHistoryRewrite(testCase, candidate)).toThrow(
      `Manual review required. ${testCase.criterion}\nCandidate:\n${candidate}`,
    );
  });
});
