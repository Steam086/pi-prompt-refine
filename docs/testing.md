# Testing

Run the offline checks from the repository root. To run a single suite, pass its path to Vitest, for example `npm test -- test/integration/extension-rounds.test.ts`.

```sh
npm run typecheck
npm test
```

## Where to test a change

| Behavior | Start here |
| --- | --- |
| Frozen context, queues and cancellation | [Round integration](../test/integration/extension-rounds.test.ts) and [controller lifecycle](../test/unit/controller-lifecycle.test.ts) |
| Refine entry key, startup hints and legacy config | [Startup and setup](../test/integration/extension-setup.test.ts) · [Shortcut settings](../test/integration/extension-shortcut-settings.test.ts) |
| Accept shortcuts, restore and stale confirmations | [Editor actions](../test/integration/extension-editor-actions.test.ts) |
| Binding, object versions and retry after a lost receipt | [Application contract](../test/integration/application-contract.test.ts) and [operation ledger](../test/unit/application-idempotency.test.ts) |
| RPC result delivery | [RPC slash integration](../test/integration/rpc-slash.test.ts) and [version-specific host observations](rpc-slash-verification.md) |
| Paged output and reconnection | [Output paging](../test/unit/output-paging.test.ts) and the Web subpackage’s [separate checks](../packages/pi-web/README.md#build-and-offline-checks) |
| Native TUI changes | [Workspace rendering](../test/renderer/workspace-consistency.test.ts), [overlay integration](../test/integration/extension-overlay.test.ts) and [Preferences interactions](../test/integration/extension-preferences.test.ts). Check focus and side effects as well as visible text, styling and bounds. |
| Package contents and actual Pi loading | Run `npm run check:pack` and follow the [tarball smoke test](release.md#verify-the-candidate). |
| Rewrite quality | Review candidates using the [semantic acceptance cases](optimizer-evaluation.md). Real-provider suites and benchmarks are opt-in. |

Use synthetic fixtures. Give each harness its own temporary state and cleanup. Tests sharing a Pi agent directory must run serially. Restore environment variables and dispose of renderers, subscriptions and timers. Wait for observable completion when testing asynchronous behavior. [Test helpers](../test/support/)

When refactoring a suite, preserve the scenarios and side effects each case checks. Route Pi test internals through the existing compatibility helpers. Review changed renderer snapshots against the intended behavior in both themes. Use a physical terminal for keyboard and IME acceptance. [UI conventions](ui-conventions.md) · [Release checks](release.md#manual-checks)

## Verify the native TUI

Use the installed dependencies, tmux, fd, ripgrep, Perl and Python 3. These [PTY checks](../test/pty/) drive an isolated Pi session with synthetic drafts and an offline provider. Keep the generated text and ANSI captures in a temporary directory.

```sh
out=$(mktemp -d)
bash test/pty/quick-first.sh "$out/first" dark fullscreen
bash test/pty/draft-request.sh "$out/draft" light
bash test/pty/quick-results.sh "$out/results" light regular
bash test/pty/skill-picker.sh "$out/skills" dark true 5
```

- **Quick first:** check blank-editor preparation, returning from Workspace and applying a skill directly without sending.
- **Draft request:** check resize, temporary choices and the difference between selecting a model and running it.
- **Quick results:** check independent reading positions, note focus and which text reaches the editor.
- **Skill picker:** check discovery, preview and Pi’s command expansion. For a large list with native autocomplete off, use `light false 200` as the last three arguments.

Swap `dark` and `light` to check both themes. For interactive testing, run `REFINE_FIXTURE_SKILLS=1 bash test/pty/demo.sh dark fullscreen`. To capture the [cross-page renderer](../test/renderer/panel-design.test.ts) at 100×30, run `REFINE_PANEL_DESIGN_CAPTURE="$out/panels.md" npm test -- test/renderer/panel-design.test.ts`.

## Record the README demos

Install VHS, ttyd, FFmpeg, fd and JetBrains Mono alongside the repository dependencies. Run from the repository root:

```sh
vhs scripts/readme-demo/workflow.tape
vhs scripts/readme-demo/skills.tape
```

The [demo session](../scripts/readme-demo/session.sh) uses a temporary Pi profile, three local skills and a [scripted offline reply](../scripts/readme-demo/fixture.mjs). Check [workflow.gif](media/workflow.gif) for the **What Changed** note and the final unsent prompt without that note. In [skills.png](media/skills.png), `review-ui` should be focused, not selected.
