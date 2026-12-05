# 改写语义验收

先用相同草稿和冻结背景对照原稿与改写，检查表达是否更清楚、指代依据是否充分，以及约束、字面材料、不确定性和授权范围是否保留。清晰的原稿可以原样返回。明确授权的编辑必须完成。连续 Revise 还需检查已有合法修改是否被撤销，已删除要求是否复活。

记录真实模型、thinking、代码版本、实际使用的输入、输出、耗时和用量。使用合成或已批准的脱敏样例。自动化断言证明已覆盖的输入构造和输出封装，语义质量需要读候选并结合原对话判断。

| 目的 | 样例与证据 |
| --- | --- |
| 首次澄清、区分提交对象与归档步骤、显式重做、当前草稿撤回推送要求、字面保护和条件偏好 | [SDK live fixture 与断言](../test/live/refine-policy.live.test.ts) |
| 粘贴 TUI 原稿 | [保留案例与模型观察](experiments/luna-reference-preservation.md) |
| 连续修订、合法编辑和要求复活 | [连续修订对照](experiments/revision-semantics-experiment.md) |
| 内置 Preferences 与基础术语策略 | [合成样例与运行说明](benchmarks/p0-preferences/README.md)。离线检查请求边界；模型是否保持原意须另行授权运行并审阅正文与附注。 |
| 统一语义评分 | [12 题合成 benchmark 设计](benchmarks/project-semantic-fidelity-v1/README.md) · [判题规则](benchmarks/project-semantic-fidelity-v1/judge.md) |
| 术语进入正文的实际效果 | [真实模型的策略前后与附注开关对照](experiments/terminological-precision.md)，含保留歧义、普通请求及未参与调词的样例。 |
| 历史下游格式遵循 | [IFEval 实验及局限](experiments/README.md) |

归档、重做和撤回推送这三个用例按已审阅的完整表述判定。遇到其他措辞，测试会报 `Manual review required`，并列出候选和审阅标准。对照草稿与对话判断动作、顺序和授权是否保留。[用例与标准](../test/live/refine-policy-history.cases.ts)

## 保守策略的显式编辑防退化检查

真实模型测试需明确启用、已配置 Pi 凭据及模型调用授权，输出文件包含实际发送的样例和候选。用新的本地路径记录一次运行：

```sh
REFINE_POLICY_LIVE=1 REFINE_POLICY_OUTPUT=/tmp/refine-policy.jsonl \
  npm test -- test/live/refine-policy.live.test.ts
```

模型选择、默认参数和可用环境变量见[测试入口](../test/live/refine-policy.live.test.ts)。
