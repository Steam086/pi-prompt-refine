# 配置参考

配置位于 Pi agent 目录的 `prompt-refine.json`，受 `PI_CODING_AGENT_DIR` 影响。编辑前参见[可复制的配置示例](../examples/prompt-refine.json)。字段范围、默认值和迁移见[配置实现](../src/config.ts)。手工保存后在 Pi 运行 `/reload`。

## Settings 面板

执行 `/refine settings` 打开设置。用 ↑／↓ 浏览 **Context**、**Optimizer** 和 **Interface** 的设置项，可用 Tab 切换分组。Enter／Space 操作高亮项，PgUp／PgDn 阅读详情。打开数值项后，可直接输入，也可按 Tab 切到预设，用方向键浏览，再按 Enter／Space 把高亮预设填入数值栏。实心圆表示数值栏当前的值，`›` 表示焦点。Esc 从预设返回数值，从数值取消编辑并返回列表。聚焦数值时，Enter 暂存。编辑页按 Ctrl+S 保存数值栏里的值和其他暂存修改，不会采用仅高亮的预设。设置列表用 `*` 标出等待 Ctrl+S 保存的行。即使已切回 **Prompts**，按 Esc 退出工作台前也会询问是否放弃暂存修改。选 `n` 可回到设置继续编辑。

上下文和编辑策略从下一 round 生效。输出和超时设置用于之后实际启动的请求，包括届时启动的排队项。原稿长度限制用于新的输入及编辑校验，已有记录仍可阅读。保存失败时检查 `Not persisted`，已应用的设置可能只在当前进程有效。

在 **Interface → Workspace size** 选择 **Compact** 或 **Max**。按 Ctrl+S 保存，关闭后重新打开 Refine 即可生效。配置项 `workspaceSize` 可设为 `compact` 或 `max`（默认）。Compact 缩小工作台浮层，不改变编辑器上方的快速预览。

在 **Interface → Quick preview notes** 选择 **Below result**（默认，附注按顺序显示在正文下方）、**Hidden in Compact**（紧凑视图不在正文下方显示附注，仍可用快捷键打开）或 **Expanded**（结果就绪后直接打开较高的阅读区）。按 Ctrl+S 保存，下次打开快速预览时生效。配置项 `quickPreviewNotes` 依次对应 `compact`、`hidden` 和 `expanded`；旧值 `intent-preview` 仍可读取，等同于 `compact`。此项只控制显示，不会增加附注或请求。

在 **Optimizer → Generate session title** 控制自动命名，按 Ctrl+S 保存。配置项 `generateSessionTitle` 默认为 `true`。开启时，未命名会话可在同一次改写请求中生成标题。`/refine view` 将标题和正文分开预览；接受结果时，只有会话仍未命名才写入。关闭后，后续请求不再要求标题，已生成或正在生成的候选标题也不会预览或写入，无需重载。

在 **Interface → Desktop notifications** 开启通知，按 Ctrl+S 保存。配置项 `desktopNotifications` 默认为 `false`。开启后，新改写结果就绪时发送一次 OSC 777 通知，需终端支持。通知不含草稿或候选正文，编辑器上方的后台状态条照常显示。

## 模型与改写策略

- 用 `/refine model` 选择默认优化模型。Pi 管理 Provider 认证，主模型保持独立。在选择器按 **Enter Save default** 保存默认模型。Settings 中的 **Thinking** 改动立即保存，不必按 Ctrl+S。在 Quick 草稿中用 `m` 和 **Enter Select** 只改本次选择。
- **Optimizer → Optimization prompt** 打开模板列表，实心圆标记当前模板。高亮模板后按 Enter，再按 `y` 采用，从下一 round 生效。按 `n` 新建命名模板，按 `e` 编辑，Tab 在名称和要求之间移动，Ctrl+S 后按 `y` 保存。新模板保存后可从列表选用。已有的 `systemPrompt` 显示为 **Custom (legacy)**，可随时切回。
- 手工预配置可填写 `optimizationPrompts`，每项包含唯一的单行 `name` 和非空的 `instructions`。将 `activeOptimizationPrompt` 设为模板名称可预选该项，设为 `null` 使用 **Built-in**。省略该字段时，优先使用旧的 `systemPrompt`，否则使用内置策略。模板可以调整措辞风格，但不能覆盖固定的字面保护、术语准确性和输出协议。[预设示例](../examples/prompt-refine.json)

## 快捷键

在 **Settings → Interface → Keyboard shortcuts** 配置从 Pi 输入框触发的 Refine 操作。它们对应[配置文件](../examples/prompt-refine.json)的 `shortcuts` 对象：

