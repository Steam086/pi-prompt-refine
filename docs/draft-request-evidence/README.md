# Refine 草稿菜单验收

这组截图和 ANSI 记录旧版菜单流程。当前 Quick 的界面和验证方式见 [Quick 草稿面板](../design-evidence/README.md#quick-draft-panel)。

新草稿走 `Ctrl+\ → Enter`。菜单显示本次模型和思考强度。用方向键选择 **Preferences** 或 **Change model**，也可直接按 `p` 或 `m`。Esc 返回菜单时保留进入前的焦点和暂存选择。首次运行之后，预览中的 `m` 改用 **Enter Run**，对原稿另开一次运行。现在排队和运行中也可按 `w` 进入 Workspace，不会中断请求；下方截图和 ANSI 保留采集时的界面。

## 实际终端输出

以下由 **Pi 1.6.0** 在 **tmux** 的真实 PTY 中渲染，模型由进程内离线 fixture 提供。PNG 从历史提交 `fb784b5` 重新采集，用 Alacritty 和 JetBrains Mono 回放 ANSI。画面从 Refine 面板开始，保留原稿和 Pi 的状态栏。临时项目路径统一替换为 `/tmp/fixture/project`。可用 `less -R <文件>` 查看 ANSI。

| 画面 | Dark | Light |
| --- | --- | --- |
| 默认菜单，76×24 | [PNG](dark/initial-76x24.png) · [ANSI](dark/initial-76x24.ansi) | [PNG](light/initial-76x24.png) · [ANSI](light/initial-76x24.ansi) |
| 已选偏好，100×30 | [文本](dark/draft-100x30.txt) · [ANSI](dark/draft-100x30.ansi) | [文本](light/draft-100x30.txt) · [ANSI](light/draft-100x30.ansi) |
| 已选偏好，64×24 | [文本](dark/draft-64x24.txt) · [ANSI](dark/draft-64x24.ansi) | [文本](light/draft-64x24.txt) · [ANSI](light/draft-64x24.ansi) |
| 窄屏，48×18 | [ANSI](dark/draft-48x18.ansi) | [PNG](light/draft-48x18.png) · [ANSI](light/draft-48x18.ansi) |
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
| 视觉与恢复 | 两套主题下验证 **48×18、64×24、76×24、80×24、100×30、120×36、160×45、200×50**。PTY 检查菜单与子页之间的焦点和勾选保留、缩放后原稿与主要按键可见，以及取消或确认选模后外框位置相同。渲染与集成测试还覆盖 20 列窄屏、长模型名、Unicode、中英文、筛选、Defaults 和 Read。 |

从 `fb784b5` 的 checkout 根目录使用依赖、tmux 和 fd 复验菜单流程。

```sh
npm run typecheck
npm test
npm run check:pack
bash test/pty/draft-request.sh "$(mktemp -d)" dark
bash test/pty/draft-request.sh "$(mktemp -d)" light
bash test/pty/quick-smoke.sh "$(mktemp -d)" dark
bash test/pty/quick-smoke.sh "$(mktemp -d)" light
```
