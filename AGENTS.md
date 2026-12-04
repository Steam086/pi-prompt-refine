# AGENTS.md

## Repository principles

- Read the relevant entry point, implementation, and tests before changing behavior. Source code defines current behavior.
- Document intent, constraints, contracts, and design decisions. Link to source for implementation details and prefer runnable examples or tests for behavior. Keep documentation short and easy to find.

## Read before changing

| Area | Start here |
| --- | --- |
| Extension registration and state ownership | [`src/extension.ts`](src/extension.ts), [`src/controller.ts`](src/controller.ts), [architecture](docs/architecture.md) |
| Rewrite policy, context, and model requests | [`src/context.ts`](src/context.ts), [context and protocol](docs/context.md) |
| Application API, slash, and RPC | [application contracts](docs/application-api.md), [RPC host behavior](docs/rpc-slash-verification.md) |
| Native TUI and Preferences | [UI conventions](docs/ui-conventions.md) |
| Tests, packaging, and public docs | [testing](docs/testing.md), [release checklist](docs/release.md), [documentation languages](CONTRIBUTING.md#documentation-languages) |

See the [documentation index](docs/index.md) for other topics.

## TUI design principles

**Minimal, Native, Quiet, Precise.** Treat Refine as part of Pi. Reuse Pi’s keyboard conventions, editor, display-cell helpers and semantic theme colors, not Web-style widgets or a separate palette.

- Use the shared Quick and Workspace layouts. Keep the frame steady across content, focus, run state and tab changes. Keep the main session visible in quick flows; scroll long content inside the panel.
- Prefer alignment, restrained reading widths and purposeful space over decoration. Keep related columns close. Use the same header, divider, tab, focus row and footer treatments across pages.
- Use normal text for content, muted text for context, and accent for the primary action or focus. Reserve warning and error colors for risks and failures. Distinguish focus from checked, current, inactive and disabled states.
- Preserve shortcuts and their effects. Keep the primary action and way back visible before secondary hints; put the rest in help or detail views.
- Measure terminal cells, not string length. Verify ANSI, Unicode, resize, narrow/short viewports and scrolling in both Pi themes. Never clip essential text or actions just to preserve appearance.

See [UI conventions](docs/ui-conventions.md) for page-specific contracts. Extend existing components before adding abstractions or dependencies.

### Structural hierarchy and information redundancy

- Show user-authored content as the item title. Give it more visual weight than generic labels and metadata.
- Use grouping, indentation and tree guides to show relationships. Do not repeat a parent label on its children.
- Keep type labels in detail views when they clarify what is shown.
- Leave space between distinct groups, not between a parent and its children.

### Request configuration and interaction design

- Prefer one predictable entry point. Keep the common path to one execution confirmation, and make advanced options reachable without leaving the draft. Do not add intermediate screens just to present information.
- Show request-specific model, thinking, and preferences before execution. Keep temporary overrides separate from defaults; they must not change persistent settings or the main agent.
- Distinguish configuring an unsubmitted request from starting a new run of a submitted draft. Use an explicit execution action, not a side effect of browsing.
- Preserve the draft, relevant context, focus, scroll position, and selections across nested selectors. Reuse the same selectors and admission paths; keep request panels compact and common actions visible in consistent key hints.

## Guardrails and checks

- Write comments only when necessary. Prefer names, types, and code structure to express intent. Don't restate the implementation; use comments for information maintainers need but cannot reliably infer from the code, such as external constraints or public API contracts.
- Keep rewrites tool-free. Accepting, sending, and restoring require explicit user action. Preserve existing session, retry, and data boundaries.
- Run `npm run typecheck` and `npm test` from the root. Run `npm run check:pack` for packaging changes.
- Get separate approval for real provider calls, host deployment or restart, publishing, pushing tags, and rewriting Git history. Release-preparation approval covers documentation, manifests, lockfile sources, and verification. Behavior fixes require separate approval.
- Keep live tests and benchmarks opt-in. Keep real sessions, sidecars, credentials, and identifying experiment output out of Git.
