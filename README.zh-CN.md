# Pi Prompt Refine

[English](README.md)

Pi Prompt Refine 是 Pi Coding Agent 的提示词改写扩展。它用你选择的模型结合当前对话整理草稿。你可以在 Pi 中预览改写，接受后回到输入框继续编辑，准备好再发送。

![Quick 显示改写模型和思考强度。Refine 将「fix it and test it」改写为修复浮层高度的要求。用户接受后在 Pi 输入框补写「Run the test locally.」。](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/workflow.gif)

输入「fix it and test it」，按 `Ctrl+\` 打开 Quick，再按 Enter 改写。Refine 从前文识别出浮层高度问题和需要保留的快捷键。按 `a` 把改写放回 Pi 输入框，发送前可以继续编辑。

演示使用离线模型的预设回复，画面中的耗时仅作示意。

## 安装

使用 [Pi Coding Agent](https://pi.dev/) 的交互式终端界面，并在 Pi 中配置可用模型。Refine 需要 **Node.js 22.19+**，已在 **Pi 1.8.0** 上验证。

```sh
pi install npm:pi-prompt-refine
```

安装后启动 Pi，或在已打开的 Pi 会话中执行 `/reload`。

## 主要功能

### 继续修订

![Revise 表单有两行补充要求，要求只审查性能并保持文件原样。](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/revise.png)

在预览中按 `f`，给「review my code」补上只审查性能、保持文件原样的要求。按 Enter 换行，按 `Ctrl+S` 请求下一版改写。

### 复用 Preferences

![Quick 中已勾选 Domain Terminology 和 Review Points 两项结果附注。](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/preferences.png)

在 Quick 用上下键浏览 **Result Notes**，按 Space 勾选或取消附注。按 `r` 为本次草稿选用已保存的改写要求。**Review Points** 提示待定事项，**Domain Terminology** 解释有用的术语。在快速预览中按数字键打开附注即可复制。只接受改写正文不会附带附注。旧版 Task requirements 用户请参阅[迁移说明](docs/preference-selection.md#task-requirements-迁移)。

### 调用 Pi Skill

在 Quick（输入框为空也可以）或快速预览中按 `s`，搜索并预览 Pi 已加载的 Skill。按 Enter 选择，接受改写结果时才会加上 Skill 命令。若想跳过改写，高亮 Skill 后按 `Ctrl+S`，再按 `y` 确认。两种方式都只写入 Pi 输入框，由你审阅并发送。操作键和兼容性说明见 [Use a Pi Skill](docs/tui-guide.md#use-a-pi-skill)。

### 模型对比

![工作台并排显示同一调度器调查草稿的两份改写，各自标有模型和耗时。](https://raw.githubusercontent.com/Steam086/pi-prompt-refine/main/docs/media/compare.png)

可以单独选择改写模型，主 Agent 继续使用自己的模型。在预览中按 `m`，让另一个模型基于同一份草稿和上下文改写。两次运行都完成后，按 `w` 打开工作台，选中一次运行后按 Enter 查看详情，再按 `c` 并排对比。

## 快速开始

1. 用 `/refine model` 设置默认改写模型，也可以在下文的草稿面板里只为本次选择。
2. 在 Pi 输入框写下草稿，例如「看看刚才说的错误处理，先给改进建议，别改代码。」
3. 按 `Ctrl+\` 查看本次模型和思考强度，再按 Enter 改写。按 `m` 可选模型，按 Space 可切换当前聚焦的附注。Refine 快捷键会恢复本轮已有的匹配运行。
4. 在预览中，可按 `m` 并用 Enter 确认对同一原稿再跑一次，按 `v` 展开结果。按 `a` 将选中的结果放回 Pi 输入框，准备好后自行发送。

输入框为空时，也可以先在 Quick 选好本次选项。按 Esc 暂存并回到 Pi 输入框写下一份草稿，或按 `d` 后用 `y` 确认丢弃。这些选择不会修改默认配置。

## 快捷键与命令

`Ctrl+\` 是 Refine 在 Pi 输入框中唯一的默认快捷键。打开 Refine 不会发起改写。

| 命令或按键 | 用途 |
| --- | --- |
| `Ctrl+\` | 空输入框打开 Quick 准备下一份草稿；新草稿打开 Quick 配置；本轮已有匹配请求则打开预览。 |
| Quick 中的 `w` | 打开工作台，管理历史、对比结果、管理偏好或修改设置。 |
| `/refine` | 不用快捷键也能打开工作台。输入 `/refine ` 可查看子命令补全。 |
| `/refine settings` | 打开设置。在 **Interface → Keyboard shortcuts** 中修改 Pi 输入框里的 Refine 快捷键。 |
| `/refine optimize <文本>` | 直接请求改写指定文本。 |
| Refine 中的 `?` | 查看当前界面可用的操作。 |

## 使用须知

- **费用。** 改写是一次单独的模型请求，可能消耗额度或产生费用。
- **隐私。** 改写服务商会收到草稿、已提交的编辑要求和启用的上下文，默认包含选取的近期对话。[了解数据范围和上下文设置。](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/configuration.md#预算与上下文开关)
- **本地历史。** 如果 Pi 会话有对应文件，Refine 默认会在其旁边保存已提交的草稿、改写结果和编辑要求。[查看保存范围和清理方法。](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/usage.md#记录范围与用量)

## 详细文档

- [使用说明](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/usage.md)
- [配置参考](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/configuration.md)
- [Preferences 选择与保存](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/preference-selection.md)
- [快捷键排查](https://github.com/Steam086/pi-prompt-refine/blob/main/docs/usage.md#快捷键无响应)
