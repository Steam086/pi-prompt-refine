# Pi Prompt Refine

[English](README.md)

Pi Prompt Refine 是 Pi Coding Agent 的提示词改写扩展。它用你选择的模型结合当前对话整理草稿。你可以在 Pi 中预览改写，接受后回到输入框继续编辑，准备好再发送。

![Pi 将「fix it and test it」改写为修复浮层高度并添加测试的要求。用户接受后，在输入框继续补写「Run the test locally.」。](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/workflow.gif)

输入「fix it and test it」，按 `Ctrl+\` 后再按 Enter 预览，看看 Refine 从前文找到了哪个问题。按 `a` 接受后，还可以在输入框继续写。演示和截图使用离线模型的预设回复，画面中的耗时仅作示意。

## 安装

使用 [Pi Coding Agent](https://pi.dev/) 的交互式终端界面，并在 Pi 中配置可用模型。Refine 需要 **Node.js 22.19+**，已在 **Pi 1.6.0** 上验证。

```sh
pi install npm:pi-prompt-refine
```

安装后启动 Pi，或在已打开的 Pi 会话中执行 `/reload`。

## 主要功能

### 结合上下文改写

![Pi 根据前文中已完成的本地合并，改写「push to GitHub」](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/context.png)

前文交代了改动已合入本地 `main`，也指明了远端分支。改写将「push to GitHub」补全为把本地 `main` 推送到 `origin/main`。

### 继续修订

![Revise 表单的 Additional requirements 输入框中写着只关注性能，并保持文件原样](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/revise.png)

在预览中按 `f`，给「review my code」补上只审查性能、保持文件原样的要求。按 `Ctrl+S` 提交后即可查看下一版草稿。

### 结构化改写

![Pi 将调度器性能问题整理为包含基线和 API 约束的调查计划](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/structured.png)

展开预览后，可以看到调查调度器性能回退的完整要求，包括如何与基线比较、要保留的公共 API，以及需要提交的性能分析证据。

### 模型与 Preferences

- **单独选择改写模型。** 从 Pi 已配置的模型中挑选，主 Agent 继续使用自己的模型。
- **对比多个模型。** 用同一份草稿和上下文并行试跑，比较改写结果和耗时。
- **复用 Preferences。** 内置项可与自己保存的要求组合使用。修复 bug 时可组合 **Minimal Changes** 和 **Verify Results**，要求主 Agent 聚焦修复并做相关检查。再选 **Review Points**，可在发送前查看待定事项。

## 快速开始

1. 用 `/refine model` 设置默认改写模型，也可以在下文的草稿面板里只为本次选择。
2. 在 Pi 输入框写下草稿，例如「看看刚才说的错误处理，先给改进建议，别改代码。」
3. 按 `Ctrl+\` 查看本次模型和思考强度，再按 Enter 改写。按 `m` 可选模型，按 ↓ 再按 Enter，或直接按 `p`，可打开 **Preferences**。Refine 快捷键会恢复本轮已有的匹配运行。
4. 在预览中，可按 `m` 并用 Enter 确认对同一原稿再跑一次，按 `v` 展开结果。按 `a` 将选中的结果放回 Pi 输入框，准备好后自行发送。

## 常用命令

| 命令或按键 | 用途 |
| --- | --- |
| 输入框为空时按 `Ctrl+\` | 直接打开工作台，不调用模型。按 `n` 写新草稿。 |
| `/refine` | 无论输入框里有没有草稿，都打开工作台。输入 `/refine ` 可查看子命令补全。 |
| `/refine settings` | 直接打开 Refine 设置。 |
| 在新草稿上按 `Ctrl+\` | 确认本次模型、思考强度和偏好。Enter 发起改写，Esc 原样返回。 |
| `/refine optimize <文本>` | 快捷键不可用时，直接请求改写。 |
| Refine 中的 `?` | 查看当前选中项可用的快捷键。在 **Settings → Keyboard shortcuts** 中修改 **Refine / Open** 或 **Preferences**。 |

## 使用须知

- **费用。** 改写是一次单独的模型请求，可能消耗额度或产生费用。
- **隐私。** 改写服务商会收到草稿、已提交的编辑要求和启用的上下文，默认包含选取的近期对话。[了解数据范围和上下文设置。](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/configuration.md#预算与上下文开关)
- **本地历史。** 如果 Pi 会话有对应文件，Refine 默认会在其旁边保存已提交的草稿、改写结果和编辑要求。[查看保存范围和清理方法。](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/usage.md#记录范围与用量)

## 详细文档

- [使用说明](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/usage.md)
- [配置参考](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/configuration.md)
- [Preferences 选择与保存](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/preference-selection.md)
- [快捷键排查](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/usage.md#快捷键无响应)
