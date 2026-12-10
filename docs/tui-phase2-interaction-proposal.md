# TUI 第 2 阶段改进方案：交互与按键行为统一

**状态：已按第四节的四个 A 实施。** Quick 草稿用 `d` 打开丢弃确认，`q` 与 Esc 一样保留配置。Preview 使用 Enter Refine、`x Stop` 和 `d Dismiss`。交互契约见 [UI conventions](ui-conventions.md#focus-and-side-effects)，离线验证见 [Testing](testing.md#verify-the-draft-request-flow-in-pi)。

第 1 阶段已完成纯展示层的对齐（提交记录含术语、单一语义符号、Pi 原生底部提示排序、Quick 草稿外框统一及测试/快照更新；见 [ui-conventions.md](ui-conventions.md)）。第 2 阶段聚焦**直接影响操作直觉、容错与用户预期**的三项行为级改造。

已确认的设计方向：
- 按键与提示顺序与 **Pi 原生**保持一致。
- **`Esc` 统一不终止正在运行中的模型请求**（改由显式动作停止）。

---

## 一、`Esc` 语义统一：只离开当前层，不造成隐性损失

### 现状问题

当前 `Esc` 在不同入口会触发完全不同等级的副作用，用户很难在按之前预判后果：

| 场景 | 当前 `Esc` 行为 | 风险与不一致处 | 源码位置 |
| --- | --- | --- | --- |
| Quick 运行中（初跑/Revise） | 直接调用 `operations.stop(id)` 中止请求 | 与 Workspace 关闭面板及 Refine 快捷键“仅隐藏、不中止”不一致，会打断付费请求 | [quick-session.ts](../src/app/quick-session.ts#L204-L212)、[quick-preview.ts](../src/quick-preview.ts#L54) |
| Quick 编辑器为空（`returnToEditor`） | `Esc` 保留已选项返回编辑器；`q` 丢弃已选项 | 仅此处允许带选项回退，且依赖额外单键 `q` | [draft-preferences.ts](../src/ui/draft-preferences.ts#L227-L233)、[workspace-host.ts](../src/app/workspace-host.ts#L331-L339) |
| Quick 有草稿内容 | `Esc` 与 `q` 均直接调用 `cancel()` 丢弃本轮临时配置 | 编辑器有无内容导致同键“保留 vs 丢弃”完全相反；且 `returnsToEditor()` 在 [draft-preferences.ts](../src/ui/draft-preferences.ts#L284) 仍返回 `true` | [draft-preferences.ts](../src/ui/draft-preferences.ts#L227-L233)、[workspace-host.ts](../src/app/workspace-host.ts#L342) |
| Quick 运行中 `q` | 在 `if (key === "escape" \|\| key === "q")` 中也会停止运行 | 隐藏面板与取消请求共用 `q` | [quick-session.ts](../src/app/quick-session.ts#L204-L212) |

### 目标契约

1. **`Esc` 全局语义收口为“安全退回上一层 / 隐藏面板，不取消请求，不丢失已配置状态”**：
   - 帮助 / 附注聚焦 / 展开视图：`Esc` 逐层收起（与现有一致）。
   - Quick 运行中：`Esc` 统一**隐藏面板、保留后台请求继续运行**（与 Workspace 关闭及全局 Refine 快捷键一致）。[quick-preview.ts](../src/quick-preview.ts#L54) 底部提示从 `Esc Cancel` / `Cancel revision` 改为 **`Esc Hide`**（或与非运行态对齐的关闭语义），同时将停止请求改为显式动作 **`x Stop`**。
   - Quick 运行中不再把 `q` 绑成停止请求（若保留 `q` 则仅作隐藏/关闭，或与其它读取层对齐，只由 `x` 负责停止）。
2. **停止请求全界面统一为 `x Stop`**：
   - Quick 运行态新增 `x` 按键处理：调用 `operations.stop(id)`；若当前停止的是 Revise 子运行且存在带候选正文的父记录，切回父候选供继续审阅（保持 Quick 运行连续性）；若停止的是初跑且仍在当前面板查看，转为保留该 `cancelled` 记录以便用户查看状态或手动重试/切换模型（避免面板突然消失）。
   - 对齐 Workspace（[task-panel.ts](../src/task-panel.ts#L449-L453)）和 Preview（[workspace-host.ts](../src/app/workspace-host.ts#L466-L469)）已有的 `x` 停止键。
3. **Quick 草稿关闭保留配置状态**：
   - 统一 `draft-preferences.ts` 在主草稿视图按 `Esc` 的行为：只要未触发显式丢弃动作，暂存的 Result notes / 临时要求 / 模型与 Skill 选择随当前会话+草稿快照保留（或与待确认的“显式丢弃”动作分离）。

---

## 二、高风险/付费按键隔离：不再与浏览操作共用单字母

### 现状键位冲突

当前多个单字母键在不同视图下同时承担“低风险浏览/配置”和“发起付费模型调用 / 破坏性清空”动作，肌肉记忆迁移极易误触发：

| 按键 | 高风险 / 破坏性含义 | 低风险 / 浏览类含义 | 源码位置 |
| --- | --- | --- | --- |
| `r` | Quick 失败/取消/中断态 `Retry`（发起付费模型调用）；Preview 面板 `Refine`（发起新请求） | Quick 草稿 `Saved requirements`；Preferences `Default`（单条恢复跟随默认）；Shortcuts `Reset`（仅改草稿，未按 Ctrl+S 不落盘） | [quick-session.ts](../src/app/quick-session.ts#L244)、[quick-preview.ts](../src/quick-preview.ts#L53)、[workspace-host.ts](../src/app/workspace-host.ts#L484)、[draft-preferences.ts](../src/ui/draft-preferences.ts#L29)、[preference-panel.ts](../src/preference-panel.ts#L622)、[shortcut-page.ts](../src/ui/shortcut-page.ts#L102) |
| `c` | Preferences / Inline / Draft 列表 `Clear`（清空全部已选条目，Inline 与部分目标会立即保存） | Workspace Details `Compare`；Preview `Cycle model`（切换默认/当前模型） | [preference-panel.ts](../src/preference-panel.ts#L618-L620)、[inline-preferences.ts](../src/inline-preferences.ts#L215)、[draft-preferences.ts](../src/ui/draft-preferences.ts#L33)、[task-panel.ts](../src/task-panel.ts#L459)、[workspace-host.ts](../src/app/workspace-host.ts#L471) |
| `x` / `d` | Workspace `x Stop`；Preview `x`/`d` 运行中 `Stop`、空闲 `Dismiss` | Shortcuts `d` 禁用单个快捷键（未保存草稿） | [task-panel.ts](../src/task-panel.ts#L449)、[workspace-host.ts](../src/app/workspace-host.ts#L466-L484)、[shortcut-page.ts](../src/ui/shortcut-page.ts#L101) |
| `o` / `v` | 无直接销毁/付费风险，但标签多义 | `o`：`Read` / `Original` / `Switch result/reference` / `Read full`；`v`：`Expand` / `Result` / `Copy view` / `Formatted/source` / `Review requirements` | [quick-preview.ts](../src/quick-preview.ts#L50)、[task-panel.ts](../src/task-panel.ts#L467)、[draft-preferences.ts](../src/ui/draft-preferences.ts#L30-L31) |

### 目标按键约定

1. **付费执行 / 重试动作独占确定键，不与浏览入口复用小写 `r`**：
   - Quick 在 `cancelled` / `interrupted` / `error` 状态时，当前 **`Enter` 完全空闲**（仅 `unsent` 态绑定 `Enter Start`）。建议把 Retry 迁移至 **`Enter Retry`**（或显式大写 **`R Retry`**），并在取消 `r` 作为 Retry 后使 `r` 在 Quick/Draft 中不再承担付费模型调用风险。
   - `quickFooter` 中的优先级同步调整为与新键匹配，保证失败/取消态在窄屏下仍优先显示 Retry、Esc 和 `? Help`。
2. **清空选择全局统一为 `Ctrl+X`**：
   - 对齐 [skill-picker.ts](../src/ui/skill-picker.ts#L258) 已经采用的 `ctrl+x` 清空当前选择约定。
   - 将 [preference-panel.ts](../src/preference-panel.ts#L618)、[inline-preferences.ts](../src/inline-preferences.ts#L215) 和 [draft-preferences.ts](../src/ui/draft-preferences.ts#L33) 中的清空键统一为 **`Ctrl+X`**，并相应更新 `Preferences` 的 `? Help` 与底栏提示。
   - 释放出的 `c` 专用于浏览对比（如 Workspace Details 的 `Compare`）。
3. **停止请求统一为 `x`**：
   - 运行态停止统一使用 `x Stop`（Quick 运行态新增，Workspace 已支持），减少双键同义（评估 Preview 的 `d` 是否仅保留兼容或收敛，详见第 4 节）。
4. **低风险键位文案收敛（附带）**：
   - 在改动帮助与提示时，将 `o` 尽量收敛到“阅读原文 / 原条目标文”（`Read` / `Reference`），`v` 收敛到“视图 / 展开 / 审阅视图”语义。

---

## 三、Settings 与 Defaults 保存模型透明化

### 现状三种保存模型混排

在 [settings-page.ts](../src/ui/settings-page.ts) 同一张列表及相邻标签页中，实际存在三种截然不同的持久化时机，界面上却缺乏行级区分：

1. **暂存草稿，需按 `Ctrl+S` 显式保存**：
   - Context 开关与规则模式（行 `0, 1, 2, 6, 7`）、数值设置（`History messages`、`History characters`、`Output token limit`、`Request timeout`、`Draft character limit`）、Interface / Quick 偏好（`Workspace size`、`Quick preview notes`、`Generate session title`、`Desktop notifications`）均修改 `this.selected`，通过 [settings.ts](../src/settings.ts#L55-L57) 的 `settingsDirty` 计算整体脏状态，仅在顶部显示一条笼统的 `"Unsaved settings changes"`（[settings-page.ts](../src/ui/settings-page.ts#L407)）。
2. **独立弹窗 / 即时保存（绕过 `Ctrl+S` 批量暂存）**：
   - **`Thinking`**：按 `Enter`/`Space`/`Shift+Tab` 后直接调用 `this.cycleThinking()` 立即写盘并触发事件（[settings-page.ts](../src/ui/settings-page.ts#L335-L336,L366)）。
   - **`Default model`**：打开模型选择器后在选择器内确认即生效（[settings-page.ts](../src/ui/settings-page.ts#L364)）。
   - **`Optimization prompt`**：进入子页独立编辑/选择预设并单独确认保存（[optimization-prompt-page.ts](../src/ui/optimization-prompt-page.ts#L67-L125)、[optimization-prompt-list.ts](../src/ui/optimization-prompt-list.ts#L83-L94)）。
   - **`Keyboard shortcuts`**：进入子页独立按 `Ctrl+S` 保存，保存后需 `/reload` 生效（[shortcut-page.ts](../src/ui/shortcut-page.ts#L74-L77,L128)）。
3. **即时写入无暂存**：
   - Preferences 的 **Defaults** 标签页每次 `Space`/`Enter` 切换即调用 `setProjectDefault` / `setGlobalDefault` 立即保存（[preference-defaults-view.ts](../src/ui/preference-defaults-view.ts#L87-L104)）。

### 目标改进方案

1. **暂存行增加行级未保存标记**：
   - 在 [settings.ts](../src/settings.ts) 中抽出行/字段级脏比较 helper（例如 `settingRowDirty(selected, original, rowIndex)` 或基于 `SettingField` 映射），供 [settings-page.ts](../src/ui/settings-page.ts#L531-L574) 使用。
   - 当某行的值相对 `this.original` 有未保存修改时，在该行渲染醒目的 `warning` 色未保存标记（例如值前缀或副标位置显示 `*` 或 `•`，避免与 `›` 焦点符号或单选圆点 `●`/`○` 语义混淆），让用户一眼识别哪几行正在等待 `Ctrl+S` 保存，哪几行未改动。
   - 在窄终端列空间极度受限时，保留该标记不被行裁剪静默吞掉。
2. **立即生效 / 独立保存项在详情区明确声明保存时机**：
   - `Thinking`：在 `thinkingDetail` 末尾补充即时保存说明（如 `Saves immediately.`），避免用户误以为还需要 `Ctrl+S`。
   - `Default model`、`Optimization prompt`、`Keyboard shortcuts`：在各自详情说明中写明独立在选择器/子页内保存及生效时机（例如提醒快捷键修改保存后需 `/reload`）。
   - 聚焦到**已暂存修改但尚未按 `Ctrl+S`** 的行时，在详情或状态提示里明示需要 `Ctrl+S Save` 才会持久化。
   - **Preferences Defaults**（[preference-defaults-view.ts](../src/ui/preference-defaults-view.ts#L150)）：默认详情文案补充即时保存提示（例如 `... · Saves immediately`），与 `Library` 的会话选择行为清晰区分。
3. **架构取舍**：
   - 本阶段仅透明化现有三种保存边界，不强行把 `Thinking`、`Optimization prompt` 或 `Keyboard shortcuts` 合并进 `selected` 大事务中，避免引入跨文件持久化失败回滚和配置冲突复杂度。

---

## 四、实施前需要拍板的 4 个细节

| 编号 | 决策点 | 选项 A（推荐） | 选项 B | 影响范围 |
| --- | --- | --- | --- | --- |
| 1 | Quick 失败/取消态 `Retry` 键位 | **`Enter Retry`**（与 `unsent` 态 `Enter Start` 统一为“按回车启动请求”，错误态当前未占用 Enter） | **`R Retry`**（大写 Shift+R，保留 `Enter` 空白防误触） | [quick-session.ts](../src/app/quick-session.ts#L243-L251)、[quick-preview.ts](../src/quick-preview.ts#L52-L53,L88) |
| 2 | Quick **非空草稿**按 `Esc` | **保持与空草稿一致：保留当前草稿勾选/临时要求并返回 Pi 编辑器**；提供显式清除或丢弃入口 | 仅取消本轮关闭而不保留勾选（仅改提示区分） | [draft-preferences.ts](../src/ui/draft-preferences.ts#L227-L233)、[workspace-host.ts](../src/app/workspace-host.ts#L330-L343) |
| 3 | Quick **Revise 运行中**按 `Esc` | **同样仅隐藏面板，不停止修订请求**（`Esc` 全场景绝对无副作用） | 隐藏或切回父候选但不停止请求 | [quick-session.ts](../src/app/quick-session.ts#L204-L214)、[quick-preview.ts](../src/quick-preview.ts#L54) |
| 4 | Settings 暂存未保存行标记符号 | **`*`（ASCII 星号，East Asian Width `N`，所有中文/等宽终端零错位风险）** | `•`（项目符号，需在窄宽及 `A` 类宽字符终端测试校验） | [settings-page.ts](../src/ui/settings-page.ts#L531-L574)、[ui-conventions.md](ui-conventions.md) |

---

## 五、预计改动范围与验收标准

- **主要源码文件**：
  - `Esc` 与 `x Stop` / `Retry`：[quick-session.ts](../src/app/quick-session.ts)、[quick-preview.ts](../src/quick-preview.ts)、[draft-preferences.ts](../src/ui/draft-preferences.ts)、[workspace-host.ts](../src/app/workspace-host.ts)
  - `Ctrl+X` 清空勾选：[preference-panel.ts](../src/preference-panel.ts)、[inline-preferences.ts](../src/inline-preferences.ts)、[draft-preferences.ts](../src/ui/draft-preferences.ts)
  - Settings 脏行标记与保存时机说明：[settings.ts](../src/settings.ts)、[settings-page.ts](../src/ui/settings-page.ts)、[preference-defaults-view.ts](../src/ui/preference-defaults-view.ts)、[ui-conventions.md](ui-conventions.md)
- **测试与快照影响**：
  - 需同步调整现有验证“Quick 运行态按 `Esc` 触发 `cancelRun`”、“空/非空草稿 `Esc` 行为”、“`r` 重试”和“`c` 清空选择”的集成测试与 UI 测试，以及对应的渲染快照。
  - 为 `Esc` 隐藏不中止后台请求、`x Stop` 停止运行、Retry 新键位、`Ctrl+X` 清空（以及字母 `c` 在输入框/列表页不再误清）、Settings 行级未保存标记新增回归测试。
- **验收门禁**：
  - `npm run typecheck` 通过。
  - `npm test` 全部通过且无失效快照。
  - 更新或重录受影响的渲染/PTY 证据，确认 **80×24、100×30、120×36、160×45、200×50** 明/暗双主题渲染与焦点行为正常。
