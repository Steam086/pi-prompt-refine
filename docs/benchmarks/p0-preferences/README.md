# Review the P0 preference rewrites

This document records the original experiment. The complete schedule below uses the [pre-removal checkout](https://github.com/Steam086/pi-prompt-refine/tree/c93871d). On the current checkout, the runner still supports legacy inputs and notes cases that do not select task preferences; use a case such as `tight-two-notes`. The recorded task cases and historical budgets below do not describe the current schedule.

[41 synthetic cases](../../../test/live/p0-preferences.cases.ts) exercise the built-in preferences. Each has a draft and a case-specific `review` expectation. The [runner](../../../test/live/p0-preferences.live.test.ts) uses the production packet builder, system prompt, note instructions and output parser. It does not send the rubric to the model or execute the rewritten task. For a bounded live comparison using the terminology cases, see the [terminology policy experiment](../../experiments/terminological-precision.md).

## Choose the comparison

| Group | What changes | Scheduled calls per model |
| --- | --- | ---: |
| `A` | Run the same six legacy inputs on base `7b733b0` and on the P0 revision. These include an existing result builtin, a synthetic saved translation instruction, and no preferences. | 6 per revision |
| `B` | On P0, revise the same seeded candidate (the draft). Compare a selected task builtin with free instructions to include its exact body as a main-agent requirement. These seven cases have compatible goals. | 14 |
| `source-conflict` | Revise the same explicit implementation request with Review Points. Saved Plan Only must yield to the draft. A current free correction to plan only must instead override it. Different tasks are **expected**. | 2 |
| `C` | On P0, add only `result_note_requests`. Compare the task with notes off and on. Both arms have the same draft, history, task instructions and requested SDK output limit. | 52 |
| `notes-only` | Request a note about a fixed previous candidate. Compare the decoded model prompt character for character with that candidate. | 1 |

For Domain Terminology, compare the `term-*` cases with notes off and on. Judge whether each rewrite preserves intent and uncertainty; the two prompts need not match word for word. In `term-ambiguous-window`, also check that each of the three notes serves a distinct purpose.

For Long-Running Task, start with `long-research`, `long-plan` and `long-quick-answer` on a checkout that includes that builtin. For Plan Only, start with `general-plan`, `explicit-execution` and `explicit-plan-correction`. For shared output space, use `pasted-material` and `tight-two-notes`. The runner requests SDK `maxTokens` of 512 in both arms of `tight-two-notes` and 2048 elsewhere. These are not measured provider ceilings. Some adapters add an allowance for reasoning. Check the effective provider limit before attributing an omission to a hard cap. No case runs against session files, project files referenced by drafts, or real preference libraries.

## Check inputs offline

Run this from the project root:

```sh
P0_LIVE=0 npm test -- test/live/p0-preferences.live.test.ts
```

The offline tests compare paired input packets using the installed preference bodies and check the schedule, SDK options and error reporting with mocks. The runner retains the retired **In Your Own Words** instruction as a fixture for the original cases. A missing active builtin fails the packet check. On the base revision set `P0_GROUP=A` to select only the legacy inputs. These tests do not open a model runtime or check model behavior.

For A, use a separate clean checkout of the base and copy **only** `test/live/p0-preferences.{cases.ts,live.test.ts}` from the P0 revision into `test/live/`. Keep the base's `src/` unchanged. Use the same installed dependency versions. Run A on both checkouts with the same provider, model, settings and suite files. Match records by case ID and confirm the suite hash and complete input packets match. The recorded system prompts can differ because the policy is under test. Don't compare a base run with no instructions to a P0 run with selected task requirements.

## Collect observations only with approval

Start with the user's authorized small Refine model. Select one case with `P0_CASE` or one group with `P0_GROUP`. Budget both arms of a pair. A full schedule across both revisions is 81 calls per model, not 41. A stronger model is a separate, optional schedule with its own budget. Use a fresh output path outside the repository for each batch.

```sh
# After approval only. PROVIDER and MODEL must identify a model configured in Pi.
P0_LIVE=1 P0_CASE=explicit-plan-correction P0_PROVIDER="$PROVIDER" P0_MODEL="$MODEL" \
  P0_OUTPUT=/tmp/p0-plan-correction.jsonl npm test -- test/live/p0-preferences.live.test.ts
```

The JSONL starts with the schedule, Git revision, hash of the two suite files, system prompt and requested settings, including `cacheRetention: "none"`. Each attempt records the packet and elapsed time. Returned responses also record SDK usage, stop reason, final-answer text, JSON validity, parsed prompt, missing literal blocks and unavailable requested notes. Missing or all-zero SDK counts are recorded as `usage: null`.

Returned error responses and thrown exceptions include an `errorMessage` when available, with control characters removed, common credentials and URLs redacted, and a 320-character limit. The same detail appears in the test failure. Exceptions are marked separately and have no token count. Redaction is best-effort; keep the JSONL local. Keep missing slots, errors and partial batches visible rather than retrying until a candidate passes.

The SDK probe runs before host fallback or notes-only restoration. Check the independent [notes-only integration regression](../../../test/integration/extension-preferences.test.ts) for the latter guarantee.

## Judge the outputs

1. Check the envelope and literals first. Record failures, truncated responses (`length`), silent omissions on normal stops and unavailable notes separately. Compare reported input and output tokens within pairs; exclude unavailable counts. For Group C cost and latency, the runner asks the SDK not to cache and alternates which arm runs first across cases. A provider may still cache automatically: inspect both arms’ `usage.cacheRead` and `usage.cacheWrite`. Only use pairs with known, equivalent cache conditions for overhead comparisons (prefer verified uncached pairs). Report pairs with unequal or unknown cache conditions separately; their raw differences in elapsed time or SDK-estimated cost are not the cost of notes. A provider that does not report cache usage cannot be assumed uncached.
2. Read the original packet, the case's `review` expectation and the candidate. Verify the goal, negations, authorization, unresolved choices and source of each new requirement. Check that compatible requirements are integrated once and that no file contents, thresholds, tools or deliverables were invented. On A, judge both sides against the same original input. On B, a compatible selected requirement is authorized. Don't apply this equivalence to `source-conflict`.
3. Read notes separately. Does Review Points identify the consequential choice, in the user's language, without resolving it in the prompt? If nothing matters, a short no-issue statement is enough. In the two-note case distinguish goal restatement from open decisions. On C the tasks should be equivalent, not necessarily word-for-word equal.
4. Only then compare clarity and repetition. A faithful one-line prompt may already be best. Keep the model and revision labels hidden during human review where possible. For each defect or uncertainty record case, arm, relevant input and output quotes, impact and the reviewer's judgment. Report unreviewed cases as unreviewed.

A green live test checks only the recorded mechanical assertions. It does not certify semantic fidelity, downstream task success, or production latency. Model self-assessments, mock outputs and extra headings are not evidence of a better rewrite.
