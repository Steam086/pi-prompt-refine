# Preferences：检查选择与保存新条目

## 入口与操作对象

| 入口 | 操作对象 |
| --- | --- |
| Pi 编辑器有新草稿时按 `Ctrl+\` | Quick 直接显示 **Result notes**。Space 切换焦点项，Enter 提交改写。按 `r` 打开 **Saved requirements**，可选用自定义改写要求和未分类条目。 |
| Prompts 高亮可编辑 Unsent 原稿，按 `p` | 只修改该原稿。当前轮次的原稿也可按 Tab 使用内联选择。 |
| Prompts 选中本轮已结束的原稿或运行，按 `p` | **Next run**：更新该原稿之后的新运行；Esc 返回后按 `m` 选择模型并提交。沿用原稿和背景，不改已提交的快照或原样重试。 |
| Prompts 按 `P`，或在没有选中项／选中排队或运行中的条目时按 `p` | **This session**：修改本 Pi 会话后续新建或复制的 prompt 的选择。 |
| 高亮一次运行或它的原稿，按 `u` 再按 `p` | **Adopted preferences**：只读审计。选中 **Revised** 查看本次修订提交的偏好；选中原稿查看初始偏好。 |
| Revise 中按 Tab 将焦点移到 **Preferences**，再按 Enter | 只修改这份修订草稿。 |

在工作台的完整可编辑 Preferences 面板中，Space 立即保存并更新 `[ ]`／`[x]` 和已选计数，Enter 阅读，Esc 返回。`Ctrl+X` 清除当前选择，包括被筛选隐藏的项。列表的 ↑／↓ 在首尾循环。每次手动勾选成功计一次，取消勾选、默认项和浏览不计数；下次加载列表时按次数跨类型降序排列，不再显示分组标题；同次数保留原有类型和搜索顺序。当前列表不会因勾选而突然移动。**Selected only** 和审计仍按快照顺序排列。

在 Quick 或 **Unsent**、**Next run** 的 Preferences 列表按 `t` 编辑一次性改写要求。Enter 换行，Ctrl+S 保存到当前请求配置，Esc 放弃本次编辑。按 `v` 查看所选条目的类型、版本、采用来源和临时文本。保存后用原有的执行操作提交。原样重试使用原请求快照。

## 全局默认、项目例外与会话选择

在工作台的 **Library** 列表中按 → 原位切换到 **Defaults**。用 ↑／↓ 选择条目，Tab／Shift+Tab 在可编辑的 **Project** 和 **Global** 列之间移动焦点，再按 Space 或 Enter 切换并保存当前值。支持鼠标输入的宿主也可点击页签、草稿勾选框和默认值。按 ← 或 Esc 返回，不撤销已经保存的默认值。

- **Project**：**Inherit → On → Off**。例如，若全局启用了 **Review Points**，在当前项目选择 **Off** 就能让该项目的新草稿不再请求这条附注。选择 **Inherit** 会恢复跟随全局；显式 **On** 或 **Off** 不随全局变化。
- **Global**：**On / Off**，只适用于 Built-in 和 Global 条目。Project 条目仅在当前项目可用。其他已打开的 Pi 会话可以重新打开 Preferences 列表读取变更。

已打开的草稿保留原有勾选。**Library** 的勾选框表示当前操作对象的有效选择；在 **This session** 中，名称右侧的 `S` 表示会话显式覆盖。最右侧的 Built-in、Global 或 Project 标明条目的存储来源。

会话默认继承项目设置。按 Space 可明确开启或关闭某项。按 `r` 恢复高亮项的继承；按 `Ctrl+X` 清除本会话当前的选择，不改全局或项目默认。会话选择按 Pi session 隔离，关闭工作台、开始下一轮不会清除；不跨 `/reload` 或进程重启。

新建、捕获、显式复制以及直接启动的新 prompt 使用当时有效的选择，并保存库正文快照。库更新会影响以后捕获的正文，但不会改已有草稿、已排队或已发送的请求、同原稿重试或已提交的 Revise。初始偏好仍可作为修订的历史背景，不算本次修订的选择。偏好快照仅保留在内存中；从磁盘恢复的记录会显示「未记录」，而不是「未选择」。

## 保存改写要求

**Prompt rewriting** 指导 Refine 如何改写，例如保留原有结构。针对本次改写的要求可以按 `t` 临时添加；给主 Agent 的任务要求则直接写在原稿里。**Result notes** 只生成供审阅的附注。[改写协议](context.md#请求与输出)

## Result notes

**Domain Terminology** 帮助读者理解当前任务的用词，不改变正文策略。**Key Terms** 通常选择两到四个有用的术语，每个词用一句话解释；也可以介绍与任务直接相关、正文没有使用的词。**Ambiguities** 只在概念容易混淆时说明区别，不替用户选定含义。没有值得解释的词时，一句说明即可。

**Review Points** 列出最多三项会改变任务结果的未决选择、假设或冲突；没有实质问题时，只需一句说明。**What Changed** 概述本次实质改写，Revise 以上一候选为对照。这些附注可组合使用，也可用 **Add** 创建自定义 **Result notes**。对内置项使用 **Edit** 会预填可保存到项目或全局库的副本。

旧版 **In Your Own Words** 的默认引用按不可用条目处理，可在 **Defaults** 里移除。自行保存的副本可继续在库中使用。**Domain Terminology** 可单独勾选或设为默认。

附注与改写共用一次模型调用和输出预算。快速预览按选择顺序将附注排在正文下方，标题来自所选快照；工作台也可阅读附注。每项最多 2000 个 UTF-16 代码单元，遗漏、重复或无效的附注显示为不可用。在结果正文视图接受或手工编辑时，操作应用于改写正文。手工修改候选后，新正文不再显示旧附注。在 Revise 中只请求附注时，保留来源正文。附注正文可在当前运行详情中查看，重载后不会从历史文件恢复。

自定义附注可以只返回一个 JSON 示例，也可以按要求在示例前写说明。快速预览的 `1`–`4` 打开对应附注，`Tab` / `Shift+Tab` 可在正文和所有附注之间切换焦点。仅滚动到附注不会改变接受目标。`Enter Copy` 只复制整条附注；`a Accept result + note` 把完整正文和当前附注回填到 Pi 输入框，不会发送。已选 Skill 时，底栏显示 `a Accept + skill + note`，回填时还会加上 Skill 命令。预览折行不影响回填。Pi 编辑器会按自身规则展开制表符；需要保留制表符时请使用复制。[输出协议](context.md#请求与输出)

## Prompts 内联选择（Unsent）

1. 选中有完整背景的 Unsent 原稿，按 Tab 聚焦偏好，Space 即时更新该原稿的选择。
2. 用 `/` 搜索、`o` 阅读高亮项全文。搜索和全文中的 Enter 不提交。Esc 从全文回到选择。
3. 在选择列表按 Enter 启动优化，或按 Esc／Tab 返回原稿列表，保留已选项。Earlier 中仍可编辑的 Unsent 通过完整面板选择。

来源显示为 Project、Global 或 Built-in，窄屏简写为 P、G 或 B。

## 完整面板：All 与 Selected only

Tab 在搜索和列表之间切换，Space 保存当前选择，Enter 阅读高亮条目的全文。库管理快捷键位于 **Library** 标题下方，库操作保留已捕获的快照。返回原稿按 Enter，或返回 Revise 按 Ctrl+S，才提交模型请求。在 Revise 可先打开 **Review full requirements** 检查组合要求。

在列表按 `s` 切换 **All**／**Selected only**。后者从空搜索开始，按提交顺序展示已选快照，方便发现被筛选隐藏的项目。搜索匹配名称、描述和正文。Enter 可核对 **Selected snapshot** 和 **Current library entry**，库发生变更时要先取消再勾选才能采用新版。[搜索与排序回归](../test/unit/revision-preferences.test.ts) · [快照回归](../test/ui/preference-panel-audit.test.ts)

## 新条目保存后定位

在 **Library** 列表用 `n` **Add** 创建、`e` **Edit** 修改、`x` **Delete** 删除。Add 高亮名称，Edit 高亮正文。用 ↑／↓ 浏览字段，按 Enter／Space 编辑文本，或在 **Type** 和 **Scope** 行按显示顺序切换选项。实心圆标出当前选项。**Scope** 可在 Add 时修改。Esc 从文本编辑返回字段列表，Ctrl+S 保存到库。Add 可以带入本次自由输入，保存后面板会定位新条目，需显式勾选才使用。保存失败可修正表单后再试。外部写入冲突时刷新后重试。跨作用域复用可复制正文，再到目标作用域 Add。

## 库文件与旧版兼容

全局库位于 Pi agent 目录的 `prompt-refine-preferences.json`，项目库位于当前工作目录的 `.pi/prompt-refine-preferences.json`。全局默认和项目例外只保存条目引用。全局默认保存在 Pi agent 目录的 `prompt-refine-global-preference-defaults.json`，项目例外保存在当前项目的 `.pi/prompt-refine-preference-defaults.json`。库与会话历史独立。使用次数保存在 Pi agent 目录的 `prompt-refine-preference-usage.json`，全局及内置条目跨项目共享计数；项目条目按项目目录隔离。文件只含条目身份和次数，不含正文。写入时保留最近记录的 1024 个全局和内置计数、3072 个项目计数。计数失败不影响库、默认项或选择。

如果账本损坏或超限，先关闭使用该 agent 目录的所有 Pi 进程，再备份移走 `prompt-refine-preference-usage.json`，只重置排名。若提示残留锁，确认没有写入者后再移除报错中指定的 `.lock` 文件。

首次加载 TUI 时，没有全局库文件才会从[随包示例](../examples/prompt-refine-preferences.json)初始化。示例只翻译草稿，需手动选用。删除单个示例或保存空库后不会补回。旧版带自动匹配的有效条目按手动项读取，只有对库的显式写入才保存归一化格式。[库实现](../src/preference-store.ts)

## Task requirements 迁移

新版移除 **Minimal Changes**、**Verify Results**、**Plan Only**、**Long-Running Task**、**Evidence-based** 和整个 `task` 类型。自定义 `task` 条目也不再显示或生效。Refine 不会把它们自动转为改写要求、附注或 Skill。

1. **想保留自定义正文：** 在首次保存库之前，备份全局和各项目的 `prompt-refine-preferences.json`。在备份的 `entries` 中查找 `metadata.kind: "task"`，按 `name` 找到条目并复制 `body`。需要执行的要求直接写进原稿；确实约束改写方式的要求，可放进临时改写要求，或另存为 **Prompt rewriting**。
2. **清理旧条目：** 加载不改文件。下一次成功保存、编辑或删除库条目时，该库中的旧 `task` 条目会一并移除。旧内置项的默认和使用次数从升级起就不生效，对应文件下次写入时清掉这些引用。指向自定义 `task` 的旧默认也不生效，可以在 **Preferences → Defaults** 移除不可用项；旧计数不参与排序，无需重置整个账本。
3. **保留其余数据：** 现有改写项、附注、未分类条目及其默认和计数继续使用。历史文件不做迁移；已有结果正文保持原样。会话覆盖和完整请求快照本来就只在内存中，不跨重载。

[迁移回归](../test/unit/preference-store.test.ts)
