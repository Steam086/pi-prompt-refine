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

## Verify the draft request flow in Pi

Use the [draft request smoke script](../test/pty/draft-request.sh) with tmux and the installed dependencies. It drives an isolated Pi process with an offline provider, checks Quick configuration and both run confirmations, and captures plain and ANSI output. See the [Phase 2 keyboard check](design-evidence/phase2-keys.md) and [Quick screenshots](design-evidence/README.md#quick-draft-panel).

Run [Quick-first](../test/pty/quick-first.sh) as `bash test/pty/quick-first.sh <output-dir> dark fullscreen` or `light regular`. It checks the blank-editor dock, Workspace return, one-shot preparation, and Direct Skill on blank and nonblank editors. It resizes to 48 × 18 and checks that the only model call is the explicit rewrite and that nothing is sent.

## Verify the Quick Result reader in Pi

Run `bash test/pty/quick-results.sh <output-dir> dark fullscreen` (or `light regular`). The isolated Pi session uses a local fixture to check vertical note layout, explicit note focus, independent positions, resizing, and acceptance without sending. The script saves plain and ANSI tmux captures. See the [captured terminal output](design-evidence/quick-result-reader.md).

## Record the README demos

The [VHS tapes](../scripts/readme-demo/) drive the installed Pi TUI with a temporary session and a scripted offline model. Install the repository dependencies, VHS, ttyd, FFmpeg, fd, and JetBrains Mono. From the repository root, run the tapes to regenerate the GIF and screenshots in `docs/media/`.

```sh
for scene in workflow preferences revise compare; do
  vhs "scripts/readme-demo/$scene.tape" || exit 1
done
```

For terminal screenshots, replay the ANSI from the PTY checks in Alacritty with JetBrains Mono. The evidence pages list the themes, terminal sizes, and historical revisions used for each scene. [Quick draft and panel comparison](design-evidence/README.md) · [Skill Picker](skill-picker-evidence/README.md) · [Historical draft menu](draft-request-evidence/README.md) · [Historical inline preview](inline-evidence/README.md)
