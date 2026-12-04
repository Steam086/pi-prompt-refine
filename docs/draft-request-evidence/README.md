# This draft：交付与验收

新草稿走 `Ctrl+\ → Enter`。有需要时先按 `m` 调整本次模型和思考强度，或用 Space 勾选 Preferences。模型选择器的 **Enter Select** 只确认配置，返回原面板。首次运行之后，预览中的 `m` 改用 **Enter Run**，对原稿另开一次运行；`f` 仍然用于修订候选。

## 实际终端输出

以下由 **Pi 1.6.0** 在 **tmux 3.7c** 的真实 PTY 中渲染，模型由进程内离线 fixture 提供。纯文本展示当前画面，ANSI 版保留主题颜色和选中背景（在支持 ANSI 的终端用 `less -R <文件>` 查看）。临时项目路径统一替换为 `/tmp/fixture/project`。

| 画面 | Dark | Light |
| --- | --- | --- |
| **This draft**，100×30；原稿留在 Pi 编辑器 | [文本](dark/draft-100x30.txt) · [ANSI](dark/draft-100x30.ansi) | [文本](light/draft-100x30.txt) · [ANSI](light/draft-100x30.ansi) |
| **This draft**，64×24；收起详情列 | [文本](dark/draft-64x24.txt) · [ANSI](dark/draft-64x24.ansi) | [文本](light/draft-64x24.txt) · [ANSI](light/draft-64x24.ansi) |
| 首次请求的模型选择器；Shift+Tab 调到 `high`，尚未运行 | [文本](dark/draft-model.txt) · [ANSI](dark/draft-model.ansi) | [文本](light/draft-model.txt) · [ANSI](light/draft-model.ansi) |
| **Refining**；切换到不支持 thinking 的模型后，单独确认执行 | [文本](dark/refining.txt) · [ANSI](dark/refining.ansi) | [文本](light/refining.txt) · [ANSI](light/refining.ansi) |
| 从 **Ready** 按 `m`；确认键为 **Enter Run** | [文本](dark/ready-model.txt) · [ANSI](dark/ready-model.ansi) | [文本](light/ready-model.txt) · [ANSI](light/ready-model.ansi) |
| **Ready**；同稿两个 Run，保留原稿和结果切换入口 | [文本](dark/ready.txt) · [ANSI](dark/ready.ansi) | [文本](light/ready.txt) · [ANSI](light/ready.ansi) |

## 验收范围

| 项目 | 验证方式 |
| --- | --- |
| 空编辑器、新草稿、已有运行 | PTY 验证空稿进 Workspace，新稿需确认，已有结果直接恢复。集成测试额外覆盖自定义键位、已接受原文匹配、跨轮次及分支失效。 |
| 配置隔离 | [集成测试](../../test/integration/draft-request.test.ts)核对调用参数、任务日志、配置文件和主 Agent。取消整个面板不留下记录；取消选模保留进入前的选择；勾选和选模只作用于当前草稿。已有请求或面板打开后，外部修改默认优化器不会回写已捕获的选择。 |
| 并行 Run、失败与重试 | 集成测试从 Running、Ready、Failed 打开模型选择器；检查同任务身份、候选未覆盖、正在运行的请求未停止，以及重复提交去重。PTY 验证总共只发起两次离线优化调用，切回第一个候选并接受，不向主 Agent 发送消息。 |
| 视觉与恢复 | 两套主题下验证 **80×24、100×30、120×36、160×45、200×50** 和 **64×24**。PTY 缩放并验证模型/思考强度、主要按键及原稿可见，取消或确认选模后外框位置相同。渲染及集成测试补充长模型名、Unicode、中英文、长草稿、0 项与多项 Preferences、筛选、Defaults、Read、滚动和键盘焦点。 |

从仓库根目录复验（需要依赖和 tmux，不需要账号或真实模型）：

```sh
npm run typecheck
npm test
npm run check:pack
bash test/pty/draft-request.sh "$(mktemp -d)" dark
bash test/pty/draft-request.sh "$(mktemp -d)" light
bash test/pty/quick-smoke.sh "$(mktemp -d)" dark
bash test/pty/quick-smoke.sh "$(mktemp -d)" light
```

本轮只交付确认模式，未加入 **Immediate** 配置。`/refine optimize`、Workspace、RPC 的显式请求入口不变。PTY 验收不代表已测试物理键盘的长按、输入法或各终端模拟器的字体效果。
