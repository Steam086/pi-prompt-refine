# Pi Prompt Refine

[English](README.md)

Refine 结合 [Pi Coding Agent](https://pi.dev/) 的当前对话改写提示词。你可以在输入框上方预览、继续修订，或比较不同模型的结果。**接受只会把文字放回输入框，何时发送由你决定。**

![Quick 将「fix it and test it」改写为修复切换标签时面板高度变化的要求。用户勾选 What Changed，最后只回填改写正文。](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/workflow.gif)

演示使用离线预设回复。**What Changed** 附注说明改了什么，回填正文时不包含这条附注。

## 安装

需要 Node.js 22.19 或更高版本，并在 Pi 的交互式终端中配置可用模型。已在 Pi 1.8.0 上验证。

```sh
pi install npm:pi-prompt-refine
```

安装后启动 Pi，或在已有会话中执行 `/reload`。

## 第一次改写

1. 执行 `/refine model` 保存默认改写模型。主 Agent 的模型不变。
2. 在 Pi 输入框写下草稿，例如「修复刚才说的面板跳动问题，再补个测试」。按 `Ctrl+\` 打开 Quick，检查模型和思考强度。打开面板不调用模型。
3. 按 **Enter** 请求改写。在结果正文上按 **`a`** 回填，再到输入框里编辑或发送。发送前可用 `/refine restore` 恢复原稿。

每次改写都可能消耗额度或产生费用。服务商会收到草稿、已提交的编辑要求和启用的上下文，默认包含选取的近期对话。如果 Pi 会话有对应文件，Refine 默认在同目录以明文保存已提交的草稿、改写结果和编辑要求。[限制上下文](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/configuration.md#预算与上下文开关) · [管理本地历史](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/configuration.md#历史保存与隐私)

## Quick 常用操作

| 场景 | 操作 |
| --- | --- |
| 先配置再写草稿 | 空输入框按 `Ctrl+\`，选好后按 `Esc`，配置留给下一份新草稿。 |
| 调整改写要求 | `m` 只为本次选择模型。`t` 编辑临时要求，`r` 选择已保存的要求，↑/↓ 和 Space 勾选 **Result notes** 附注。 |
| 等待结果 | `Esc` 隐藏预览，`x` 停止请求。在同一份草稿上按 `Ctrl+\` 可重新打开预览。 |
| 继续修订 | 在结果上按 `f` 打开 **Revise**，写下修改要求后按 `Ctrl+S` 请求下一版。 |
| 对比模型 | 在预览中按 `m`，选好模型后按 **Enter Run**，用同一份原稿和上下文重新改写。按 ←/→ 切换结果。 |

按 `?` 查看快捷键。用 `w` 或 `/refine` 打开工作台，查看历史、并排比较结果、管理偏好或修改设置。

## 使用 Pi Skill

在 Quick 按 `s`，空输入框也能用。输入名称或描述中的关键词，筛选当前会话已加载的 Skill。若有本地文件，按 `Tab` 可预览 Markdown。

![Skill picker 中搜索 review 得到三项匹配。焦点在 review-ui，底栏显示 Enter Select 和 Ctrl+S Apply。](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/skills.png)

- **先改写**：按 `Enter` 选中 Skill。改写请求不包含该 Skill 的指令。接受时按 `a`，Refine 才把 `/skill:<名称>` 放在改写正文前。
- **保留原稿**：按 `Ctrl+S`，再按 `y` 确认，直接在原稿前加命令，不调用改写模型。空输入框只填命令。

Pi 只在你发送命令后使用该 Skill。[选择与预览](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/usage.md#使用-pi-skill)

[使用说明](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/usage.md) · [配置参考](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/configuration.md) · [偏好与附注](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/preference-selection.md) · [旧版 Task requirements 迁移](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/preference-selection.md#task-requirements-迁移) · [快捷键排查](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/usage.md#快捷键无响应)