| 设置项 | 字段 | 默认键位 |
| --- | --- | --- |
| **Refine / Open** | `optimize` | `Ctrl+\` |
| **View Refine** | `view` | 未绑定 |
| **Choose optimizer model** | `selectModel` | 未绑定 |
| **Cycle optimizer model** | `cycleModel` | 未绑定 |
| **Restore original draft** | `restore` | 未绑定 |
| **Cancel refinement** | `dismiss` | 未绑定 |

用 ↑／↓ 选中一项，按 Enter 开始录入，按下组合键后再按 Enter 暂存。`d` 禁用所选键位，`r` 恢复默认。按 `Ctrl+S` 保存，再运行 `/reload`；重载前，`?` 仍显示当前生效的键位。若 **Refine / Open** 已禁用或被 Pi 占用，启动提示会改为 `/refine`。

这些设置不改变 Refine 面板内的按键。旧配置里的 `preferencesKey` 不再生效，无需手动删掉。在 Quick 草稿按 `r` 选择已保存的要求，在 Prompts 按 `p` 打开 **Preferences**；在 Revise 中用 Tab 移到 **Preferences**，再按 Enter。

Refine 不接受 `Ctrl+I` 绑定，因为部分终端无法区分它和 Tab。[快捷键排查](usage.md#快捷键无响应)

## 历史保存与隐私

Pi 会话有对应文件时，Refine 默认将已提交的原稿、候选正文、编辑要求和运行信息以明文保存在同目录的 `<会话文件>.prompt-refine.json`。Unsent 草稿、完整背景和结果附注仅供当前运行时使用。每个会话最多保存 100 次运行、共 2 MiB。超限的记录整条略过，正文保持完整。在 **Prompts** 按 `b` 可查看路径和保存状态。[恢复后使用旧结果](usage.md#resume--reload-后的历史)

将配置中的 `historyPersistence` 设为 `false` 并执行 `/reload`，即可停止自动读写。要删除已有文件，在对应会话的原生 TUI 执行 `/refine history clear` 并确认。本次清理只删除该会话的 Refine 历史文件，并暂停保存至下次重载。仍可查看内存中的记录和 Pi 对话。卸载扩展会保留本地历史、配置与偏好库。[偏好库路径](preference-selection.md#库文件与旧版兼容)

## 预算与上下文开关

- **Conversation history** 控制是否发送当前分支的会话正文。关闭后，**History messages** 和 **History characters** 显示为 `inactive`，仍可编辑。重新开启后两个上限同时生效。历史计数仍可发送，本地历史保存独立控制。
- 旧配置的 `context.maxMessages` 或 `context.maxChars` 任一为 `0`，历史正文仍保持关闭。面板关闭历史时写入 `maxMessages: 0`，用 `resumeMaxMessages` 记住条数，旧版本也能识别关闭状态。旧配置中没有保留的上限，重新开启时使用面板显示的默认值。
- **Project context** 独立控制规则、技能和目录列表，关闭时保留子设置。若已开启 **Directory tree**，关闭历史后每次请求都可能带上默认目录树。想同时排除会话和项目背景，请关闭两个总开关并按 Ctrl+S，下一轮生效。
- **Directory references** 控制显式 `@目录` 列表，**Directory tree** 控制没有历史正文时可附带的默认树。**Project instructions** 的 `First request only` 指每个新优化任务的首次请求，`Always` 包含 Revise，`Off` 关闭规则发送。
- 默认最多取当前分支 12 条可见的用户或助手消息，合计 16,000 个字符。启用目录引用时只列出目录内的名称。`@文件` 不会附带文件正文。扩展也不会主动附上工作目录的绝对路径，草稿、历史或规则正文中本来就有的路径则会保留。
- 关闭 **Project context** 后，仍会发送草稿、改写策略、已提交的偏好或编辑要求，以及历史设置允许的会话文本。Revise 还会发送上一候选，可能附带先前的编辑要求。[请求协议](context.md)
- 字符限额按 UTF-16 计算。**Output token limit** 和模型输出上限取较小值。开启 **Thinking** 时，Refine 要求推理和正文合计至少有 2,048 个 token。若模型上限不足，可切换模型，或在支持时关闭推理。面板按默认模型和所选模板估算最小请求能否放入窗口，不读取当前草稿。出现提示后仍可为其他模型保留设置。每次运行会结合实际输入和所选模型再做预检。[预算预检](context.md#发送前统一预算)
